import "server-only";
import type { Prisma } from "@prisma/client";
import { audit } from "./audit";
import { tenantDb, type TenantDb, type TenantTx } from "./tenant";
import { MODULES, toItemUnit, type ModuleKey } from "./modules";
import { computeBalances, findShortages, linesToMovements, type Shortage } from "./stock";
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
async function prepareItems(db: TenantDb, module: ModuleKey, input: EntryInput): Promise<{ error: string } | { toAdd: { key: string; name: string; unit: string }[] }> {
  const cfg = MODULES[module];
  const allowed = new Set(cfg.categories);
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
      if (l.rate != null) l.amount = Math.round(l.rate * (l.inQty ?? l.outQty ?? 0) * 100) / 100;
    }
  }
  return { toAdd: [...toAdd.values()] };
}

/** Adds the "Other" items typed in an entry to the item list and puts their ids on the lines. */
async function addNewItems(session: Session, tx: TenantTx, module: ModuleKey, input: EntryInput, toAdd: { key: string; name: string; unit: string }[]) {
  const cats = MODULES[module].categories;
  const category = cats.includes("OTHER" as never) ? "OTHER" : cats[0];
  for (const n of toAdd) {
    const item = await tx.item.create({
      data: { clientId: session.clientId, code: `NEW-${Date.now().toString(36).toUpperCase()}${Math.floor(Math.random() * 1296).toString(36).toUpperCase()}`, nameMr: n.name, nameEn: n.name, category, unit: n.unit },
    });
    await audit(session, { action: "create", entity: "Item", entityId: item.id, newValue: { name: n.name, unit: n.unit, category, from: module } }, tx);
    for (const l of input.lines) if (l.itemId === n.key) l.itemId = item.id;
  }
}

/** A new item has no stock, so it can only be added to stock, not taken out. */
const newItemShort = (shortages: Shortage[]) => shortages.some((s) => s.itemId.startsWith(NEW_PREFIX));

/** Stock that may be used when entering: approved + pending in − pending out of other entries. */
async function entryShortages(db: TenantDb, institutionId: string, module: ModuleKey, input: EntryInput, excludeEntryId?: string) {
  const movements = linesToMovements(module, input.lines);
  if (!movements.some((m) => m.direction === "OUT")) return [];
  const bal = await getBalances(db, institutionId, { itemIds: movements.map((m) => m.itemId), excludeEntryId });
  return findShortages(movements, (id) => {
    const b = bal.get(id);
    return b ? b.approved + b.pendingIn - b.pendingOut : 0;
  });
}

