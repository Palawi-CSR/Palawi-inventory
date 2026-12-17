"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { cylinderSchema, fillSchema, recordFill, recordStep, saveCylinder, undoStep, type GasResult } from "@/lib/gas";
import { todayIST } from "@/lib/entry-form";
import { doneRedirect } from "@/lib/done-redirect";
import { echo, fieldErrors, formToObject, type ActionState } from "@/lib/validation";

const text = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const fail = (r: Extract<GasResult, { ok: false }>, fd: FormData): ActionState => ({ ok: false, message: r.error, errors: "errors" in r ? r.errors : undefined, values: echo(fd) });

/** Add (id null) or edit a cylinder. Bound: saveCylinderAction.bind(null, id). */
export async function saveCylinderAction(id: string | null, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const session = await requireUser();
  const parsed = cylinderSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { ok: false, errors: fieldErrors(parsed.error), message: "validation.invalid", values: echo(fd) };
  const r = await saveCylinder(session, id, parsed.data);
  if (!r.ok) return fail(r, fd);
  revalidatePath("/cylinders");
  redirect(`/cylinders/${r.id}?done=${id ? "updated" : "added"}`);
}

export async function fillAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const session = await requireUser();
  const parsed = fillSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { ok: false, errors: fieldErrors(parsed.error), message: "validation.invalid", values: echo(fd) };
  const r = await recordFill(session, text(fd, "cylinderId"), parsed.data, todayIST());
  if (!r.ok) return fail(r, fd);
  revalidatePath("/", "layout");
  doneRedirect(fd, "filled");
  return { ok: true, message: "gas.done.filled" };
}

export async function stepAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const session = await requireUser();
  const step = text(fd, "step");
  if (step !== "start" && step !== "mainEnd" && step !== "finish") return { ok: false, message: "invalid" };
  const w = text(fd, "weight");
  const weight = w ? Number(w.replace(/,/g, "")) : null;
  if (weight !== null && !Number.isFinite(weight)) return { ok: false, message: "validation.invalid", errors: { weight: "invalid" }, values: echo(fd) };
  const r = await recordStep(session, text(fd, "id"), step, text(fd, "date"), weight, todayIST());
  if (!r.ok) return fail(r, fd);
  revalidatePath("/", "layout");
  doneRedirect(fd, step);
  return { ok: true, message: `gas.done.${step}` };
}

export async function undoAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const session = await requireUser();
  const r = await undoStep(session, text(fd, "id"));
  if (!r.ok) return fail(r, fd);
  revalidatePath("/", "layout");
  doneRedirect(fd, "undone");
  return { ok: true, message: "gas.done.undone" };
}
