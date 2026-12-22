import "server-only";
import { Prisma } from "@prisma/client";
import { audit } from "./audit";
import { tenantDb, type TenantTx } from "./tenant";
import { canConvert, CATEGORIES, MILK_ITEM_CODE, OTHER, toItemUnit } from "./modules";
import { isWholeQty } from "./stock";
import { isMilkName, milkItemId } from "./milk";
import { dayToDate } from "./entries";
import { gateEnabled, gateEntriesAfter, gateEntry } from "./gate-source";
import { isDepartment, normalizeUnit, receivedStatus, remaining, type Department } from "./transfer-rules";
import type { Session } from "./session-token";
import { canReceiveFor } from "./roles";

export type TransferResult = { ok: true; id: string } | { ok: false; error: string };

const EPS = 1e-9;
const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
const isUniqueClash = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
/** Two transactions changed the same record at once; the loser is told to try again. */
const isWriteConflict = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2034";

/** Sending from the central store is done by store users; the admin only views. */
const canHandle = (session: Session) => session.role === "STORE_USER";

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
 * Sends part (or all) of a gate material line to a department. The quantity is checked against what is still
 * unallocated in the same conditional update that takes it, so a line can never be sent twice over.
 */
export async function allocate(
  session: Session,
  input: { gateEntryId: string; lineIndex: number; department: string; qty: number; note: string | null },
): Promise<TransferResult> {
  if (!canHandle(session)) return { ok: false, error: "common.denied" };
  if (!(await gateEnabled(session.clientId))) return { ok: false, error: "common.denied" };
  if (!isDepartment(input.department)) return { ok: false, error: "transfers.chooseDepartment" };
  if (!Number.isFinite(input.qty) || input.qty <= 0) return { ok: false, error: "transfers.qtyRequired" };
  const entry = await gateEntry(input.gateEntryId);
  const line = entry?.lines.find((l) => l.index === input.lineIndex);
  if (!entry || !line) return { ok: false, error: "transfers.gateNotFound" };
  const qty = round6(input.qty);
  if (qty > line.qty + EPS) return { ok: false, error: "transfers.overAllocated" };
  const db = tenantDb(session.clientId);
  const department = input.department as Department;

  const key = { clientId: session.clientId, gateEntryId: entry.id, lineIndex: line.index };
  // The line record is created once; two people allocating it at the same moment both end up using the one record.
  let gateLine = await db.gateLine.findFirst({ where: key });
  if (!gateLine) {
    try {
      gateLine = await db.gateLine.create({ data: { ...key, gateRef: entry.ref, material: line.material, qty: line.qty, unit: line.unit, gateDate: dayToDate(entry.day) } });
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
          gateEntryId: entry.id,
          gateRef: entry.ref,
          gateDate: dayToDate(entry.day),
          material: line.material,
          unit: line.unit,
          department,
          sentQty: qty,
          status: "TRANSFERRED",
          note: input.note,
          sentById: session.userId,
          sentByName: session.name,
        },
      });
      await audit(session, { action: "create", entity: "Transfer", entityId: t.id, newValue: { gateRef: entry.ref, gateEntryId: entry.id, line: line.index, material: line.material, qty, unit: line.unit, department } }, tx);
      await notify(tx, session.clientId, {
        type: "TRANSFER_SENT",
        department,
        data: { material: line.material, qty, unit: line.unit, department, gateRef: entry.ref },
        link: `/transfers/${t.id}`,
        dedupeKey: `transfer-sent:${t.id}`,
      });
      return t;
    });
    return { ok: true, id: transfer.id };
  } catch (e) {
    if (e instanceof TransferError) return { ok: false, error: e.message };
    if (isWriteConflict(e)) return { ok: false, error: "transfers.tryAgain" };
    throw e;
  }
}

