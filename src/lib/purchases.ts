import "server-only";
import { Prisma } from "@prisma/client";
import { audit } from "./audit";
import { tenantDb } from "./tenant";
import { UNITS } from "./modules";
import { WHOLE_UNITS } from "./stock";
import { dayToDate } from "./entries";
import { isRequestDepartment, medtrackProblem, withdrawRequest } from "./department-requests";
import { decidedInApp, handedOverData, notify, postToApp, TransferError } from "./transfers";
import { isDepartment, isRecordDepartment, lineAmount, otherDepartmentName, purchaseLineProblem, type PurchaseLineInput } from "./transfer-rules";
import type { Session } from "./session-token";

export type PurchaseInput = {
  date: string;
  department: string;
  departmentOther: string | null;
  supplier: string;
  billNo: string | null;
  remarks: string | null;
  lines: PurchaseLineInput[];
  today: string;
};
export type PurchaseResult = { ok: true; id: string } | { ok: false; error: string; errors?: Record<string, string> };

const MAX_LINES = 50;
const isWriteConflict = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2034";

/** Purchases are recorded by the store user; the admin views. */
export const canRecordPurchase = (session: Session) => session.role === "STORE_USER";

/** Checks a purchase. Returns field errors (keys like lines.2.rate) and a message, or null when it can be saved. */
export function purchaseProblems(input: PurchaseInput): { message: string; errors: Record<string, string> } | null {
  const errors: Record<string, string> = {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date) || Number.isNaN(Date.parse(input.date))) errors.date = "required";
  else if (input.date > input.today) errors.date = "entries.futureDate";
  if (!isDepartment(input.department)) errors.department = "required";
  else if (input.department === "OTHER" && !otherDepartmentName("OTHER", input.departmentOther)) errors.departmentOther = "required";
  if (!input.supplier.trim()) errors.supplier = "required";
  if (input.lines.length === 0) return { message: "purchases.noLines", errors };
  if (input.lines.length > MAX_LINES) return { message: "purchases.tooManyLines", errors };
  let first: string | null = null;
  input.lines.forEach((l, i) => {
    let p = (UNITS as readonly string[]).includes(l.unit) ? purchaseLineProblem(l, WHOLE_UNITS) : "purchases.unitRequired";
    // Sanjivani (MedTrack) takes only whole counted medical units.
    p ??= medtrackProblem(input.department, l.qty, l.unit);
    if (p) {
      errors[`lines.${i}`] = p;
      first ??= p;
    }
  });
  if (Object.keys(errors).length === 0) return null;
  return { message: first ?? "purchases.fixErrors", errors };
}

/**
 * Saves a purchase and sends each line to its department as a transfer, in one transaction: Akshay Bhandar accepts it
 * into stock, Navneet / Sanjivani / Dnyanmandir get a request in their application, and departments without a login
 * have it recorded as received.
 */
