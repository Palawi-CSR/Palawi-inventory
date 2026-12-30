import "server-only";
import type { Prisma } from "@prisma/client";
import { audit } from "./audit";
import { tenantDb, type TenantDb, type TenantTx } from "./tenant";
import { MODULES, registerCategories, toItemUnit, UNIT_ALTERNATIVES, type ModuleKey, type Role } from "./modules";
import { changeShortages, computeBalances, isWholeQty, linesToMovements, type Movement, type Shortage } from "./stock";
import { milkItemId } from "./milk";
import type { EntryInput } from "./entry-form";
import type { Session } from "./session-token";

export type EngineResult = { ok: true; id: string } | { ok: false; error: string; shortages?: Shortage[] };

export const dayToDate = (day: string) => new Date(`${day}T00:00:00Z`);
export const dateToDay = (d: Date) => d.toISOString().slice(0, 10);

/** Balances per item for an institution: approved, pending in and pending out (optionally ignoring one entry). */
export async function getBalances(db: TenantDb, institutionId: string, opts: { itemIds?: string[]; excludeEntryId?: string; before?: Date } = {}) {
  const rows = await db.stockMovement.groupBy({
    by: ["itemId", "direction", "status"],
    where: {
      institutionId,
      status: { in: ["PENDING", "APPROVED"] },
      ...(opts.itemIds ? { itemId: { in: opts.itemIds } } : {}),
      ...(opts.excludeEntryId ? { entryId: { not: opts.excludeEntryId } } : {}),
      ...(opts.before ? { date: { lt: opts.before } } : {}),
    },
    _sum: { qty: true },
  });
  return computeBalances(rows.map((r) => ({ itemId: r.itemId, direction: r.direction, status: r.status, qty: r._sum.qty ?? 0 })));
}

const NEW_PREFIX = "new:";
const newKey = (name: string) => `${NEW_PREFIX}${name.trim().toLowerCase()}`;

/**
 * Checks the chosen items belong to the register, converts quantities typed in another unit (g for an item kept
 * in kg) and gives "Other" lines a placeholder id. Existing items with the typed name are reused.
 * Returns the "Other" items still to be added (see addNewItems), or an error key.
 */
async function prepareItems(db: TenantDb, module: ModuleKey, input: EntryInput, role: Role): Promise<{ error: string } | { toAdd: { key: string; name: string; unit: string }[] }> {
  const allowed = new Set(registerCategories(module, role));
  const typed = input.lines.filter((l) => l.newItemName);
  const ids = [...new Set(input.lines.map((l) => l.itemId).filter(Boolean))];
  const [items, byName] = await Promise.all([
    ids.length ? db.item.findMany({ where: { id: { in: ids }, active: true }, select: { id: true, category: true, unit: true } }) : [],
    typed.length ? db.item.findMany({ where: { active: true, category: { in: [...allowed] } }, select: { id: true, nameMr: true, nameEn: true, unit: true } }) : [],
  ]);
  if (items.length !== ids.length || items.some((i) => !allowed.has(i.category as never))) return { error: "entries.badItem" };
  const unitOf = new Map<string, string>(items.map((i) => [i.id, i.unit]));
  const toAdd = new Map<string, { key: string; name: string; unit: string }>();
  for (const l of typed) {
    const name = l.newItemName!.trim();
    const found = byName.find((i) => i.nameMr.trim().toLowerCase() === name.toLowerCase() || i.nameEn.trim().toLowerCase() === name.toLowerCase());
    if (found) {
      l.itemId = found.id;
      unitOf.set(found.id, found.unit);
    } else {
      l.itemId = newKey(name);
      if (!toAdd.has(l.itemId)) toAdd.set(l.itemId, { key: l.itemId, name, unit: l.newItemUnit || "piece" });
      unitOf.set(l.itemId, l.newItemUnit || "piece");
    }
  }
  for (const l of input.lines) {
    const unit = unitOf.get(l.itemId);
    if (unit && l.enteredUnit && l.enteredUnit !== unit) {
      if (l.inQty != null) l.inQty = toItemUnit(l.inQty, l.enteredUnit, unit);
      if (l.outQty != null) l.outQty = toItemUnit(l.outQty, l.enteredUnit, unit);
      // The total price stays as typed; the rate is per item unit.
      const q = l.inQty ?? l.outQty ?? 0;
      if (l.amount != null && q > 0) l.rate = Math.round((l.amount / q) * 100) / 100;
    }
    // Things counted in nag (pieces), packets, cylinders ... are given out whole.
    const typedIn = l.enteredUnit && unit && UNIT_ALTERNATIVES[unit]?.[l.enteredUnit] ? l.enteredUnit : unit;
    const broken = (q: number | null) => q != null && unit && typedIn && (!isWholeQty(q, unit) || !isWholeQty(toItemUnit(q, unit, typedIn), typedIn));
    if (broken(l.inQty) || broken(l.outQty)) {
      return { error: "entries.wholeNumber" };
    }
  }
  return { toAdd: [...toAdd.values()] };
}

