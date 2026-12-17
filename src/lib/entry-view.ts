import "server-only";
import { getLocale, getTranslations } from "next-intl/server";
import { MODULES, type ModuleKey } from "./modules";
import { formatINR, formatNumber, localText, type AppLocale, type NumeralStyle } from "./format";
import { unitLabel } from "./units";

type Names = Map<string, { name: string; unit: string; category: string; group: string | null }>;
type EntryLike = { module: string; fields: unknown; lines: { itemId: string | null; inQty: number | null; outQty: number | null; kind: string | null; source: string | null }[] };

/** One-line summary of an entry for lists and approval queues, in the reader's language. */
export async function summarise(e: EntryLike, names: Names, numerals: NumeralStyle): Promise<string> {
  const t = await getTranslations();
  const locale = (await getLocale()) as AppLocale;
  const cfg = MODULES[e.module as ModuleKey];
  const f = (e.fields ?? {}) as Record<string, string | number | null>;
  if (e.module === "meals") {
    return ["breakfast", "lunch", "snack", "dinner"]
      .filter((k) => f[k])
      .map((k) => `${t(`entries.fields.${k}`)}: ${localText(String(f[k]), locale)}`)
      .join(" · ");
  }
  if (e.module === "milk") {
    const amount = f.milkAmount != null ? ` — ${formatINR(Number(f.milkAmount), { numerals })}` : "";
    return `${t("milk.ordered")}: ${formatNumber(Number(f.milkQty ?? 0), { numerals })} ${t("units.l")}${amount}${f.dairyName ? ` (${localText(String(f.dairyName), locale)})` : ""}`;
  }
  if (e.module === "expenses") return `${localText(String(f.description ?? ""), locale)} — ${formatINR(Number(f.total ?? 0), { numerals })}`;
  const qty = (n: number | null) => formatNumber(n ?? 0, { numerals });
  const parts = e.lines.map((l) => {
    const it = l.itemId ? names.get(l.itemId) : undefined;
    const unit = it ? unitLabel(t, it.unit) : "";
    const name = it?.name ?? "?";
    if (cfg.lineMode === "kind") return `${t(`kinds.${l.kind}`)}: ${name} ${qty(l.inQty ?? l.outQty)} ${unit}`;
    return `${name} ${qty(cfg.lineMode === "out" ? l.outQty : l.outQty ?? l.inQty)} ${unit}`;
  });
  return parts.slice(0, 4).join(", ") + (parts.length > 4 ? ` +${parts.length - 4}` : "");
}
