import "server-only";
import { Prisma } from "@prisma/client";
import { audit } from "./audit";
import { tenantDb } from "./tenant";
import { UNITS } from "./modules";
import { WHOLE_UNITS } from "./stock";
import { dayToDate } from "./entries";
import { TransferError } from "./transfers";
import { purchaseLineProblem, rupees, unitRate, type PurchaseLineInput } from "./transfer-rules";
import type { Session } from "./session-token";
import { handlesInventory } from "./roles";

// A purchase records what was bought, on which day and by whom. Like a gate donation it then waits in Incoming
// stock, and the store sends it to departments from there (transfers.ts, allocate with source "purchase").

export type PurchaseInput = {
  date: string;
  boughtBy: string;
  remarks: string | null;
  lines: PurchaseLineInput[];
  today: string;
};
export type PurchaseResult = { ok: true; id: string } | { ok: false; error: string; errors?: Record<string, string> };

const MAX_LINES = 50;
const isWriteConflict = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2034";

/** Purchases are recorded by the store user or the admin. */
export const canRecordPurchase = (session: Session) => handlesInventory(session.role);

/** Checks a purchase. Returns field errors (keys like lines.2) and a message, or null when it can be saved. */
export function purchaseProblems(input: PurchaseInput): { message: string; errors: Record<string, string> } | null {
  const errors: Record<string, string> = {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date) || Number.isNaN(Date.parse(input.date))) errors.date = "required";
  else if (input.date > input.today) errors.date = "entries.futureDate";
  if (!input.boughtBy.trim()) errors.boughtBy = "required";
  if (input.lines.length === 0) return { message: "purchases.noLines", errors };
  if (input.lines.length > MAX_LINES) return { message: "purchases.tooManyLines", errors };
  let first: string | null = null;
  input.lines.forEach((l, i) => {
    const p = (UNITS as readonly string[]).includes(l.unit) ? purchaseLineProblem(l, WHOLE_UNITS) : "purchases.unitRequired";
    if (p) {
      errors[`lines.${i}`] = p;
      first ??= p;
    }
  });
  if (Object.keys(errors).length === 0) return null;
  return { message: first ?? "purchases.fixErrors", errors };
}

export async function createPurchase(session: Session, input: PurchaseInput): Promise<PurchaseResult> {
  if (!canRecordPurchase(session)) return { ok: false, error: "common.denied" };
  const problem = purchaseProblems(input);
  if (problem) return { ok: false, error: problem.message, errors: problem.errors };
  const db = tenantDb(session.clientId);
  const lines = input.lines.map((l) => ({ material: l.material.trim().slice(0, 200), qty: Math.round(l.qty * 1e6) / 1e6, unit: l.unit, rate: unitRate(l.amount, l.qty), amount: rupees(l.amount) }));
  const total = Math.round(lines.reduce((s, l) => s + l.amount, 0) * 100) / 100;
  const boughtBy = input.boughtBy.trim().replace(/\s+/g, " ").slice(0, 120);
  const p = await db.$transaction(async (tx) => {
    const created = await tx.purchase.create({
      data: {
        clientId: session.clientId,
        institutionId: session.institutionId,
        date: dayToDate(input.date),
        boughtBy,
        lines,
        total,
        remarks: input.remarks?.slice(0, 500) || null,
        createdById: session.userId,
        createdByName: session.name,
      },
    });
    await audit(session, { action: "create", entity: "Purchase", entityId: created.id, newValue: { date: input.date, boughtBy, lines, total } }, tx);
    return created;
  });
  return { ok: true, id: p.id };
}

/**
 * The person who entered a purchase deletes it (entered by mistake), only while nothing of it has been sent to a
 * department (or everything sent was refused). The purchase is kept, marked deleted.
 */
export async function deletePurchase(session: Session, id: string, reason: string): Promise<PurchaseResult> {
  if (!canRecordPurchase(session)) return { ok: false, error: "common.denied" };
  if (!reason.trim()) return { ok: false, error: "transfers.reasonRequired", errors: { reason: "required" } };
  const db = tenantDb(session.clientId);
  const p = await db.purchase.findFirst({ where: { id } });
  if (!p) return { ok: false, error: "purchases.notFound" };
  if (p.createdById !== session.userId) return { ok: false, error: "purchases.onlyCreator" };
  const why = reason.trim().slice(0, 500);
  try {
    await db.$transaction(async (tx) => {
      // Checked inside the transaction: a line sent at the same moment makes the delete fail.
      const sent = await tx.gateLine.count({ where: { source: "purchase", gateEntryId: id, allocatedQty: { gt: 1e-9 } } });
      if (sent > 0) throw new TransferError("purchases.alreadySent");
      const done = await tx.purchase.updateMany({ where: { id, deletedAt: { isSet: false } }, data: { deletedAt: new Date(), deletedByName: session.name, deleteReason: why } });
      if (done.count !== 1) throw new TransferError("purchases.notFound");
      await audit(session, { action: "delete", entity: "Purchase", entityId: id, oldValue: { boughtBy: p.boughtBy, total: p.total }, reason: why }, tx);
    });
  } catch (e) {
    if (e instanceof TransferError) return { ok: false, error: e.message };
    if (isWriteConflict(e)) return { ok: false, error: "transfers.tryAgain" };
    throw e;
  }
  return { ok: true, id };
}
