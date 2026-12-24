"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { todayIST } from "@/lib/entry-form";
import { allocate, receive, reject, resendRequest, withdraw } from "@/lib/transfers";
import type { ActionState } from "@/lib/validation";
import { isRecordDepartment } from "@/lib/transfer-rules";

const text = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const num = (fd: FormData, k: string) => (text(fd, k) === "" ? NaN : Number(text(fd, k)));
const optText = (fd: FormData, k: string, max = 500) => text(fd, k).slice(0, max) || null;

function refresh() {
  revalidatePath("/", "layout");
}

export async function allocateAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const session = await requireUser();
  const gateEntryId = text(fd, "gateEntryId");
  const source = text(fd, "source") === "purchase" ? "purchase" : "gate";
  const r = await allocate(session, { source, gateEntryId, lineIndex: Number(text(fd, "lineIndex")), department: text(fd, "department"), departmentOther: optText(fd, "departmentOther", 80), qty: num(fd, "qty"), note: optText(fd, "note") });
  if (!r.ok) return { ok: false, message: r.error };
  refresh();
  const done = isRecordDepartment(text(fd, "department")) ? "handed" : "sent";
  redirect(source === "purchase" ? `/purchases/${gateEntryId}?done=${done}` : `/incoming/${gateEntryId}?done=${done}`);
}

export async function receiveAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const session = await requireUser();
  const id = text(fd, "id");
  const r = await receive(session, id, { receivedQty: num(fd, "receivedQty"), note: optText(fd, "note"), itemId: text(fd, "itemId") || null, newItemCategory: text(fd, "newItemCategory") || null, stockQty: text(fd, "stockQty") ? num(fd, "stockQty") : null,

    today: todayIST(),
  });
  if (!r.ok) return { ok: false, message: r.error };
  refresh();
  redirect(`/transfers/${id}?done=received`);
}

export async function rejectAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const session = await requireUser();
  const id = text(fd, "id");
  const r = await reject(session, id, optText(fd, "reason") ?? "");
  if (!r.ok) return { ok: false, message: r.error, errors: r.error === "transfers.reasonRequired" ? { reason: "required" } : undefined };
  refresh();
  redirect(`/transfers/${id}?done=rejected`);
}

/** Sends a request to the department application again after posting it failed. */
export async function resendAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const session = await requireUser();
  const id = text(fd, "id");
  const r = await resendRequest(session, id);
  if (!r.ok) return { ok: false, message: r.error };
  refresh();
  redirect(`/transfers/${id}?done=posted`);
}

/** Takes back a request the department has not decided on yet. */
export async function withdrawAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const session = await requireUser();
  const id = text(fd, "id");
  const r = await withdraw(session, id, optText(fd, "reason") ?? "");
  if (!r.ok) return { ok: false, message: r.error, errors: r.error === "transfers.reasonRequired" ? { reason: "required" } : undefined };
  refresh();
  redirect(`/transfers/${id}?done=withdrawn`);
}