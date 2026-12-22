import "server-only";
import { z } from "zod";
import { audit } from "./audit";
import { tenantDb, type TenantDb } from "./tenant";
import { normalizeMobile } from "./format";
import { dateToDay, dayToDate, type EngineResult } from "./entries";
import { FOLLOW_UPS, SAHBHOJAN_MEALS, SAHBHOJAN_REASONS, SNOOZE_DAYS, addDays, followUpDateFor, reminders } from "./sahbhojan-rules";
import type { Session } from "./session-token";
import { recordsBhandar } from "./roles";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "required");
const optText = (max: number) => z.string().trim().max(max, `tooLong:${max}`).optional().transform((v) => v || null);

export const sahbhojanSchema = z
  .object({
    donorName: z.string({ error: "required" }).trim().min(1, "required").max(150, "tooLong:150"),
    mobile: z
      .string({ error: "required" })
      .trim()
      .min(1, "required")
      .transform((v) => normalizeMobile(v) ?? "BAD")
      .refine((v) => v !== "BAD", "phone"),
    reason: z.enum(SAHBHOJAN_REASONS, { error: "required" }),
    reasonNote: optText(300),
    date: day,
    meal: z.enum(SAHBHOJAN_MEALS, { error: "required" }),
    mealNote: optText(100),
    followUp: z.enum(FOLLOW_UPS, { error: "required" }),
    followUpCustom: z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/, "invalid").optional().transform((v) => v || null),
    notes: optText(1000),
    previousId: z.string().optional().transform((v) => v || null),
  })
  .superRefine((v, ctx) => {
    if (v.meal === "OTHER" && !v.mealNote) ctx.addIssue({ code: "custom", path: ["mealNote"], message: "required" });
    if (v.followUp === "CUSTOM" && !v.followUpCustom) ctx.addIssue({ code: "custom", path: ["followUpCustom"], message: "required" });
  });
export type SahbhojanInput = z.infer<typeof sahbhojanSchema>;

// Bookings, meal status and follow-up calls are recorded by the store user; the admin views them.
const canRecord = (session: Session) => recordsBhandar(session.role) && !!session.institutionId;

function followUpFields(input: SahbhojanInput) {
  const next = followUpDateFor(input.date, input.followUp, input.followUpCustom);
  return { followUpDate: next ? dayToDate(next) : null, followUpStatus: next ? "DUE" : null };
}

export async function createSahbhojan(session: Session, input: SahbhojanInput): Promise<EngineResult> {
  if (!canRecord(session)) return { ok: false, error: "common.denied" };
  const db = tenantDb(session.clientId);
  const previous = input.previousId ? await db.sahbhojan.findFirst({ where: { id: input.previousId } }) : null;
  const created = await db.$transaction(async (tx) => {
    const s = await tx.sahbhojan.create({
      data: {
        clientId: session.clientId,
        institutionId: session.institutionId!,
        donorName: input.donorName,
        mobile: input.mobile,
        reason: input.reason,
        reasonNote: input.reasonNote,
        date: dayToDate(input.date),
        meal: input.meal,
        mealNote: input.meal === "OTHER" ? input.mealNote : null,
        status: "SCHEDULED",
        notes: input.notes,
        ...followUpFields(input),
        previousId: previous?.id ?? null,
        createdById: session.userId,
        createdByName: session.name,
      },
    });
    // Booked again from a follow-up call: that call is done.
    if (previous) await tx.sahbhojan.update({ where: { id: previous.id }, data: { followUpStatus: "BOOKED", followedUpAt: new Date(), nextId: s.id } });
    await audit(session, { action: "create", entity: "Sahbhojan", entityId: s.id, newValue: { ...input, mobile: undefined } }, tx);
    return s;
  });
  return { ok: true, id: created.id };
}

