import "server-only";
import { z } from "zod";
import { audit } from "./audit";
import { tenantDb, type TenantDb } from "./tenant";
import { dateToDay, dayToDate, type EngineResult } from "./entries";
import { OTHER } from "./modules";
import { afterMainEnd, checkFillWeights, checkMainEndWeight, cylinderState, type FillLike } from "./gas-rules";
import type { Session } from "./session-token";
import { recordsBhandar } from "./roles";

// Cylinders and their fills are recorded by the store user; the admin views them.
const canRecord = (s: Session) => recordsBhandar(s.role) && !!s.institutionId;

export type GasResult = EngineResult | { ok: false; error: string; errors: Record<string, string> };

const optNum = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() ? Number(v.replace(/,/g, "")) : null))
  .refine((v) => v === null || (Number.isFinite(v) && v >= 0), "invalid");
const optText = (max: number) => z.string().trim().max(max, `tooLong:${max}`).optional().transform((v) => v || null);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "required");

export const cylinderSchema = z
  .object({
    tag: z.string({ error: "required" }).trim().min(1, "required").max(20, "tooLong:20"),
    serialNo: optText(40),
    capacity: z.string().optional(),
    capacityOther: optNum,
    emptyWeight: optNum,
    notes: optText(500),
  })
  .transform((v) => ({
    tag: v.tag,
    serialNo: v.serialNo,
    capacityKg: v.capacity === OTHER ? v.capacityOther : v.capacity ? Number(v.capacity) || null : null,
    emptyWeight: v.emptyWeight,
    notes: v.notes,
  }));
export type CylinderInput = z.infer<typeof cylinderSchema>;

/** Adds (id null) or edits a cylinder. Tags are unique within the institution. */
export async function saveCylinder(session: Session, id: string | null, input: CylinderInput): Promise<GasResult> {
  if (!canRecord(session)) return { ok: false, error: "common.denied" };
  const db = tenantDb(session.clientId);
  const same = await db.gasCylinder.findMany({ where: { institutionId: session.institutionId!, ...(id ? { id: { not: id } } : {}) }, select: { tag: true } });
  if (same.some((c) => c.tag.trim().toLowerCase() === input.tag.toLowerCase())) return { ok: false, error: "gas.tagTaken", errors: { tag: "gas.tagTaken" } };
  if (id) {
    const before = await db.gasCylinder.findFirst({ where: { id } });
    if (!before) return { ok: false, error: "entries.notFound" };
    await db.gasCylinder.update({ where: { id }, data: input });
    await audit(session, { action: "update", entity: "GasCylinder", entityId: id, oldValue: { tag: before.tag, capacityKg: before.capacityKg, emptyWeight: before.emptyWeight }, newValue: input });
    return { ok: true, id };
  }
  const c = await db.gasCylinder.create({
    data: { ...input, clientId: session.clientId, institutionId: session.institutionId!, createdById: session.userId, createdByName: session.name },
  });
  await audit(session, { action: "create", entity: "GasCylinder", entityId: c.id, newValue: input });
  return { ok: true, id: c.id };
}

type Fill = NonNullable<Awaited<ReturnType<TenantDb["gasFill"]["findFirst"]>>>;

/** A fill with its days as YYYY-MM-DD strings (for the pure rules). */
export function plainFill(f: Fill): FillLike & { id: string; cylinderId: string; supplier: string | null; notes: string | null; endWeight: number | null; amount: number | null } {
  const d = (v: Date | null) => (v ? dateToDay(v) : null);
  return {
    id: f.id,
    cylinderId: f.cylinderId,
    filledOn: dateToDay(f.filledOn),
    emptyWeight: f.emptyWeight,
    fullWeight: f.fullWeight,
    startedOn: d(f.startedOn),
    mainEndOn: d(f.mainEndOn),
    mainEndWeight: f.mainEndWeight,
    endedOn: d(f.endedOn),
    endWeight: f.endWeight,
    status: f.status,
    amount: f.amount,
    supplier: f.supplier,
    notes: f.notes,
  };
}

/** Every active cylinder with its latest fill and state, in tag order (numbers sorted as numbers). */
export async function loadCylinders(db: TenantDb, institutionId: string | null) {
  const where = institutionId ? { institutionId } : {};
  const cylinders = await db.gasCylinder.findMany({ where: { ...where, active: true } });
  const fills = cylinders.length
    ? await db.gasFill.findMany({ where: { cylinderId: { in: cylinders.map((c) => c.id) } }, orderBy: [{ filledOn: "desc" }, { createdAt: "desc" }] })
    : [];
  const latest = new Map<string, Fill>();
  for (const f of fills) if (!latest.has(f.cylinderId)) latest.set(f.cylinderId, f);
  return cylinders
    .map((c) => {
      const l = latest.get(c.id);
      return { cylinder: c, latest: l ? plainFill(l) : null, state: cylinderState(l) };
    })
    .sort((a, b) => a.cylinder.tag.localeCompare(b.cylinder.tag, "en", { numeric: true }));
}

const fieldError = (field: string, error: string): GasResult => ({ ok: false, error, errors: { [field]: error } });

async function latestFill(db: TenantDb, cylinderId: string) {
  return db.gasFill.findFirst({ where: { cylinderId }, orderBy: [{ filledOn: "desc" }, { createdAt: "desc" }] });
}

export const fillSchema = z.object({
  date: day,
  emptyWeight: optNum,
  fullWeight: optNum,
  supplier: optText(100),
  amount: optNum,
  notes: optText(500),
});