export async function createPurchase(session: Session, input: PurchaseInput): Promise<PurchaseResult> {
  if (!canRecordPurchase(session)) return { ok: false, error: "common.denied" };
  const problem = purchaseProblems(input);
  if (problem) return { ok: false, error: problem.message, errors: problem.errors };
  const db = tenantDb(session.clientId);
  const department = input.department;
  const departmentOther = otherDepartmentName(department, input.departmentOther);
  const lines = input.lines.map((l) => ({ material: l.material.trim().slice(0, 200), qty: Math.round(l.qty * 1e6) / 1e6, unit: l.unit, rate: Math.round(l.rate * 100) / 100, amount: lineAmount(l.qty, l.rate) }));
  const total = Math.round(lines.reduce((s, l) => s + l.amount, 0) * 100) / 100;
  const date = dayToDate(input.date);
  const handedOver = isRecordDepartment(department);
  const supplier = input.supplier.trim().slice(0, 200);
  const billNo = input.billNo?.trim().slice(0, 60) || null;
  const note = [`Purchase: ${supplier}`, billNo ? `bill ${billNo}` : null, input.remarks].filter(Boolean).join(" · ").slice(0, 500);

  let created: { id: string; transferIds: string[] };
  try {
    created = await db.$transaction(async (tx) => {
      const p = await tx.purchase.create({
        data: {
          clientId: session.clientId,
          institutionId: session.institutionId,
          date,
          department,
          departmentOther,
          supplier,
          billNo,
          lines,
          total,
          remarks: input.remarks?.slice(0, 500) || null,
          createdById: session.userId,
          createdByName: session.name,
        },
      });
      const transferIds: string[] = [];
      for (const [i, l] of lines.entries()) {
        const t = await tx.transfer.create({
          data: {
            clientId: session.clientId,
            institutionId: session.institutionId,
            gateDate: date,
            purchaseId: p.id,
            purchaseLine: i,
            material: l.material,
            unit: l.unit,
            department,
            departmentOther,
            sentQty: l.qty,
            note,
            sentById: session.userId,
            sentByName: session.name,
            ...(handedOver ? handedOverData(session, l.qty) : { status: "TRANSFERRED" }),
          },
        });
        transferIds.push(t.id);
        if (!handedOver) {
          await notify(tx, session.clientId, {
            type: "TRANSFER_SENT",
            department,
            data: { material: l.material, qty: l.qty, unit: l.unit, department, gateRef: null },
            link: `/transfers/${t.id}`,
            dedupeKey: `transfer-sent:${t.id}`,
          });
        }
      }
      await audit(session, { action: "create", entity: "Purchase", entityId: p.id, newValue: { date: input.date, department, departmentOther, supplier, billNo, lines, total, transferIds } }, tx);
      return { id: p.id, transferIds };
    });
  } catch (e) {
    if (isWriteConflict(e)) return { ok: false, error: "transfers.tryAgain" };
    throw e;
  }
  // Requests to the department applications go after saving; a failed one can be sent again from its transfer.
  if (isRequestDepartment(department) && (await decidedInApp(session.clientId, department))) {
    for (const id of created.transferIds) await postToApp(session.clientId, id);
  }
  return { ok: true, id: created.id };
}

/**
 * The person who entered a purchase deletes it (entered by mistake): only while no department has taken it in.
 * Requests waiting in a department application are taken back first; the purchase is kept, marked deleted.
 */
export async function deletePurchase(session: Session, id: string, reason: string): Promise<PurchaseResult> {
  if (!canRecordPurchase(session)) return { ok: false, error: "common.denied" };
  if (!reason.trim()) return { ok: false, error: "transfers.reasonRequired", errors: { reason: "required" } };
  const db = tenantDb(session.clientId);
  const p = await db.purchase.findFirst({ where: { id } });
  if (!p) return { ok: false, error: "purchases.notFound" };
  if (p.createdById !== session.userId) return { ok: false, error: "purchases.onlyCreator" };
  const transfers = await db.transfer.findMany({ where: { purchaseId: id } });
  const recordOnly = isRecordDepartment(p.department);
  // Taken into Akshay Bhandar's stock or approved in an application: it can no longer be deleted.
  if (!recordOnly && transfers.some((t) => t.status === "RECEIVED" || t.status === "PARTIALLY_RECEIVED")) return { ok: false, error: "purchases.alreadyTaken" };
  for (const t of transfers) {
    if (t.status === "TRANSFERRED" && t.externalId && isRequestDepartment(t.department) && !(await withdrawRequest(t.department, t))) {
      return { ok: false, error: "transfers.alreadyDecided" };
    }
  }
  const why = reason.trim().slice(0, 500);
  try {
    await db.$transaction(async (tx) => {
      const done = await tx.purchase.updateMany({ where: { id, deletedAt: { isSet: false } }, data: { deletedAt: new Date(), deletedByName: session.name, deleteReason: why } });
      if (done.count !== 1) throw new TransferError("purchases.notFound");
      await tx.transfer.updateMany({
        where: { purchaseId: id, status: { in: recordOnly ? ["TRANSFERRED", "RECEIVED"] : ["TRANSFERRED"] } },
        data: { status: "REJECTED", rejectReason: `Purchase deleted: ${why}`.slice(0, 500), receivedById: session.userId, receivedByName: session.name, receivedAt: new Date() },
      });
      await tx.notification.updateMany({ where: { dedupeKey: { in: transfers.map((t) => `transfer-sent:${t.id}`) } }, data: { readBy: { push: session.userId } } });
      await audit(session, { action: "delete", entity: "Purchase", entityId: id, oldValue: { department: p.department, supplier: p.supplier, total: p.total }, reason: why }, tx);
    });
  } catch (e) {
    if (e instanceof TransferError) return { ok: false, error: e.message };
    if (isWriteConflict(e)) return { ok: false, error: "transfers.tryAgain" };
    throw e;
  }
  return { ok: true, id };
}