class TransferError extends Error {}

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
  if (t.status !== "TRANSFERRED") return { ok: false, error: "transfers.alreadyDone" };
  const received = round6(input.receivedQty);
  const status = receivedStatus(t.sentQty, received);
  if (!status) return { ok: false, error: received > t.sentQty ? "transfers.moreThanSent" : "transfers.qtyRequired" };
  if (!isWholeQty(received, t.unit)) return { ok: false, error: "entries.wholeNumber" };

  // Akshay Bhandar keeps stock in this app: work out the item and the quantity in the item's unit.
  let stock: { itemId: string | null; newItem: { category: string } | null; qty: number; milk: boolean } | null = null;
  if (t.department === "AKSHAY_BHANDAR") {
    if (!session.institutionId) return { ok: false, error: "home.noInstitution" };
    if (input.itemId === OTHER && t.unit === "l" && isMilkName(t.material)) {
      // "New item" for milk: it is the milk item, not a second one.
      stock = { itemId: await milkItemId(db, session.clientId), newItem: null, qty: received, milk: true };
    } else if (input.itemId === OTHER) {
      const category = (CATEGORIES as readonly string[]).includes(input.newItemCategory ?? "") ? input.newItemCategory! : "OTHER";
      stock = { itemId: null, newItem: { category }, qty: received, milk: false };
    } else {
      const item = input.itemId ? await db.item.findFirst({ where: { id: input.itemId, active: true } }) : null;
      if (!item) return { ok: false, error: "transfers.chooseItem" };
      let qty: number;
      if (canConvert(t.unit, item.unit)) qty = item.unit === t.unit ? received : toItemUnit(received, t.unit, item.unit);
      else if (input.stockQty != null && Number.isFinite(input.stockQty) && input.stockQty > 0) qty = round6(input.stockQty);
      // kg cannot be turned into nag by the app: the person counts it.
      else return { ok: false, error: "transfers.stockQtyRequired" };
      if (!isWholeQty(qty, item.unit)) return { ok: false, error: "entries.wholeNumber" };
      stock = { itemId: item.id, newItem: null, qty, milk: item.code === MILK_ITEM_CODE };
    }
  }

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
        const entry = await tx.entry.create({
          data: {
            clientId: session.clientId,
            institutionId: session.institutionId!,
            module: register,
            date,
            fields: stock.milk
              ? { milkQty: stock.qty, gateRef: t.gateRef, transferId: t.id }
              : { supplier: t.gateRef ? `Gate ${t.gateRef}` : "Gate", billNo: null, transferId: t.id },
            lines: stock.milk ? [] : [{ itemId, inQty: stock.qty, kind: "donation", note: t.material }],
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
            type: "donation",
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
    return { ok: true, id };
  } catch (e) {
    if (e instanceof TransferError) return { ok: false, error: e.message };
    if (isWriteConflict(e)) return { ok: false, error: "transfers.tryAgain" };
    throw e;
  }
}

/** The department refuses a transfer; its quantity goes back to the gate line so it can be sent elsewhere. */
export async function reject(session: Session, id: string, reason: string): Promise<TransferResult> {
  if (!reason.trim()) return { ok: false, error: "transfers.reasonRequired" };
  const db = tenantDb(session.clientId);
  const t = await db.transfer.findFirst({ where: { id } });
  if (!t) return { ok: false, error: "transfers.notFound" };
  if (!canReceiveFor(session.role, t.department)) return { ok: false, error: "common.denied" };
  try {
    await db.$transaction(async (tx) => {
      const done = await tx.transfer.updateMany({
        where: { id, status: "TRANSFERRED" },
        data: { status: "REJECTED", rejectReason: reason.trim(), receivedById: session.userId, receivedByName: session.name, receivedAt: new Date() },
      });
      if (done.count !== 1) throw new TransferError("transfers.alreadyDone");
      await markSentRead(tx, id, session.userId);
      await tx.gateLine.update({ where: { id: t.gateLineId }, data: { allocatedQty: { decrement: t.sentQty } } });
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
  const [lines, transfers] = await Promise.all([
    db.gateLine.findMany({ where: { gateEntryId: { in: gateEntryIds } }, select: { id: true, gateEntryId: true, lineIndex: true, allocatedQty: true } }),
    db.transfer.findMany({ where: { gateEntryId: { in: gateEntryIds }, status: { notIn: ["REJECTED", "FAILED"] } }, select: { gateLineId: true, department: true } }),
  ]);
  const byLine = new Map(lines.map((l) => [l.id, `${l.gateEntryId}:${l.lineIndex}`]));
  for (const l of lines) map.set(`${l.gateEntryId}:${l.lineIndex}`, { allocated: l.allocatedQty, departments: new Set() });
  for (const t of transfers) {
    const k = byLine.get(t.gateLineId);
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

/**
 * Notifications a user sees. The Akshay Bhandar user sees only material sent to Akshay Bhandar; the store user and
 * the admin see everything (they still handle the other departments).
 */
export function notificationWhere(session: Session): Prisma.NotificationWhereInput {
  if (session.role === "BHANDAR_USER") return { type: "TRANSFER_SENT", department: "AKSHAY_BHANDAR" };
  return {};
}

/** Material sent to Akshay Bhandar that is waiting to be accepted. */
export const bhandarWaitingWhere = { department: "AKSHAY_BHANDAR", status: "TRANSFERRED" } as const;
