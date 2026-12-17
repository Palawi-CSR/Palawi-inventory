"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { createSahbhojan, followUpOutcome, sahbhojanSchema, setSahbhojanStatus, updateSahbhojan } from "@/lib/sahbhojan";
import { todayIST } from "@/lib/entry-form";
import { echo, fieldErrors, formToObject, type ActionState } from "@/lib/validation";
import { doneRedirect } from "@/lib/done-redirect";

const idOf = (fd: FormData) => String(fd.get("id") ?? "");
const textOf = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim().slice(0, 500);

export async function saveSahbhojanAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const session = await requireUser();
  const parsed = sahbhojanSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { ok: false, errors: fieldErrors(parsed.error), message: "validation.invalid", values: echo(fd) };
  const id = idOf(fd);
  const r = id ? await updateSahbhojan(session, id, parsed.data) : await createSahbhojan(session, parsed.data);
  if (!r.ok) return { ok: false, message: r.error, values: echo(fd) };
  revalidatePath("/", "layout");
  redirect(`/sahbhojan/${r.id}?done=${id ? "updated" : "saved"}`);
}

export async function servedAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const session = await requireUser();
  const r = await setSahbhojanStatus(session, idOf(fd), "SERVED");
  if (!r.ok) return { ok: false, message: r.error };
  revalidatePath("/", "layout");
  doneRedirect(fd, "served");
  return { ok: true, message: "sahbhojan.served" };
}

export async function cancelAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const session = await requireUser();
  const reason = textOf(fd, "reason");
  if (!reason) return { ok: false, message: "entries.reasonRequired", errors: { reason: "required" } };
  const r = await setSahbhojanStatus(session, idOf(fd), "CANCELLED", reason);
  if (!r.ok) return { ok: false, message: r.error };
  revalidatePath("/", "layout");
  doneRedirect(fd, "cancelled");
  return { ok: true, message: "sahbhojan.cancelled" };
}

export async function callLaterAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const session = await requireUser();
  const r = await followUpOutcome(session, idOf(fd), "LATER", todayIST(), textOf(fd, "note"));
  if (!r.ok) return { ok: false, message: r.error };
  revalidatePath("/", "layout");
  doneRedirect(fd, "snoozed");
  return { ok: true, message: "sahbhojan.snoozed" };
}

export async function declinedAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const session = await requireUser();
  const r = await followUpOutcome(session, idOf(fd), "DECLINED", todayIST(), textOf(fd, "note"));
  if (!r.ok) return { ok: false, message: r.error };
  revalidatePath("/", "layout");
  doneRedirect(fd, "closed");
  return { ok: true, message: "sahbhojan.closed" };
}
