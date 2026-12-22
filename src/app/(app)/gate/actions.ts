"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { createVisit, visitSchema } from "@/lib/visits";
import { todayIST } from "@/lib/entry-form";
import { echo, fieldErrors, formToObject, type ActionState } from "@/lib/validation";

export async function createVisitAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const session = await requireUser();
  const parsed = visitSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { ok: false, errors: fieldErrors(parsed.error), message: "validation.invalid", values: echo(fd) };
  const r = await createVisit(session, parsed.data, todayIST());
  if (!r.ok) return { ok: false, message: r.error, values: echo(fd) };
  revalidatePath("/", "layout");
  redirect(`/gate/${r.id}?done=saved`);
}
