import "server-only";
import { Prisma } from "@prisma/client";
import { audit } from "./audit";
import { tenantDb, type TenantTx } from "./tenant";
import { canConvert, CATEGORIES, departmentCategories, fallbackCategory, MILK_ITEM_CODE, OTHER, toItemUnit } from "./modules";
import { isWholeQty } from "./stock";
import { isMilkName, milkItemId } from "./milk";
import { isRequestDepartment, medtrackProblem, postRequest, readDecisions, REQUEST_DEPARTMENTS, withdrawRequest } from "./department-requests";
import { dayToDate } from "./entries";
import { gateDonors, gateEnabled, gateEntriesAfter, gateEntry } from "./gate-source";
import { isDepartment, isRecordDepartment, normalizeUnit, otherDepartmentName, receivedStatus, remaining, type Department } from "./transfer-rules";
import type { Session } from "./session-token";
import { canReceiveFor, DEPARTMENT_ROLES, departmentOf, handlesInventory, keepsStock, LOGIN_DEPARTMENTS, type LoginDepartment } from "./roles";
import { prisma } from "./db";

export type TransferResult = { ok: true; id: string } | { ok: false; error: string };

const EPS = 1e-9;
const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
const isUniqueClash = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
/** Two transactions changed the same record at once; the loser is told to try again. */
const isWriteConflict = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2034";

/** Sending from the central store: the store user or the admin. */
const canHandle = (session: Session) => handlesInventory(session.role);

/** Saves a notification once (its dedupeKey is unique per client). */
export async function notify(
  tx: Pick<TenantTx, "notification">,
  clientId: string,
  n: { type: string; department: string | null; data: Record<string, unknown>; link: string; dedupeKey: string },
) {
  try {
    await tx.notification.create({ data: { clientId, readBy: [], ...n, data: n.data as Prisma.InputJsonValue } });
  } catch (e) {
    if (!isUniqueClash(e)) throw e;
  }
}

/**
 * Sends part (or all) of an incoming line (a gate donation or a purchase) to a department. The quantity is checked against what is still
 * unallocated in the same conditional update that takes it, so a line can never be sent twice over.
 */