/** Adds the "Other" items typed in an entry to the item list and puts their ids on the lines. */
async function addNewItems(session: Session, tx: TenantTx, module: ModuleKey, input: EntryInput, toAdd: { key: string; name: string; unit: string }[]) {
  const ids = new Map<string, string>();
  const cats = MODULES[module].categories;
  const category = cats.includes("OTHER" as never) ? "OTHER" : cats[0];
  for (const n of toAdd) {
    const item = await tx.item.create({
      data: { clientId: session.clientId, code: `NEW-${Date.now().toString(36).toUpperCase()}${Math.floor(Math.random() * 1296).toString(36).toUpperCase()}`, nameMr: n.name, nameEn: n.name, category, unit: n.unit },
    });
    await audit(session, { action: "create", entity: "Item", entityId: item.id, newValue: { name: n.name, unit: n.unit, category, from: module } }, tx);
    for (const l of input.lines) if (l.itemId === n.key) l.itemId = item.id;
    ids.set(n.key, item.id);
  }
  return ids;
}

/** A new item has no stock, so it can only be added to stock, not taken out. */
const newItemShort = (shortages: Shortage[]) => shortages.some((s) => s.itemId.startsWith(NEW_PREFIX));

/** Stock that may be used, per item, leaving out one entry: approved + pending in − pending out. */
async function usableStock(db: TenantDb, institutionId: string, itemIds: string[], excludeEntryId?: string) {
  const ids = [...new Set(itemIds)].filter((id) => !id.startsWith(NEW_PREFIX));
  const bal = ids.length ? await getBalances(db, institutionId, { itemIds: ids, excludeEntryId }) : new Map();
  return (id: string) => {
    const b = bal.get(id);
    return b ? b.approved + b.pendingIn - b.pendingOut : 0;
  };
}

/**
 * The stock movements an entry makes. Milk ordered adds to the milk stock item; vegetables and fruit are given out
 * from stock first (see linesToMovements); the other registers follow their line mode.
 */
async function entryMovements(session: Session, db: TenantDb, institutionId: string, module: ModuleKey, input: EntryInput, excludeEntryId?: string): Promise<Movement[]> {
  if (module === "milk") {
    const qty = Number(input.fields.milkQty ?? 0);
    return qty > 0 ? [{ itemId: await milkItemId(db, session.clientId), qty, direction: "IN", type: "purchase" }] : [];
  }
  const stock = MODULES[module].lineMode === "sameday" ? await usableStock(db, institutionId, input.lines.map((l) => l.itemId), excludeEntryId) : undefined;
  return linesToMovements(module, input.lines, stock);
}

/** Movements already saved for an entry (what editing or deleting it would undo). */
async function savedMovements(db: TenantDb, entryId: string): Promise<Movement[]> {
  const rows = await db.stockMovement.findMany({ where: { entryId }, select: { itemId: true, qty: true, direction: true, type: true } });
  return rows.map((r) => ({ itemId: r.itemId, qty: r.qty, direction: r.direction, type: r.type }));
}

function movementRows(session: Session, institutionId: string, module: ModuleKey, entryId: string, date: string, movements: Movement[], newIds: Map<string, string>) {
  return movements.map((m) => ({
    clientId: session.clientId,
    institutionId,
    itemId: newIds.get(m.itemId) ?? m.itemId,
    qty: m.qty,
    direction: m.direction,
    type: m.type,
    module,
    entryId,
    date: dayToDate(date),
    // No approval step: what the store records counts in stock straight away.
    status: "APPROVED" as const,
  }));
}

const linesForDb = (input: EntryInput): Prisma.EntryLineCreateInput[] =>
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  input.lines.map(({ enteredUnit, newItemName, newItemUnit, ...l }) => ({ ...l, expiryDate: l.expiryDate ? dayToDate(l.expiryDate) : null }));

