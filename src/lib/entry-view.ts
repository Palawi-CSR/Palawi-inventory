import "server-only";
import { getLocale, getTranslations } from "next-intl/server";
import { MODULES, type ModuleKey } from "./modules";
import { formatINR, formatNumber, localText, type AppLocale, type NumeralStyle } from "./format";
import { unitLabel } from "./units";
import { mealParts } from "./meals";

type Names = Map<string, { name: string; unit: string; category: string; group: string | null }>;
type EntryLike = { module: string; fields: unknown; lines: { itemId: string | null; inQty: number | null; outQty: number | null; kind: string | null; source: string | null }[] };

/** One-line summary of an entry for lists and approval queues, in the reader's language. */
export async function summarise(e: EntryLike, names: Names, numerals: NumeralStyle): Promise<string> {
  const t = await getTranslations();
  const locale = (await getLocale()) as AppLocale;
  const cfg = MODULES[e.module as ModuleKey];
  const f = (e.fields ?? {}) as Record<string, string | number | null>;
  const qty = (n: number | null) => formatNumber(n ?? 0, { numerals });
  if (e.module === "meals") {
    // Which meal and what was cooked, then the items used (entries from before had only the menus).
    const meals = mealParts(f)
      .map((p) => `${p.meal ? t(`entries.fields.${p.meal}`) : "—"}: ${localText(p.menu, locale)}`)
      .join(" · ");
    const used = e.lines.map((l) => {
      const it = l.itemId ? names.get(l.itemId) : undefined;
      return `${it?.name ?? "?"} ${qty(l.outQty)} ${it ? unitLabel(t, it.unit) : ""}`.trim();
    });
    return [meals, used.slice(0, 4).join(", ") + (used.length > 4 ? ` +${used.length - 4}` : "")].filter(Boolean).join(" — ");
  }
  if (e.module === "milk") {
    return `${t("milk.ordered")}: ${formatNumber(Number(f.milkQty ?? 0), { numerals })} ${t("units.l")}`;
  }
  if (e.module === "expenses") return `${localText(String(f.description ?? ""), locale)} — ${formatINR(Number(f.total ?? 0), { numerals })}`;
  const parts = e.lines.map((l) => {
    const it = l.itemId ? names.get(l.itemId) : undefined;
    const unit = it ? unitLabel(t, it.unit) : "";
    const name = it?.name ?? "?";
    if (cfg.lineMode === "kind") return `${t(`kinds.${l.kind}`)}: ${name} ${qty(l.inQty ?? l.outQty)} ${unit}`;
    return `${name} ${qty(cfg.lineMode === "out" ? l.outQty : l.outQty ?? l.inQty)} ${unit}`;
  });
  return parts.slice(0, 4).join(", ") + (parts.length > 4 ? ` +${parts.length - 4}` : "");
}