export async function allocate(
  session: Session,
  input: { source?: "gate" | "purchase"; gateEntryId: string; lineIndex: number; department: string; departmentOther?: string | null; qty: number; note: string | null },
): Promise<TransferResult> {
  if (!canHandle(session)) return { ok: false, error: "common.denied" };
  const fromPurchase = input.source === "purchase";
  if (!fromPurchase && !(await gateEnabled(session.clientId))) return { ok: false, error: "common.denied" };
  if (!isDepartment(input.department)) return { ok: false, error: "transfers.chooseDepartment" };
  const departmentOther = otherDepartmentName(input.department, input.departmentOther);
  if (input.department === "OTHER" && !departmentOther) return { ok: false, error: "transfers.otherNameRequired" };
  // Departments without a login: the store hands it over and records it as received there and then.
  const handedOver = isRecordDepartment(input.department) && !(await departmentHasLogin(session.clientId, input.department));
  if (!Number.isFinite(input.qty) || input.qty <= 0) return { ok: false, error: "transfers.qtyRequired" };
  const entry = fromPurchase ? await purchaseEntry(session.clientId, input.gateEntryId) : await gateEntry(input.gateEntryId);
  const line = entry?.lines.find((l) => l.index === input.lineIndex);
  if (!entry || !line) return { ok: false, error: fromPurchase ? "purchases.notFound" : "transfers.gateNotFound" };
  const qty = round6(input.qty);
  if (qty > line.qty + EPS) return { ok: false, error: "transfers.overAllocated" };
  // MedTrack takes only whole counts in its own medical units (strips, bottles, nag...).
  const medProblem = medtrackProblem(input.department, qty, line.unit);
  if (medProblem) return { ok: false, error: medProblem };
  const db = tenantDb(session.clientId);
  const department = input.department as Department;

  const key = { clientId: session.clientId, gateEntryId: entry.id, lineIndex: line.index };
  const source = fromPurchase ? { source: "purchase" } : {};
  // The line record is created once; two people allocating it at the same moment both end up using the one record.
  let gateLine = await db.gateLine.findFirst({ where: key });
  if (!gateLine) {
    try {
      gateLine = await db.gateLine.create({ data: { ...key, ...source, gateRef: entry.ref, material: line.material, qty: line.qty, unit: line.unit, gateDate: dayToDate(entry.day) } });
    } catch (e) {
      if (!isUniqueClash(e)) throw e;
      gateLine = await db.gateLine.findFirstOrThrow({ where: key });
    }
  }
  const lineId = gateLine.id;

  try {
    const transfer = await db.$transaction(async (tx) => {
      const taken = await tx.gateLine.updateMany({
        where: { id: lineId, allocatedQty: { lte: round6(line.qty - qty) + EPS } },
        data: { allocatedQty: { increment: qty } },
      });
      if (taken.count !== 1) throw new TransferError("transfers.overAllocated");
      const t = await tx.transfer.create({
        data: {
          clientId: session.clientId,
          institutionId: session.institutionId,
          gateLineId: lineId,
          ...(fromPurchase ? { purchaseId: entry.id, purchaseLine: line.index } : { gateEntryId: entry.id }),
          gateRef: entry.ref,
          gateDate: dayToDate(entry.day),
          material: line.material,
          unit: line.unit,
          department,
          departmentOther,
          sentQty: qty,
          note: input.note,
          sentById: session.userId,
          sentByName: session.name,
          ...(handedOver ? handedOverData(session, qty) : { status: "TRANSFERRED" }),
        },
      });
      await audit(session, { action: "create", entity: "Transfer", entityId: t.id, newValue: { gateRef: entry.ref, [fromPurchase ? "purchaseId" : "gateEntryId"]: entry.id, line: line.index, material: line.material, qty, unit: line.unit, department, departmentOther, handedOver } }, tx);
      if (!handedOver) {
        await notify(tx, session.clientId, {
          type: "TRANSFER_SENT",
          department,
          data: { material: line.material, qty, unit: line.unit, department, gateRef: entry.ref },
          link: `/transfers/${t.id}`,
          dedupeKey: `transfer-sent:${t.id}`,
        });
      }
      return t;
    });
    if (await decidedInApp(session.clientId, department)) await postToApp(session.clientId, transfer.id);
    return { ok: true, id: transfer.id };
  } catch (e) {
    if (e instanceof TransferError) return { ok: false, error: e.message };
    if (isWriteConflict(e)) return { ok: false, error: "transfers.tryAgain" };
    throw e;
  }
}

export class TransferError extends Error {}

/** Whether the client has an active login for a department (its user then accepts what is sent). */
export async function departmentHasLogin(clientId: string, department: string): Promise<boolean> {
  const role = DEPARTMENT_ROLES[department as LoginDepartment];
  if (!role) return false;
  return (await prisma.user.count({ where: { clientId, role, active: true, deletedAt: { isSet: false } } })) > 0;
}

/** A purchase as an incoming entry, in the same shape as a gate entry (no gate reference). Deleted ones are not. */
async function purchaseEntry(clientId: string, id: string) {
  const p = await tenantDb(clientId).purchase.findFirst({ where: { id } });
  if (!p) return null;
  return { id: p.id, ref: null, day: p.date.toISOString().slice(0, 10), lines: p.lines.map((l, index) => ({ index, material: l.material, qty: l.qty, unit: l.unit })) };
}

/** A department without a login: received in full by the store user who handed it over. */
export function handedOverData(session: Session, qty: number) {
  return { status: "RECEIVED", receivedQty: qty, receivedById: session.userId, receivedByName: session.name, receivedAt: new Date(), receiveNote: null };
}

