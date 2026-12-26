// Meal Register entries, old and new. Pure (tested).
import { MEALS } from "./modules.ts";

export type MealPart = { meal: string | null; menu: string };

/**
 * The meals an entry records. New entries are one meal each (`meal` + `menu`); entries saved before that
 * were one per day with a menu per meal (`breakfast`, `lunch`, `snack`, `dinner`) and no items.
 */
export function mealParts(fields: unknown): MealPart[] {
  const f = (fields ?? {}) as Record<string, unknown>;
  const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  if (text(f.meal) || text(f.menu)) return [{ meal: text(f.meal) || null, menu: text(f.menu) }];
  return MEALS.filter((m) => text(f[m])).map((m) => ({ meal: m, menu: text(f[m]) }));
}

/** Which of the four meals are recorded among a day's entries. */
export function mealsRecorded(entries: { fields: unknown }[]): Set<string> {
  const done = new Set<string>();
  for (const e of entries) for (const p of mealParts(e.fields)) if (p.meal) done.add(p.meal);
  return done;
}

/** Old one-per-day entry opened for editing: its menus become the menu text of the new form. */
export function oldMenuText(fields: unknown): string {
  const f = (fields ?? {}) as Record<string, unknown>;
  if (typeof f.meal === "string" && f.meal) return typeof f.menu === "string" ? f.menu : "";
  return mealParts(fields)
    .map((p) => p.menu)
    .join(" · ");
}