export async function updateSahbhojan(session: Session, id: string, input: SahbhojanInput): Promise<EngineResult> {
  if (!canRecord(session)) return { ok: false, error: "common.denied" };
  const db = tenantDb(session.clientId);
  const before = await db.sahbhojan.findFirst({ where: { id } });
  if (!before) return { ok: false, error: "entries.notFound" };
  await db.$transaction(async (tx) => {
    await tx.sahbhojan.update({
      where: { id },
      data: {
        donorName: input.donorName,
        mobile: input.mobile,
        reason: input.reason,
        reasonNote: input.reasonNote,
        date: dayToDate(input.date),
        meal: input.meal,
        mealNote: input.meal === "OTHER" ? input.mealNote : null,
        notes: input.notes,
        // A call already made keeps its outcome; otherwise the follow-up follows the new choice.
        ...(before.followUpStatus === "BOOKED" || before.followUpStatus === "DECLINED" ? {} : followUpFields(input)),
      },
    });
    await audit(session, { action: "update", entity: "Sahbhojan", entityId: id, oldValue: { date: dateToDay(before.date), reason: before.reason, meal: before.meal }, newValue: { date: input.date, reason: input.reason, meal: input.meal } }, tx);
  });
  return { ok: true, id };
}

/** Marks the meal served or cancelled. */
export async function setSahbhojanStatus(session: Session, id: string, status: "SERVED" | "CANCELLED", note?: string): Promise<EngineResult> {
  if (!canRecord(session)) return { ok: false, error: "common.denied" };
  const db = tenantDb(session.clientId);
  const s = await db.sahbhojan.findFirst({ where: { id } });
  if (!s) return { ok: false, error: "entries.notFound" };
  if (s.status !== "SCHEDULED") return { ok: false, error: "entries.notPending" };
  await db.$transaction(async (tx) => {
    await tx.sahbhojan.update({ where: { id }, data: { status, ...(note ? { notes: [s.notes, note].filter(Boolean).join("\n") } : {}) } });
    await audit(session, { action: "update", entity: "Sahbhojan", entityId: id, oldValue: { status: s.status }, newValue: { status }, reason: note || undefined }, tx);
  });
  return { ok: true, id };
}

/** Outcome of a follow-up call that did not lead to a new booking: call again later, or not this time. */
export async function followUpOutcome(session: Session, id: string, outcome: "LATER" | "DECLINED", today: string, note?: string): Promise<EngineResult> {
  if (!canRecord(session)) return { ok: false, error: "common.denied" };
  const db = tenantDb(session.clientId);
  const s = await db.sahbhojan.findFirst({ where: { id } });
  if (!s || s.followUpStatus !== "DUE") return { ok: false, error: "entries.notFound" };
  await db.$transaction(async (tx) => {
    await tx.sahbhojan.update({
      where: { id },
      data:
        outcome === "LATER"
          ? { followUpDate: dayToDate(addDays(today, SNOOZE_DAYS)), followUpNote: note || s.followUpNote }
          : { followUpStatus: "DECLINED", followedUpAt: new Date(), followUpNote: note || null },
    });
    await audit(session, { action: "update", entity: "Sahbhojan", entityId: id, newValue: { followUp: outcome }, reason: note || undefined }, tx);
  });
  return { ok: true, id };
}

/** Bookings that can produce a reminder: anything scheduled, and anything with an open follow-up call. */
export async function sahbhojanReminders(db: TenantDb, institutionId: string | null | undefined, today: string) {
  const rows = await db.sahbhojan.findMany({
    where: { ...(institutionId ? { institutionId } : {}), OR: [{ status: "SCHEDULED" }, { followUpStatus: "DUE" }] },
    orderBy: { date: "asc" },
  });
  const plain = rows.map((r) => ({ ...r, date: dateToDay(r.date), followUpDate: r.followUpDate ? dateToDay(r.followUpDate) : null }));
  return reminders(plain, today);
}
export type SahbhojanReminders = Awaited<ReturnType<typeof sahbhojanReminders>>;