/** Once a transfer is dealt with, its "material sent" notification (and pop-up) is done for the person who did it. */
async function markSentRead(tx: Pick<TenantTx, "notification">, transferId: string, userId: string) {
  await tx.notification.updateMany({
    where: { dedupeKey: `transfer-sent:${transferId}`, NOT: { readBy: { has: userId } } },
    data: { readBy: { push: userId } },
  });
}

export type ReceiveInput = {
  receivedQty: number;
  note: string | null;
  /** Akshay Bhandar: the stock item to take it in as, or OTHER for a new item named after the material. */
  itemId?: string | null;
  newItemCategory?: string | null;
  /** When the stock item is kept in a unit the sent one cannot be turned into (kg sent, kept in nag): how much that is. */
  stockQty?: number | null;

  today: string;
};

/**
 * The department counts what arrived. Received in full or in part (a shortage is flagged and announced); once
 * received the transfer cannot be received again. Akshay Bhandar's receipt goes into its stock in the same
 * transaction, as a donation stock-in.
 */
export async function receive(session: Session, id: string, input: ReceiveInput): Promise<TransferResult> {
  const db = tenantDb(session.clientId);
  const found = await db.transfer.findFirst({ where: { id } });
  if (!found) return { ok: false, error: "transfers.notFound" };
  // Transfers sent before units were tidied may still say "litre" or "Kg".
  const t = { ...found, unit: normalizeUnit(found.unit) };
  if (!canReceiveFor(session.role, t.department)) return { ok: false, error: "common.denied" };
  // SRP, MedTrack and the School approve in their own application.
  if (await decidedInApp(session.clientId, t.department)) return { ok: false, error: "transfers.approveInApp" };
  if (t.status !== "TRANSFERRED") return { ok: false, error: "transfers.alreadyDone" };
  const received = round6(input.receivedQty);
  const status = receivedStatus(t.sentQty, received);
  if (!status) return { ok: false, error: received > t.sentQty ? "transfers.moreThanSent" : "transfers.qtyRequired" };
  if (!isWholeQty(received, t.unit)) return { ok: false, error: "entries.wholeNumber" };

  // Akshay Bhandar and the Stock room keep stock in this app: work out the item and the quantity in the item's unit.
  let stock: { itemId: string | null; newItem: { category: string } | null; qty: number; milk: boolean } | null = null;
  if (keepsStock(t.department)) {
    if (!session.institutionId) return { ok: false, error: "home.noInstitution" };
    const allowed = departmentCategories(t.department);
    if (input.itemId === OTHER && t.department === "AKSHAY_BHANDAR" && t.unit === "l" && isMilkName(t.material)) {
      // "New item" for milk: it is the milk item, not a second one.
      stock = { itemId: await milkItemId(db, session.clientId), newItem: null, qty: received, milk: true };
    } else if (input.itemId === OTHER) {
      const category = (allowed ?? (CATEGORIES as readonly string[])).includes(input.newItemCategory ?? "") ? input.newItemCategory! : fallbackCategory(t.department);
      stock = { itemId: null, newItem: { category }, qty: received, milk: false };
    } else {
      const item = input.itemId ? await db.item.findFirst({ where: { id: input.itemId, active: true } }) : null;
      if (!item || (allowed && !allowed.includes(item.category))) return { ok: false, error: "transfers.chooseItem" };
      let qty: number;
      if (canConvert(t.unit, item.unit)) qty = item.unit === t.unit ? received : toItemUnit(received, t.unit, item.unit);
      else if (input.stockQty != null && Number.isFinite(input.stockQty) && input.stockQty > 0) qty = round6(input.stockQty);
      // kg cannot be turned into nag by the app: the person counts it.
      else return { ok: false, error: "transfers.stockQtyRequired" };
      if (!isWholeQty(qty, item.unit)) return { ok: false, error: "entries.wholeNumber" };
      stock = { itemId: item.id, newItem: null, qty, milk: item.code === MILK_ITEM_CODE };
    }
  }


  // Bought for the department: it goes into stock as a purchase, at the bill's rate (per stock unit).
  const bought = stock && t.purchaseId ? await db.purchase.findFirst({ where: { id: t.purchaseId, deletedAt: undefined } }) : null;
  const boughtLine = bought && t.purchaseLine != null ? bought.lines[t.purchaseLine] : null;
  // A gate donation's stock-in names who gave it (not the gate registration number).
  const donor = stock && !bought && t.gateEntryId ? ((await gateDonors([t.gateEntryId]).catch(() => null))?.get(t.gateEntryId) ?? "") : "";

  try {
    await db.$transaction(async (tx) => {
      const now = new Date();
      // Conditional on the status, so a double click or two people receiving at once records it only once.
      const done = await tx.transfer.updateMany({
        where: { id, status: "TRANSFERRED" },
        data: { status, receivedQty: received, receiveNote: input.note, receivedById: session.userId, receivedByName: session.name, receivedAt: now },
      });
      if (done.count !== 1) throw new TransferError("transfers.alreadyDone");
      await markSentRead(tx, id, session.userId);

      if (stock) {
        let itemId = stock.itemId;
        if (stock.newItem) {
          const item = await tx.item.create({
            data: {
              clientId: session.clientId,
              code: `NEW-${Date.now().toString(36).toUpperCase()}${Math.floor(Math.random() * 1296).toString(36).toUpperCase()}`,
              nameMr: t.material,
              nameEn: t.material,
              category: stock.newItem.category,
              unit: t.unit,
            },
          });
          await audit(session, { action: "create", entity: "Item", entityId: item.id, newValue: { name: t.material, unit: t.unit, category: stock.newItem.category, from: "transfer" } }, tx);
          itemId = item.id;
        }
        const date = dayToDate(input.today);
        // Milk goes into the milk register (so the day's milk is in one place); everything else is a stock-in.
        const register = stock.milk ? "milk" : "purchase";
        const kind = bought ? "purchase" : "donation";
        // What was paid for the part taken in (its share of the line's total price), and the rate per stock unit
        // (it may have been counted in another unit).
        const paid = boughtLine && boughtLine.qty > 0 ? Math.round(((boughtLine.amount * received) / boughtLine.qty) * 100) / 100 : null;
        const rate = paid != null && stock.qty > 0 ? Math.round((paid / stock.qty) * 100) / 100 : null;
        const entry = await tx.entry.create({
          data: {
            clientId: session.clientId,
            institutionId: session.institutionId!,
            module: register,
            date,
            fields: stock.milk
              ? { milkQty: stock.qty, gateRef: t.gateRef, transferId: t.id, ...(bought ? { purchaseId: bought.id } : {}) }
              : bought
                ? { supplier: `Purchase (${bought.boughtBy})`, billNo: null, transferId: t.id, purchaseId: bought.id }
                : { supplier: donor || "Gate", billNo: null, transferId: t.id },
            lines: stock.milk
              ? []
              : [{ itemId, inQty: stock.qty, kind, note: t.material, ...(rate != null ? { rate, amount: paid } : {}) }],
            remarks: input.note,
            createdById: session.userId,
            createdByName: session.name,
            status: "APPROVED",
          },
        });
        await tx.stockMovement.create({
          data: {
            clientId: session.clientId,
            institutionId: session.institutionId!,
            itemId: itemId!,
            date,
            qty: stock.qty,
            direction: "IN",
            type: kind,
            module: register,
            entryId: entry.id,
            status: "APPROVED",
          },
        });
          await tx.transfer.update({ where: { id }, data: { itemId, entryId: entry.id } });
      }


      await audit(session, { action: "update", entity: "Transfer", entityId: id, oldValue: { status: t.status }, newValue: { status, receivedQty: received, note: input.note } }, tx);
      const data = { material: t.material, qty: received, sent: t.sentQty, short: round6(t.sentQty - received), unit: t.unit, department: t.department, gateRef: t.gateRef };
      await notify(tx, session.clientId, { type: "TRANSFER_RECEIVED", department: null, data, link: `/transfers/${id}`, dedupeKey: `transfer-received:${id}` });
      if (status === "PARTIALLY_RECEIVED") {
        await notify(tx, session.clientId, { type: "TRANSFER_SHORT", department: null, data, link: `/transfers/${id}`, dedupeKey: `transfer-short:${id}` });
      }
    });
  } catch (e) {
    if (e instanceof TransferError) return { ok: false, error: e.message };
    if (isWriteConflict(e)) return { ok: false, error: "transfers.tryAgain" };
    throw e;
  }
  return { ok: true, id };
}

