"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { todayIST } from "@/lib/entry-form";
import { createPurchase, deletePurchase } from "@/lib/purchases";
import type { ActionState } from "@/lib/validation";

const text = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const num = (v: string) => (v === "" ? NaN : Number(v.replace(/,/g, "")));

export async function createPurchaseAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const session = await requireUser();
  const materials = fd.getAll("material").map(String);
  const qtys = fd.getAll("qty").map(String);
  const units = fd.getAll("unit").map(String);
  const rates = fd.getAll("rate").map(String);
  // Rows left completely empty are not lines.
  const lines = materials
    .map((m, i) => ({ material: m.trim(), qty: (qtys[i] ?? "").trim(), unit: (units[i] ?? "").trim(), rate: (rates[i] ?? "").trim() }))
    .filter((l) => l.material || l.qty || l.rate)
    .map((l) => ({ material: l.material, qty: num(l.qty), unit: l.unit, rate: num(l.rate) }));
  const values: Record<string, string> = {};
  for (const k of ["date", "department", "departmentOther", "supplier", "billNo", "remarks"]) values[k] = text(fd, k);
  const r = await createPurchase(session, {
    date: text(fd, "date"),
    department: text(fd, "department"),
    departmentOther: text(fd, "departmentOther") || null,
    supplier: text(fd, "supplier"),
    billNo: text(fd, "billNo") || null,
    remarks: text(fd, "remarks") || null,
    lines,
    today: todayIST(),
  });
  if (!r.ok) return { ok: false, message: r.error, errors: r.errors, values };
  revalidatePath("/", "layout");
  redirect(`/purchases/${r.id}?done=saved`);
}

export async function deletePurchaseAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const session = await requireUser();
  const id = text(fd, "id");
  const r = await deletePurchase(session, id, text(fd, "reason"));
  if (!r.ok) return { ok: false, message: r.error, errors: r.errors };
  revalidatePath("/", "layout");
  redirect(`/purchases/${id}?done=deleted`);
}