function movementRows(session: Session, institutionId: string, module: ModuleKey, entryId: string, input: EntryInput) {
  return linesToMovements(module, input.lines).map((m) => ({
    clientId: session.clientId,
    institutionId,
    itemId: m.itemId,
    qty: m.qty,
    direction: m.direction,
    type: m.type,
    module,
    entryId,
    date: dayToDate(input.date),
    status: "PENDING" as const,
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
  const prep = await prepareItems(db, module, input);
  if ("error" in prep) return { ok: false, error: prep.error };
  const shortages = await entryShortages(db, institutionId, module, input);
  if (newItemShort(shortages)) return { ok: false, error: "entries.newItemNoStock" };
  if (shortages.length) return { ok: false, error: "entries.insufficient", shortages };

  const entry = await db.$transaction(async (tx) => {
    await addNewItems(session, tx, module, input, prep.toAdd);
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
      },
    });
    const rows = movementRows(session, institutionId, module, e.id, input);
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
 * Only the person who recorded an entry may edit or delete it, while it is pending or rejected.
 * The admin reviews (approve / reject / unlock) but does not change store entries.
 */
export function canEdit(session: Session, entry: { status: string; createdById: string }) {
  if (entry.status === "APPROVED") return false;
  return entry.createdById === session.userId;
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
  const prep = await prepareItems(db, mod, input);
  if ("error" in prep) return { ok: false, error: prep.error };
  const shortages = await entryShortages(db, before.institutionId, mod, input, id);
  if (newItemShort(shortages)) return { ok: false, error: "entries.newItemNoStock" };
  if (shortages.length) return { ok: false, error: "entries.insufficient", shortages };

  await db.$transaction(async (tx) => {
    await addNewItems(session, tx, mod, input, prep.toAdd);
    await tx.entry.update({
      where: { id },
      data: {
        date: dayToDate(input.date),
        childCount: input.childCount,
        fields: input.fields,
        lines: { set: linesForDb(input) },
        remarks: input.remarks,
        status: "PENDING",
        rejectReason: null,
      },
    });
    await tx.stockMovement.deleteMany({ where: { entryId: id } });
    const rows = movementRows(session, before.institutionId, mod, id, input);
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

export async function approveEntry(session: Session, id: string, overrideReason?: string): Promise<EngineResult> {
  if (session.role !== "ADMIN") return { ok: false, error: "common.denied" };
  const db = tenantDb(session.clientId);
  const e = await db.entry.findFirst({ where: { id } });
  if (!e) return { ok: false, error: "entries.notFound" };
  if (e.status !== "PENDING") return { ok: false, error: "entries.notPending" };

  // At approval only approved stock counts. Negative stock needs an explicit admin reason.
  const movements = linesToMovements(e.module as ModuleKey, e.lines);
  if (movements.some((m) => m.direction === "OUT")) {
    const bal = await getBalances(db, e.institutionId, { itemIds: movements.map((m) => m.itemId) });
    const shortages = findShortages(movements, (itemId) => bal.get(itemId)?.approved ?? 0);
    if (shortages.length && !overrideReason?.trim()) return { ok: false, error: "entries.insufficientApproved", shortages };
  }

  await db.$transaction(async (tx) => {
    await tx.entry.update({
      where: { id },
      data: {
        status: "APPROVED",
        approvedById: session.userId,
        approvedByName: session.name,
        approvedAt: new Date(),
        overrideReason: overrideReason?.trim() || null,
      },
    });
    await tx.stockMovement.updateMany({ where: { entryId: id }, data: { status: "APPROVED" } });
    await approveDonations(session, tx, { entryId: id });
    await audit(session, { action: "approve", entity: "Entry", entityId: id, reason: overrideReason?.trim() || undefined }, tx);
  });
  return { ok: true, id };
}

export async function rejectEntry(session: Session, id: string, reason: string): Promise<EngineResult> {
  if (session.role !== "ADMIN") return { ok: false, error: "common.denied" };
  if (!reason.trim()) return { ok: false, error: "entries.reasonRequired" };
  const db = tenantDb(session.clientId);
  const e = await db.entry.findFirst({ where: { id } });
  if (!e) return { ok: false, error: "entries.notFound" };
  if (e.status !== "PENDING") return { ok: false, error: "entries.notPending" };
  await db.$transaction(async (tx) => {
    await tx.entry.update({ where: { id }, data: { status: "REJECTED", rejectReason: reason.trim() } });
    await tx.stockMovement.updateMany({ where: { entryId: id }, data: { status: "REJECTED" } });
    await tx.donation.updateMany({ where: { entryId: id, clientId: session.clientId }, data: { status: "REJECTED" } });
    await audit(session, { action: "reject", entity: "Entry", entityId: id, reason: reason.trim() }, tx);
  });
  return { ok: true, id };
}

export async function unlockEntry(session: Session, id: string, reason: string): Promise<EngineResult> {
  if (session.role !== "ADMIN") return { ok: false, error: "common.denied" };
  if (!reason.trim()) return { ok: false, error: "entries.reasonRequired" };
  const db = tenantDb(session.clientId);
  const e = await db.entry.findFirst({ where: { id } });
  if (!e) return { ok: false, error: "entries.notFound" };
  if (e.status !== "APPROVED") return { ok: false, error: "entries.notApproved" };
  await db.$transaction(async (tx) => {
    await tx.entry.update({
      where: { id },
      data: { status: "PENDING", approvedById: null, approvedByName: null, approvedAt: null, overrideReason: null },
    });
    await tx.stockMovement.updateMany({ where: { entryId: id }, data: { status: "PENDING" } });
    await audit(session, { action: "unlock", entity: "Entry", entityId: id, oldValue: { approvedBy: e.approvedByName, approvedAt: e.approvedAt }, reason: reason.trim() }, tx);
  });
  return { ok: true, id };
}

export async function deleteEntry(session: Session, id: string): Promise<EngineResult> {
  const db = tenantDb(session.clientId);
  const e = await db.entry.findFirst({ where: { id } });
  if (!e) return { ok: false, error: "entries.notFound" };
  if (!canEdit(session, e)) return { ok: false, error: "entries.locked" };
  await db.$transaction(async (tx) => {
    await tx.entry.update({ where: { id }, data: { deletedAt: new Date() } });
    await tx.stockMovement.deleteMany({ where: { entryId: id } });
    await tx.donation.updateMany({ where: { entryId: id, clientId: session.clientId }, data: { deletedAt: new Date() } });
    await audit(session, { action: "delete", entity: "Entry", entityId: id, oldValue: { module: e.module, date: dateToDay(e.date), lines: e.lines } }, tx);
  });
  return { ok: true, id };
}

/** Approves everything pending on one day (all registers + gate visits). Entries short of stock are skipped. */
export async function approveDay(session: Session, day: string) {
  if (session.role !== "ADMIN") return { approved: 0, skipped: 0 };
  const db = tenantDb(session.clientId);
  const date = dayToDate(day);
  let pending = await db.entry.findMany({
    where: { date, status: "PENDING", ...(session.institutionId ? { institutionId: session.institutionId } : {}) },
    select: { id: true },
    orderBy: { createdAt: "asc" },
  });
  let approved = 0;
  // Second pass: an entry that consumes stock may have been reached before the purchase that funds it.
  for (let pass = 0; pass < 2 && pending.length; pass++) {
    const retry: typeof pending = [];
    for (const p of pending) {
      const r = await approveEntry(session, p.id);
      if (r.ok) approved++;
      else retry.push(p);
    }
    pending = retry;
  }
  let skipped = pending.length;
  const { approveVisit } = await import("./visits");
  const visits = await db.visit.findMany({ where: { date, status: "PENDING" }, select: { id: true } });
  for (const v of visits) {
    const r = await approveVisit(session, v.id);
    if (r.ok) approved++;
    else skipped++;
  }
  return { approved, skipped };
}