/** SRP, MedTrack and the School decide on material sent to them in their own applications (Palawi's gate only). */
export async function decidedInApp(clientId: string, department: string) {
  return isRequestDepartment(department) && (await gateEnabled(clientId));
}

/**
 * Puts a transfer's request into the department application's collection and records where. The transfer itself
 * is already saved; if this fails the error is kept and the store can send it again.
 */
export async function postToApp(clientId: string, id: string): Promise<boolean> {
  const db = tenantDb(clientId);
  const t = await db.transfer.findFirst({ where: { id } });
  if (!t || !isRequestDepartment(t.department)) return false;
  try {
    // The department application is told who gave it (or who bought it), never the gate registration number.
    const from = t.purchaseId
      ? (await db.purchase.findFirst({ where: { id: t.purchaseId }, select: { boughtBy: true } }))?.boughtBy ?? null
      : t.gateEntryId
        ? ((await gateDonors([t.gateEntryId]).catch(() => null))?.get(t.gateEntryId) ?? null)
        : null;
    const r = await postRequest({
      id: t.id,
      department: t.department,
      material: t.material,
      qty: t.sentQty,
      unit: normalizeUnit(t.unit),
      donorName: from || null,
      bought: !!t.purchaseId,
      gateDate: t.gateDate,
      note: t.note,
      sentByName: t.sentByName,
      sentAt: t.sentAt,
    });
    await db.transfer.update({ where: { id }, data: { externalDb: r.db, externalCollection: r.collection, externalId: r.id, externalAt: new Date(), externalError: null } });
    return true;
  } catch (e) {
    console.error("Posting the request to the department application failed", e);
    await db.transfer.update({ where: { id }, data: { externalError: e instanceof Error ? e.message.slice(0, 300) : "failed" } });
    return false;
  }
}