export async function createEntry(session: Session, module: ModuleKey, input: EntryInput): Promise<EngineResult> {
  if (!MODULES[module].createRoles.includes(session.role)) return { ok: false, error: "common.denied" };
  if (!session.institutionId) return { ok: false, error: "home.noInstitution" };
  const institutionId = session.institutionId;
  const db = tenantDb(session.clientId);
  const prep = await prepareItems(db, module, input, session.role);
  if ("error" in prep) return { ok: false, error: prep.error };
  const movements = await entryMovements(session, db, institutionId, module, input);
  const shortages = changeShortages([], movements, await usableStock(db, institutionId, movements.map((m) => m.itemId)));
  if (newItemShort(shortages)) return { ok: false, error: "entries.newItemNoStock" };
  if (shortages.length) return { ok: false, error: "entries.insufficient", shortages };

  const entry = await db.$transaction(async (tx) => {
    const newIds = await addNewItems(session, tx, module, input, prep.toAdd);
    const e = await tx.entry.create({
      data: {
        clientId: session.clientId,
        institutionId,
        module,
        date: dayToDate(input.date),
        childCount: input.childCount,
        fields: input.fields,
        lines: linesForDb(input),
        remarks: input.remarks,
        createdById: session.userId,
        createdByName: session.name,
        status: "APPROVED",
      },
    });
    const rows = movementRows(session, institutionId, module, e.id, input.date, movements, newIds);
    if (rows.length) await tx.stockMovement.createMany({ data: rows });
    await audit(session, { action: "create", entity: "Entry", entityId: e.id, newValue: { module, ...input } }, tx);
    return e;
  });
  return { ok: true, id: entry.id };
}

/**
 * Approved stock just before an entry: everything approved on earlier days plus entries approved
 * earlier on the same day (e.g. the morning's purchase before the day's consumption).
 */
export async function openingForEntry(db: TenantDb, entry: { id: string; institutionId: string; date: Date; createdAt: Date }, itemIds: string[]) {
  const before = await getBalances(db, entry.institutionId, { before: entry.date, itemIds });
  const earlier = await db.entry.findMany({
    where: { institutionId: entry.institutionId, date: entry.date, status: "APPROVED", createdAt: { lt: entry.createdAt }, id: { not: entry.id } },
    select: { id: true },
  });
  if (earlier.length) {
    const same = await db.stockMovement.groupBy({
      by: ["itemId", "direction"],
      where: { entryId: { in: earlier.map((e) => e.id) }, itemId: { in: itemIds }, status: "APPROVED" },
      _sum: { qty: true },
    });
    for (const r of same) {
      const b = before.get(r.itemId) ?? { approved: 0, pendingIn: 0, pendingOut: 0 };
      b.approved = Math.round((b.approved + (r.direction === "IN" ? 1 : -1) * (r._sum.qty ?? 0)) * 1000) / 1000;
      before.set(r.itemId, b);
    }
  }
  return before;
}

/**
 * Only the person who recorded an entry may correct or delete it. There is no approval step,
 * so entries count as soon as they are saved; the admin views them but does not change them.
 */
export function canEdit(session: Session, entry: { createdById: string; fields?: Prisma.JsonValue | null }) {
  // A stock-in made by receiving a gate transfer is changed through the transfer, so the two always agree.
  const fromTransfer = !!(entry.fields && typeof entry.fields === "object" && "transferId" in entry.fields);
  return entry.createdById === session.userId && !fromTransfer;
}

export async function updateEntry(session: Session, id: string, input: EntryInput): Promise<EngineResult> {
  const db = tenantDb(session.clientId);
  const before = await db.entry.findFirst({ where: { id } });
  if (!before) return { ok: false, error: "entries.notFound" };
  if (!canEdit(session, before)) return { ok: false, error: "entries.locked" };
  const mod = before.module as ModuleKey;
  // Admin-only header fields keep their value when a store user edits.
  const prevFields = (before.fields ?? {}) as Record<string, string | number | null>;
  for (const f of MODULES[mod].header) if (f.adminOnly && session.role !== "ADMIN") input.fields[f.name] = prevFields[f.name] ?? null;
  const prep = await prepareItems(db, mod, input, session.role);
  if ("error" in prep) return { ok: false, error: prep.error };
  const [was, movements] = await Promise.all([savedMovements(db, id), entryMovements(session, db, before.institutionId, mod, input, id)]);
  const shortages = changeShortages(was, movements, await usableStock(db, before.institutionId, [...was, ...movements].map((m) => m.itemId), id));
  if (newItemShort(shortages)) return { ok: false, error: "entries.newItemNoStock" };
  if (shortages.length) return { ok: false, error: "entries.insufficient", shortages };

  await db.$transaction(async (tx) => {
    const newIds = await addNewItems(session, tx, mod, input, prep.toAdd);
    await tx.entry.update({
      where: { id },
      data: {
        date: dayToDate(input.date),
        childCount: input.childCount,
        fields: input.fields,
        lines: { set: linesForDb(input) },
        remarks: input.remarks,
        status: "APPROVED",
        rejectReason: null,
      },
    });
    await tx.stockMovement.deleteMany({ where: { entryId: id } });
    const rows = movementRows(session, before.institutionId, mod, id, input.date, movements, newIds);
    if (rows.length) await tx.stockMovement.createMany({ data: rows });
    await audit(
      session,
      {
        action: "update",
        entity: "Entry",
        entityId: id,
        oldValue: { date: dateToDay(before.date), childCount: before.childCount, fields: before.fields, lines: before.lines, remarks: before.remarks, status: before.status },
        newValue: input,
      },
      tx,
    );
  });
  return { ok: true, id };
}

