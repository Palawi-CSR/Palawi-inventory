"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireAdmin, requireUser } from "@/lib/auth";
import { tenantDb } from "@/lib/tenant";
import { parseEntry, todayIST } from "@/lib/entry-form";
import {
  createEntry,
  deleteEntry,
  setAdminFields,
  updateEntry,
  type EngineResult,
} from "@/lib/entries";
import { isModuleKey, type ModuleKey } from "@/lib/modules";
import { formToObject, type ActionState } from "@/lib/validation";
import { getFormatPrefs } from "@/lib/i18n-helpers";
import { itemNames } from "@/lib/ui-data";
import { formatNumber } from "@/lib/format";
import type { Session } from "@/lib/session-token";
import { unitLabel } from "@/lib/units";

/** Turns an engine failure into action state, spelling out stock shortages per item. */
async function failure(session: Session, r: Extract<EngineResult, { ok: false }>): Promise<ActionState> {
  if (!r.shortages?.length) return { ok: false, message: r.error };
  const t = await getTranslations();
  const { locale, numerals } = await getFormatPrefs();
  const names = await itemNames(tenantDb(session.clientId), locale);
  return {
    ok: false,
    message: r.error,
    details: r.shortages.map((s) => {
      const item = names.get(s.itemId);
      const unit = item ? unitLabel(t, item.unit) : "";
      const values = { item: item?.name ?? s.itemId, need: `${formatNumber(s.need, { numerals })} ${unit}`, available: `${formatNumber(s.available, { numerals })} ${unit}` };
      return r.error === "entries.deleteShort" ? t("entries.shortageDelete", values) : t("entries.shortage", values);
    }),
  };
}

function revalidateRegisters(module?: string) {
  revalidatePath("/", "layout");
  if (module) revalidatePath(`/registers/${module}`);
}

/** Create (entryId null) or edit an entry. Bound per register: saveEntry.bind(null, module, entryId). */
export async function saveEntry(module: ModuleKey, entryId: string | null, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireUser();
  if (!isModuleKey(module)) return { ok: false, message: "invalid" };
  const parsed = parseEntry(module, formToObject(formData), session.role, todayIST());
  if (!parsed.ok) return { ok: false, errors: parsed.errors, message: parsed.errors.lines ?? "validation.invalid" };
  const r = entryId ? await updateEntry(session, entryId, parsed.data) : await createEntry(session, module, parsed.data);
  if (!r.ok) return failure(session, r);
  revalidateRegisters(module);
  redirect(`/registers/${module}/${r.id}?done=saved`);
}

const idOf = (fd: FormData) => String(fd.get("id") ?? "");
const textOf = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();

export async function deleteEntryAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const session = await requireUser();
  const mod = textOf(fd, "module");
  const r = await deleteEntry(session, idOf(fd));
  if (!r.ok) return failure(session, r);
  revalidateRegisters(mod);
  redirect(`/registers/${mod}?done=deleted`);
}

export async function adminFieldsAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const session = await requireAdmin();
  const values: Record<string, string | null> = {};
  for (const [k, v] of fd.entries()) if (k.startsWith("fields.") && typeof v === "string") values[k.slice(7)] = v;
  const r = await setAdminFields(session, idOf(fd), values);
  if (!r.ok) return { ok: false, message: r.error };
  revalidateRegisters(textOf(fd, "module"));
  return { ok: true, message: "entries.adminFieldsSaved" };
}