/** The store sends a request again after posting it failed. */
export async function resendRequest(session: Session, id: string): Promise<TransferResult> {
  if (!canHandle(session)) return { ok: false, error: "common.denied" };
  const db = tenantDb(session.clientId);
  const t = await db.transfer.findFirst({ where: { id } });
  if (!t) return { ok: false, error: "transfers.notFound" };
  if (t.status !== "TRANSFERRED" || !(await decidedInApp(session.clientId, t.department))) return { ok: false, error: "transfers.alreadyDone" };
  return (await postToApp(session.clientId, id)) ? { ok: true, id } : { ok: false, error: "transfers.postFailed" };
}

/**
 * The store takes back a request the department has not decided on yet (sent by mistake). The quantity goes back
 * to the gate line, as when a department refuses.
 */
export async function withdraw(session: Session, id: string, reason: string): Promise<TransferResult> {
  if (!canHandle(session)) return { ok: false, error: "common.denied" };
  if (!reason.trim()) return { ok: false, error: "transfers.reasonRequired" };
  const db = tenantDb(session.clientId);
  const t = await db.transfer.findFirst({ where: { id } });
  if (!t) return { ok: false, error: "transfers.notFound" };
  if (t.status !== "TRANSFERRED" || !isRequestDepartment(t.department)) return { ok: false, error: "transfers.alreadyDone" };
  // First in the department's application, so it cannot be approved there at the same moment.
  if (t.externalId && !(await withdrawRequest(t.department, t))) return { ok: false, error: "transfers.alreadyDecided" };
  try {
    await db.$transaction(async (tx) => {
      const done = await tx.transfer.updateMany({
        where: { id, status: "TRANSFERRED" },
        data: { status: "REJECTED", rejectReason: reason.trim(), receivedById: session.userId, receivedByName: session.name, receivedAt: new Date() },
      });
      if (done.count !== 1) throw new TransferError("transfers.alreadyDone");
      // A gate line gets the quantity back; a purchase has nothing to give back.
      if (t.gateLineId) await tx.gateLine.update({ where: { id: t.gateLineId }, data: { allocatedQty: { decrement: t.sentQty } } });
      await audit(session, { action: "reject", entity: "Transfer", entityId: id, oldValue: { status: t.status }, newValue: { status: "REJECTED", withdrawnByStore: true }, reason: reason.trim() }, tx);
    });
    return { ok: true, id };
  } catch (e) {
    if (e instanceof TransferError) return { ok: false, error: e.message };
    if (isWriteConflict(e)) return { ok: false, error: "transfers.tryAgain" };
    throw e;
  }
}

