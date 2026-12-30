import "server-only";
import type { TenantDb } from "@/lib/tenant";
import { getBalances } from "@/lib/entries";
import { loadItemOptions } from "@/lib/ui-data";
import { MODULES, registerCategories, type ModuleKey } from "@/lib/modules";
import type { Role } from "@/lib/roles";
import type { AppLocale } from "@/lib/format";
import { mealParts } from "@/lib/meals";

/** Items, usable stock per item and (for meals) past menus offered as suggestions. */
export async function loadFormData(db: TenantDb, module: ModuleKey, institutionId: string | null, locale: AppLocale, role: Role, excludeEntryId?: string) {
  const cfg = MODULES[module];
  // Only the item kinds this user may record (the Stock room never sees food in Stock in).
  const items = await loadItemOptions(db, registerCategories(module, role), locale);
  const available: Record<string, number> = {};
  if (institutionId && cfg.lineMode !== "none") {
    const bal = await getBalances(db, institutionId, { excludeEntryId });
    for (const [id, b] of bal) available[id] = b.approved + b.pendingIn - b.pendingOut;
  }
  let suggestions: string[] = [];
  if (module === "meals") {
    const recent = await db.entry.findMany({ where: { module: "meals" }, orderBy: { date: "desc" }, take: 60, select: { fields: true } });
    const set = new Set<string>();
    // Past menus (new entries' menu text and the four menus of older ones), offered as suggestions.
    for (const r of recent) for (const p of mealParts(r.fields)) if (p.menu) set.add(p.menu);
    suggestions = [...set].slice(0, 50);
  }
  return { items, available, suggestions };
}