/** Sets admin-only header fields (e.g. medical officer verification) at any status. */
export async function setAdminFields(session: Session, id: string, values: Record<string, string | null>): Promise<EngineResult> {
  if (session.role !== "ADMIN") return { ok: false, error: "common.denied" };
  const db = tenantDb(session.clientId);
  const e = await db.entry.findFirst({ where: { id } });
  if (!e) return { ok: false, error: "entries.notFound" };
  const allowed = MODULES[e.module as ModuleKey].header.filter((f) => f.adminOnly).map((f) => f.name);
  const prev = (e.fields ?? {}) as Record<string, unknown>;
  const next = { ...prev };
  for (const k of allowed) next[k] = values[k]?.trim() || null;
  await db.entry.update({ where: { id }, data: { fields: next as Prisma.InputJsonValue } });
  await audit(session, { action: "update", entity: "Entry", entityId: id, oldValue: Object.fromEntries(allowed.map((k) => [k, prev[k] ?? null])), newValue: Object.fromEntries(allowed.map((k) => [k, next[k]])) });
  return { ok: true, id };
}

async function nextReceiptNo(tx: TenantTx, clientId: string, clientCode: string, date: Date) {
  const y = date.getUTCMonth() >= 3 ? date.getUTCFullYear() : date.getUTCFullYear() - 1;
  const fy = `${y}-${String((y + 1) % 100).padStart(2, "0")}`;
  const c = await tx.counter.upsert({
    where: { clientId_name: { clientId, name: `receipt:${fy}` } },
    create: { clientId, name: `receipt:${fy}`, value: 1 },
    update: { value: { increment: 1 } },
  });
  return `${clientCode}/${fy}/${String(c.value).padStart(4, "0")}`;
}

/** Approves donations tied to an entry or visit and gives each a receipt number. */
export async function approveDonations(session: Session, tx: TenantTx, where: Prisma.DonationWhereInput) {
  const client = await tx.client.findUniqueOrThrow({ where: { id: session.clientId }, select: { code: true } });
  const donations = await tx.donation.findMany({ where: { ...where, clientId: session.clientId, status: "PENDING", deletedAt: { isSet: false } } });
  for (const d of donations) {
    await tx.donation.update({
      where: { id: d.id },
      data: { status: "APPROVED", receiptNo: d.receiptNo ?? (await nextReceiptNo(tx, session.clientId, client.code, d.date)) },
    });
  }
}

export async function deleteEntry(session: Session, id: string): Promise<EngineResult> {
  const db = tenantDb(session.clientId);
  const e = await db.entry.findFirst({ where: { id } });
  if (!e) return { ok: false, error: "entries.notFound" };
  if (!canEdit(session, e)) return { ok: false, error: "entries.locked" };
  // Deleting stock that has already been used would leave less than nothing.
  const was = await savedMovements(db, id);
  const shortages = changeShortages(was, [], await usableStock(db, e.institutionId, was.map((m) => m.itemId), id));
  if (shortages.length) return { ok: false, error: "entries.deleteShort", shortages };
  await db.$transaction(async (tx) => {
    await tx.entry.update({ where: { id }, data: { deletedAt: new Date() } });
    await tx.stockMovement.deleteMany({ where: { entryId: id } });
    await tx.donation.updateMany({ where: { entryId: id, clientId: session.clientId }, data: { deletedAt: new Date() } });
    await audit(session, { action: "delete", entity: "Entry", entityId: id, oldValue: { module: e.module, date: dateToDay(e.date), lines: e.lines } }, tx);
  });
  return { ok: true, id };
}