const APP_NAMES: Record<string, string> = { SRP: "Navneet", MEDTRACK: "Sanjivani (MedTrack)", SCHOOL: "Dnyanmandir" };

/**
 * Reads decisions made in the department applications and applies them here: approved (in full or in part) or
 * rejected (the quantity goes back to the gate line). Called when pages load; at most every 20 seconds per client.
 */
const lastDecisionSync = new Map<string, number>();
export async function syncDepartmentDecisions(clientId: string, opts: { transferId?: string } = {}) {
  const now = Date.now();
  // One transfer's page always checks; the general check runs at most every 20 seconds.
  if (!opts.transferId && (lastDecisionSync.get(clientId) ?? 0) > now - 20_000) return;
  if (!opts.transferId) lastDecisionSync.set(clientId, now);
  if (!(await gateEnabled(clientId))) return;
  const db = tenantDb(clientId);
  try {
    const waiting = await db.transfer.findMany({
      where: { status: "TRANSFERRED", department: { in: [...REQUEST_DEPARTMENTS] }, externalId: { not: null }, ...(opts.transferId ? { id: opts.transferId } : {}) },
    });
    for (const dept of REQUEST_DEPARTMENTS) {
      const mine = waiting.filter((t) => t.department === dept);
      for (const d of await readDecisions(dept, mine)) {
        const t = mine.find((x) => x.id === d.transferId)!;
        await applyDecision(clientId, t, d, APP_NAMES[dept]);
      }
    }
  } catch (e) {
    // A department database being unreachable must not break the page; try again on a later load.
    if (!opts.transferId) lastDecisionSync.delete(clientId);
    console.error("Department decision sync failed", e);
  }
}

