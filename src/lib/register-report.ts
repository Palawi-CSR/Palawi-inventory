import "server-only";
import { getTranslations } from "next-intl/server";
import { tenantDb } from "./tenant";
import { MODULES, type ModuleKey } from "./modules";
import { getBalances } from "./entries";
import { itemNames, monthRange } from "./ui-data";
import { formatDate, formatINR, formatNumber, localText, type AppLocale, type NumeralStyle } from "./format";
import { round } from "./stock";
import type { Session } from "./session-token";
import { registerScope } from "./register-scope";
import { unitLabel } from "./units";
import { mealParts } from "./meals";
import { gateSupplierNames } from "./gate-supplier";

export type Report = { title: string; columns: string[]; rows: string[][] };

/** Rows of a monthly register, mirroring the paper book. Used by the print view and the Excel export. */
export async function registerReport(session: Session, module: ModuleKey, month: string, locale: AppLocale, numerals: NumeralStyle): Promise<Report> {
  const t = await getTranslations({ locale });
  const db = tenantDb(session.clientId);
  const cfg = MODULES[module];
  const { start, end } = monthRange(month);
  // No approval step: everything recorded is in the register (entries rejected under the old process are left out).
  const where = { module, date: { gte: start, lt: end }, status: { not: "REJECTED" as const }, ...(session.institutionId ? { institutionId: session.institutionId } : {}), ...(await registerScope(db, module, session.role)) };
  const entries = await db.entry.findMany({ where, orderBy: [{ date: "asc" }, { createdAt: "asc" }] });
  const names = await itemNames(db, locale);
  const n = (v: number | null | undefined) => (v == null ? "" : formatNumber(v, { numerals }));
  const d = (v: Date) => formatDate(v, { numerals });
  const item = (id: string | null) => {
    const it = id ? names.get(id) : undefined;
    return it ? `${it.name} (${unitLabel(t, it.unit)})` : "";
  };
  const title = t(`modules.${module}`);

  if (module === "milk") {
    // Date-wise milk ordered, with the month total as the last row.
    let qty = 0;
    const rows = entries.map((e) => {
      const f = (e.fields ?? {}) as Record<string, string | number | null>;
      qty += Number(f.milkQty ?? 0);
      return [d(e.date), n(f.milkQty as number | null), e.createdByName];
    });
    if (rows.length) rows.push([t("milk.monthTotal"), n(round(qty)), ""]);
    return {
      title,
      columns: [t("entries.date"), t("entries.fields.milkQty"), t("entries.createdBy")],
      rows,
    };
  }
  if (module === "expenses") {
    return {
      title,
      columns: [t("entries.date"), ...cfg.header.map((f) => t(`entries.fields.${f.name}`)), t("entries.createdBy")],
      rows: entries.map((e) => {
        const f = (e.fields ?? {}) as Record<string, string | number | null>;
        return [
          d(e.date),
          ...cfg.header.map((h) =>
            f[h.name] == null ? "" : h.type === "select" ? t(`expenseCategories.${f[h.name]}`) : h.name === "total" || h.name === "perHeadRate" ? formatINR(Number(f[h.name]), { numerals }) : localText(String(f[h.name]), locale),
          ),
          e.createdByName,
        ];
      }),
    };
  }

  // Item registers: one row per line. Running balance for registers that take from stock.
  // Stock arrives through other registers (mainly Stock in), so their movements in the month are
  // applied in date order too: the morning's purchase shows up in the opening of that day's consumption.
  const running = new Map<string, number>();
  const holdsStock = cfg.lineMode === "out";
  const others: { itemId: string; qty: number; direction: string; date: Date; createdAt: Date }[] = [];
  if (holdsStock && session.institutionId) {
    const [before, moves] = await Promise.all([
      getBalances(db, session.institutionId, { before: start }),
      db.stockMovement.findMany({
        where: { institutionId: session.institutionId, status: "APPROVED", module: { not: module }, date: { gte: start, lt: end } },
        select: { itemId: true, qty: true, direction: true, date: true, createdAt: true },
        orderBy: [{ date: "asc" }, { createdAt: "asc" }],
      }),
    ]);
    for (const [id, b] of before) running.set(id, b.approved);
    others.push(...moves);
  }
  let next = 0;
  const applyOthersBefore = (date: Date, createdAt: Date) => {
    while (next < others.length && (others[next].date < date || (+others[next].date === +date && others[next].createdAt < createdAt))) {
      const m = others[next++];
      running.set(m.itemId, round((running.get(m.itemId) ?? 0) + (m.direction === "IN" ? m.qty : -m.qty)));
    }
  };
  const header = [cfg.childCount ? t("entries.childCount") : null, ...cfg.header.filter((h) => !h.adminOnly).map((h) => t(`entries.fields.${h.name}`))].filter(Boolean) as string[];
  const columns = [
    t("entries.date"),
    ...header,
    t("entries.item"),
    ...(cfg.lineMode === "kind" ? [t("entries.kind")] : []),
    ...(holdsStock ? [t("entries.opening")] : []),
    t(cfg.qtyLabel ?? "entries.qty"),
    ...(holdsStock ? [t("entries.balance")] : []),
    ...(cfg.lineExtras.includes("source") ? [t("entries.source")] : []),
    ...(module === "cleaning" ? [t("entries.medicalVerification")] : []),
    t("entries.createdBy"),
  ];
  const rows: string[][] = [];
  const headerValue = (h: (typeof cfg.header)[number], v: unknown) =>
    v == null || v === "" ? "" : h.type === "select" ? t(`${h.optionPrefix ?? "expenseCategories"}.${v}`) : localText(String(v), locale);
  // Old stock-ins from the gate: the donor's name instead of the saved gate number.
  const gateNames = module === "purchase" ? await gateSupplierNames(db, entries) : new Map<string, string>();
  for (const e of entries) {
    const f: Record<string, unknown> = { ...((e.fields ?? {}) as Record<string, unknown>), ...(gateNames.has(e.id) ? { supplier: gateNames.get(e.id) } : {}) };
    const headVals = [cfg.childCount ? n(e.childCount) : null, ...cfg.header.filter((h) => !h.adminOnly).map((h) => headerValue(h, f[h.name]))].filter((v) => v !== null) as string[];
    applyOthersBefore(e.date, e.createdAt);
    // Meal Register entries from before items were recorded: one day with up to four menus and no items.
    if (module === "meals" && e.lines.length === 0) {
      const blanks = Array<string>(columns.length - 2 - headVals.length).fill("");
      for (const p of mealParts(f)) rows.push([d(e.date), n(e.childCount), p.meal ? t(`entries.fields.${p.meal}`) : "", localText(p.menu, locale), ...blanks, e.createdByName]);
      continue;
    }
    for (const l of e.lines) {
      const open = l.itemId ? running.get(l.itemId) ?? 0 : 0;
      const bal = round(open - (l.outQty ?? 0));
      if (holdsStock && e.status === "APPROVED" && l.itemId) running.set(l.itemId, bal);
      rows.push([
        d(e.date),
        ...headVals,
        item(l.itemId),
        ...(cfg.lineMode === "kind" ? [t(`kinds.${l.kind}`)] : []),
        ...(holdsStock ? [n(open)] : []),
        n(cfg.lineMode === "out" ? l.outQty : l.inQty ?? l.outQty),
        ...(holdsStock ? [e.status === "APPROVED" ? n(bal) : ""] : []),
        ...(cfg.lineExtras.includes("source") ? [t(`sources.${l.source ?? "purchased"}`) + (l.donorName ? ` — ${l.donorName}` : "")] : []),
        ...(module === "cleaning" ? [f.medicalOfficerName ? t("entries.medicalVerified", { name: String(f.medicalOfficerName), date: f.medicalOfficerDate ? formatDate(`${f.medicalOfficerDate}T00:00:00Z`, { numerals }) : "" }) : ""] : []),
        e.createdByName,
      ]);
    }
  }
  return { title, columns, rows };
}