/** Refill: weighed empty before and full after. Only for an empty cylinder. */
export async function recordFill(session: Session, cylinderId: string, input: z.infer<typeof fillSchema>, today: string): Promise<GasResult> {
  if (!canRecord(session)) return { ok: false, error: "common.denied" };
  const db = tenantDb(session.clientId);
  const c = await db.gasCylinder.findFirst({ where: { id: cylinderId } });
  if (!c) return { ok: false, error: "entries.notFound" };
  const last = await latestFill(db, cylinderId);
  if (cylinderState(last) !== "EMPTY") return { ok: false, error: "gas.notEmpty" };
  if (input.date > today) return fieldError("date", "entries.futureDate");
  if (last?.endedOn && input.date < dateToDay(last.endedOn)) return fieldError("date", "gas.dateBeforePrevious");
  if (input.emptyWeight == null) return fieldError("emptyWeight", "required");
  if (input.fullWeight == null) return fieldError("fullWeight", "required");
  const bad = checkFillWeights(input.emptyWeight, input.fullWeight);
  if (Object.keys(bad).length) return { ok: false, error: "validation.invalid", errors: bad as Record<string, string> };
  const f = await db.gasFill.create({
    data: {
      clientId: session.clientId,
      institutionId: c.institutionId,
      cylinderId,
      filledOn: dayToDate(input.date),
      emptyWeight: input.emptyWeight,
      fullWeight: input.fullWeight,
      supplier: input.supplier,
      amount: input.amount,
      notes: input.notes,
      status: "FULL",
      createdById: session.userId,
      createdByName: session.name,
    },
  });
  // The cylinder remembers its latest empty weight, offered at the next refill.
  if (c.emptyWeight !== input.emptyWeight) await db.gasCylinder.update({ where: { id: c.id }, data: { emptyWeight: input.emptyWeight } });
  await audit(session, { action: "create", entity: "GasFill", entityId: f.id, newValue: { cylinder: c.tag, ...input } });
  return { ok: true, id: f.id };
}

/** Next step for the cylinder's current fill: on the stove, main stove stopped (weighed), or empty after low flame. */
export async function recordStep(
  session: Session,
  fillId: string,
  step: "start" | "mainEnd" | "finish",
  date: string,
  weight: number | null,
  today: string,
): Promise<GasResult> {
  if (!canRecord(session)) return { ok: false, error: "common.denied" };
  const db = tenantDb(session.clientId);
  const f = await db.gasFill.findFirst({ where: { id: fillId } });
  if (!f) return { ok: false, error: "entries.notFound" };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return fieldError("date", "required");
  if (date > today) return fieldError("date", "entries.futureDate");
  const p = plainFill(f);
  let data: Record<string, unknown>;
  if (step === "start") {
    if (f.status !== "FULL") return { ok: false, error: "gas.wrongStep" };
    if (date < p.filledOn) return fieldError("date", "gas.dateBeforePrevious");
    data = { status: "IN_USE", startedOn: dayToDate(date) };
  } else if (step === "mainEnd") {
    if (f.status !== "IN_USE") return { ok: false, error: "gas.wrongStep" };
    if (p.startedOn && date < p.startedOn) return fieldError("date", "gas.dateBeforePrevious");
    if (weight == null) return fieldError("weight", "required");
    const bad = checkMainEndWeight(weight, f);
    if (bad) return fieldError("weight", bad);
    const next = afterMainEnd(weight, f.emptyWeight);
    data = { status: next, mainEndOn: dayToDate(date), mainEndWeight: weight, ...(next === "EMPTY" ? { endedOn: dayToDate(date), endWeight: weight } : {}) };
  } else {
    if (f.status !== "LOW_FLAME") return { ok: false, error: "gas.wrongStep" };
    if (p.mainEndOn && date < p.mainEndOn) return fieldError("date", "gas.dateBeforePrevious");
    if (weight != null && !(weight > 0 && weight <= f.fullWeight + 1)) return fieldError("weight", "invalid");
    data = { status: "EMPTY", endedOn: dayToDate(date), endWeight: weight };
  }
  await db.gasFill.update({ where: { id: fillId }, data });
  await audit(session, { action: "update", entity: "GasFill", entityId: fillId, oldValue: { status: f.status }, newValue: { step, date, weight } });
  return { ok: true, id: fillId };
}

/** Takes back the last recorded step of a cylinder's latest fill (a wrong entry); a fresh refill is removed. */
export async function undoStep(session: Session, fillId: string): Promise<GasResult> {
  if (!canRecord(session)) return { ok: false, error: "common.denied" };
  const db = tenantDb(session.clientId);
  const f = await db.gasFill.findFirst({ where: { id: fillId } });
  if (!f) return { ok: false, error: "entries.notFound" };
  const last = await latestFill(db, f.cylinderId);
  if (last?.id !== f.id) return { ok: false, error: "gas.onlyLatest" };
  let data: Record<string, unknown>;
  if (f.status === "FULL") data = { deletedAt: new Date() };
  else if (f.status === "IN_USE") data = { status: "FULL", startedOn: null };
  else if (f.status === "LOW_FLAME") data = { status: "IN_USE", mainEndOn: null, mainEndWeight: null };
  else if (f.mainEndWeight != null && f.mainEndOn && f.endedOn && +f.mainEndOn === +f.endedOn && afterMainEnd(f.mainEndWeight, f.emptyWeight) === "EMPTY")
    data = { status: "IN_USE", mainEndOn: null, mainEndWeight: null, endedOn: null, endWeight: null };
  else data = { status: "LOW_FLAME", endedOn: null, endWeight: null };
  await db.gasFill.update({ where: { id: fillId }, data });
  await audit(session, { action: "update", entity: "GasFill", entityId: fillId, oldValue: { status: f.status }, newValue: { undo: true }, reason: "undo" });
  return { ok: true, id: fillId };
}