async function applyDecision(
  clientId: string,
  t: { id: string; gateLineId: string | null; sentQty: number; material: string; unit: string; department: string; gateRef: string | null; status: string },
  d: { approved: boolean; approvedQty: number | null; decidedBy: string | null; decidedAt: Date | null; rejectReason: string | null },
  app: string,
) {
  const db = tenantDb(clientId);
  const by = `${d.decidedBy ?? app} (${app})`;
  const at = d.decidedAt ?? new Date();
  if (d.approved) {
    const received = round6(d.approvedQty ?? t.sentQty);
    const status = receivedStatus(t.sentQty, received);
    if (!status) {
      console.error(`Ignoring ${app} approval of transfer ${t.id}: quantity ${received} of ${t.sentQty}`);
      return;
    }
    await db.$transaction(async (tx) => {
      const done = await tx.transfer.updateMany({ where: { id: t.id, status: "TRANSFERRED" }, data: { status, receivedQty: received, receivedByName: by, receivedAt: at } });
      if (done.count !== 1) return;
      await audit(null, { clientId, action: "update", entity: "Transfer", entityId: t.id, oldValue: { status: t.status }, newValue: { status, receivedQty: received, approvedIn: app, by } }, tx);
      const data = { material: t.material, qty: received, sent: t.sentQty, short: round6(t.sentQty - received), unit: t.unit, department: t.department, gateRef: t.gateRef };
      await notify(tx, clientId, { type: "TRANSFER_RECEIVED", department: null, data, link: `/transfers/${t.id}`, dedupeKey: `transfer-received:${t.id}` });
      if (status === "PARTIALLY_RECEIVED") await notify(tx, clientId, { type: "TRANSFER_SHORT", department: null, data, link: `/transfers/${t.id}`, dedupeKey: `transfer-short:${t.id}` });
    });
  } else {
    const reason = d.rejectReason ?? "—";
    await db.$transaction(async (tx) => {
      const done = await tx.transfer.updateMany({ where: { id: t.id, status: "TRANSFERRED" }, data: { status: "REJECTED", rejectReason: reason, receivedByName: by, receivedAt: at } });
      if (done.count !== 1) return;
      // A gate line gets the quantity back; a purchase has nothing to give back.
      if (t.gateLineId) await tx.gateLine.update({ where: { id: t.gateLineId }, data: { allocatedQty: { decrement: t.sentQty } } });
      await audit(null, { clientId, action: "reject", entity: "Transfer", entityId: t.id, oldValue: { status: t.status }, newValue: { status: "REJECTED", rejectedIn: app, by }, reason }, tx);
      await notify(tx, clientId, {
        type: "TRANSFER_REJECTED",
        department: null,
        data: { material: t.material, qty: t.sentQty, unit: t.unit, department: t.department, gateRef: t.gateRef, reason },
        link: `/transfers/${t.id}`,
        dedupeKey: `transfer-rejected:${t.id}`,
      });
    });
  }
}

/** The department refuses a transfer; its quantity goes back to the gate line so it can be sent elsewhere. */
export async function reject(session: Session, id: string, reason: string): Promise<TransferResult> {
  if (!reason.trim()) return { ok: false, error: "transfers.reasonRequired" };
  const db = tenantDb(session.clientId);
  const t = await db.transfer.findFirst({ where: { id } });
  if (!t) return { ok: false, error: "transfers.notFound" };
  if (!canReceiveFor(session.role, t.department)) return { ok: false, error: "common.denied" };
  if (await decidedInApp(session.clientId, t.department)) return { ok: false, error: "transfers.approveInApp" };
  try {
    await db.$transaction(async (tx) => {
      const done = await tx.transfer.updateMany({
        where: { id, status: "TRANSFERRED" },
        data: { status: "REJECTED", rejectReason: reason.trim(), receivedById: session.userId, receivedByName: session.name, receivedAt: new Date() },
      });
      if (done.count !== 1) throw new TransferError("transfers.alreadyDone");
      await markSentRead(tx, id, session.userId);
      // A gate line gets the quantity back; a purchase has nothing to give back.
      if (t.gateLineId) await tx.gateLine.update({ where: { id: t.gateLineId }, data: { allocatedQty: { decrement: t.sentQty } } });
      await audit(session, { action: "reject", entity: "Transfer", entityId: id, oldValue: { status: t.status }, newValue: { status: "REJECTED" }, reason: reason.trim() }, tx);
      await notify(tx, session.clientId, {
        type: "TRANSFER_REJECTED",
        department: null,
        data: { material: t.material, qty: t.sentQty, unit: t.unit, department: t.department, gateRef: t.gateRef, reason: reason.trim() },
        link: `/transfers/${id}`,
        dedupeKey: `transfer-rejected:${id}`,
      });
    });
    return { ok: true, id };
  } catch (e) {
    if (e instanceof TransferError) return { ok: false, error: e.message };
    if (isWriteConflict(e)) return { ok: false, error: "transfers.tryAgain" };
    throw e;
  }
}

/** Allocation of each line of the given gate entries: { "<gateEntryId>:<index>": { allocated, departments } }. */
export async function allocations(clientId: string, gateEntryIds: string[]) {
  const map = new Map<string, { allocated: number; departments: Set<string> }>();
  if (!gateEntryIds.length) return map;
  const db = tenantDb(clientId);
  const lines = await db.gateLine.findMany({ where: { gateEntryId: { in: gateEntryIds } }, select: { id: true, gateEntryId: true, lineIndex: true, allocatedQty: true } });
  const transfers = lines.length
    ? await db.transfer.findMany({ where: { gateLineId: { in: lines.map((l) => l.id) }, status: { notIn: ["REJECTED", "FAILED"] } }, select: { gateLineId: true, department: true } })
    : [];
  const byLine = new Map(lines.map((l) => [l.id, `${l.gateEntryId}:${l.lineIndex}`]));
  for (const l of lines) map.set(`${l.gateEntryId}:${l.lineIndex}`, { allocated: l.allocatedQty, departments: new Set() });
  for (const t of transfers) {
    const k = t.gateLineId ? byLine.get(t.gateLineId) : undefined;
    if (k) map.get(k)!.departments.add(t.department);
  }
  return map;
}

export const remainingOf = (qty: number, a?: { allocated: number }) => remaining(qty, a?.allocated ?? 0);

/**
 * Announces gate entries with materials that arrived since the last announced one. Called when pages load;
 * checks the gate database at most once a minute per client.
 */
const lastSync = new Map<string, number>();
export async function syncGateArrivals(clientId: string) {
  const now = Date.now();
  if ((lastSync.get(clientId) ?? 0) > now - 60_000) return;
  lastSync.set(clientId, now);
  if (!(await gateEnabled(clientId))) return;
  const db = tenantDb(clientId);
  try {
    const last = await db.notification.findFirst({ where: { type: "GATE_ARRIVAL" }, orderBy: { createdAt: "desc" }, select: { data: true } });
    const lastId = (last?.data as { gateEntryId?: string } | null)?.gateEntryId ?? null;
    for (const e of await gateEntriesAfter(lastId, lastId ? 50 : 20)) {
      await notify(db, clientId, {
        type: "GATE_ARRIVAL",
        department: null,
        data: { gateEntryId: e.id, gateRef: e.ref, count: e.lines.length, materials: e.lines.map((l) => l.material).join(", ").slice(0, 200) },
        link: `/incoming/${e.id}`,
        dedupeKey: `gate:${e.id}`,
      });
    }
  } catch (e) {
    // The gate database being unreachable must not break the page; try again on a later load.
    lastSync.delete(clientId);
    console.error("Gate sync failed", e);
  }
}

/** What happened to material the central inventory sent (received, short, refused): for whoever sends it. */
const SEND_OUTCOMES = ["TRANSFER_RECEIVED", "TRANSFER_SHORT", "TRANSFER_REJECTED"];

/**
 * Notifications a user sees: only those about their own work.
 * - Department users (Akshay Bhandar, Stock room, Swagat Kaksha, PHP Office): material sent to their department.
 * - Store user: new material at the gate, what happened to material sent out, and material sent to a department the
 *   store accepts for (not the departments with their own login).
 * - Admin: new material at the gate and what happened to material sent out (the admin accepts nothing).
 */
export function notificationWhere(session: Session): Prisma.NotificationWhereInput {
  const mine = departmentOf(session.role);
  if (mine) return { type: "TRANSFER_SENT", department: mine };
  const common: Prisma.NotificationWhereInput[] = [{ type: "GATE_ARRIVAL" }, { type: { in: SEND_OUTCOMES } }];
  if (session.role === "STORE_USER") return { OR: [...common, { type: "TRANSFER_SENT", department: { notIn: LOGIN_DEPARTMENTS } }] };
  return { OR: common };
}

/** Material sent to a department that is waiting to be accepted. */
export const waitingWhere = (department: string) => ({ department, status: "TRANSFERRED" }) as const;
