import "server-only";
import { tenantDb } from "./tenant";
import { localName, type AppLocale } from "./format";
import { dayToDate, dateToDay } from "./entries";
import { gateEnabled, gateEntriesForMonth } from "./gate-source";
import { periodMonths, type ReportPeriod } from "./transfer-rules";

// Purchase and donation reports over a month, six months or a year. Read only: built from the purchases, the
// Gate Register (donations), the transfers, and the Stock in register (purchases and donations entered there).

export type ReportRange = { months: string[]; start: Date; end: Date };
export function reportRange(first: string, period: ReportPeriod): ReportRange {
  const months = periodMonths(first, period);
  const last = months[months.length - 1];
  const [y, m] = last.split("-").map(Number);
  const end = new Date(Date.UTC(y, m, 1));
  return { months, start: dayToDate(`${months[0]}-01`), end };
}

export type SentTo = { department: string; departmentOther: string | null; qty: number; status: string };

export type PurchaseRow = {
  day: string;
  boughtBy: string;
  material: string;
  qty: number;
  unit: string;
  rate: number | null;
  amount: number;
  /** Where it was sent (not refused), with the quantity. */
  sentTo: SentTo[];
  /** purchase = the Purchases page; stockIn = a purchase line of the Stock in register (Akshay Bhandar). */
  source: "purchase" | "stockIn";
  link: string;
};

/** Every purchase line in the range with where it was sent, oldest first. */
export async function purchaseRows(clientId: string, range: ReportRange, locale: AppLocale): Promise<PurchaseRow[]> {
  const db = tenantDb(clientId);
  const dateWhere = { gte: range.start, lt: range.end };
  const [purchases, entries] = await Promise.all([
    db.purchase.findMany({ where: { date: dateWhere }, orderBy: [{ date: "asc" }, { createdAt: "asc" }] }),
    db.entry.findMany({ where: { module: "purchase", date: dateWhere, status: { not: "REJECTED" } }, orderBy: [{ date: "asc" }, { createdAt: "asc" }] }),
  ]);
  const ids = purchases.map((p) => p.id);
  const transfers = ids.length
    ? await db.transfer.findMany({ where: { purchaseId: { in: ids }, status: { notIn: ["REJECTED", "FAILED"] } }, select: { purchaseId: true, purchaseLine: true, department: true, departmentOther: true, sentQty: true, status: true } })
    : [];
  const rows: PurchaseRow[] = [];
  for (const p of purchases) {
    p.lines.forEach((l, i) => {
      rows.push({
        day: dateToDay(p.date),
        boughtBy: p.boughtBy,
        material: l.material,
        qty: l.qty,
        unit: l.unit,
        rate: l.rate,
        amount: l.amount,
        sentTo: transfers
          .filter((t) => t.purchaseId === p.id && t.purchaseLine === i)
          .map((t) => ({ department: t.department, departmentOther: t.departmentOther ?? null, qty: t.sentQty, status: t.status })),
        source: "purchase",
        link: `/purchases/${p.id}`,
      });
    });
  }
  // Stock in register lines of kind "purchase" typed there (those taken in from a purchase are counted above).
  const stockIn = entries.filter((e) => !(e.fields as { purchaseId?: string } | null)?.purchaseId);
  const itemIds = [...new Set(stockIn.flatMap((e) => e.lines.filter((l) => l.kind === "purchase" && l.itemId).map((l) => l.itemId!)))];
  const items = itemIds.length ? await db.item.findMany({ where: { id: { in: itemIds }, deletedAt: undefined } }) : [];
  const byId = new Map(items.map((i) => [i.id, i]));
  for (const e of stockIn) {
    for (const l of e.lines) {
      if (l.kind !== "purchase" || !l.itemId || !l.inQty) continue;
      const item = byId.get(l.itemId);
      const rate = l.rate ?? null;
      rows.push({
        day: dateToDay(e.date),
        boughtBy: e.createdByName,
        material: item ? localName(item, locale) : "—",
        qty: l.inQty,
        unit: item?.unit ?? "",
        rate,
        amount: l.amount ?? (rate != null ? Math.round(rate * l.inQty * 100) / 100 : 0),
        sentTo: [{ department: "AKSHAY_BHANDAR", departmentOther: null, qty: l.inQty, status: "RECEIVED" }],
        source: "stockIn",
        link: `/registers/purchase/${e.id}`,
      });
    }
  }
  return rows.sort((a, b) => a.day.localeCompare(b.day));
}

/** Rupees of a purchase line that went to one department (its share of the quantity). */
export const sentAmount = (r: { qty: number; amount: number }, qty: number) => (r.qty > 0 ? Math.round((r.amount * qty * 100) / r.qty) / 100 : 0);
/** Department key for grouping: OTHER is split by the name typed for it. */
export const deptKey = (r: { department: string; departmentOther: string | null }) => (r.department === "OTHER" ? `OTHER:${r.departmentOther ?? ""}` : r.department);

export type DonationRow = {
  day: string;
  ref: string | null;
  donor: string;
  material: string;
  qty: number;
  unit: string;
  /** Where it was sent: department keys with the quantity (not rejected). */
  sentTo: SentTo[];
  source: "gate" | "stockIn";
  link: string;
};

/** Every donated material line in the range (Gate Register, and donations entered in the Stock in register). */
export async function donationRows(clientId: string, range: ReportRange, locale: AppLocale): Promise<DonationRow[]> {
  const db = tenantDb(clientId);
  const rows: DonationRow[] = [];
  if (await gateEnabled(clientId)) {
    const entries = (await Promise.all(range.months.map((m) => gateEntriesForMonth(m)))).flat();
    const ids = entries.map((e) => e.id);
    const [lines, transfers] = ids.length
      ? await Promise.all([
          db.gateLine.findMany({ where: { gateEntryId: { in: ids } }, select: { id: true, gateEntryId: true, lineIndex: true } }),
          db.transfer.findMany({ where: { gateEntryId: { in: ids }, status: { notIn: ["REJECTED", "FAILED"] } }, select: { gateLineId: true, department: true, departmentOther: true, sentQty: true, status: true } }),
        ])
      : [[], []];
    const lineKey = new Map(lines.map((l) => [l.id, `${l.gateEntryId}:${l.lineIndex}`]));
    const sent = new Map<string, DonationRow["sentTo"]>();
    for (const t of transfers) {
      const k = t.gateLineId ? lineKey.get(t.gateLineId) : undefined;
      if (!k) continue;
      if (!sent.has(k)) sent.set(k, []);
      sent.get(k)!.push({ department: t.department, departmentOther: t.departmentOther ?? null, qty: t.sentQty, status: t.status });
    }
    for (const e of entries) {
      for (const l of e.lines) {
        rows.push({ day: e.day, ref: e.ref, donor: e.donorName, material: l.material, qty: l.qty, unit: l.unit, sentTo: sent.get(`${e.id}:${l.index}`) ?? [], source: "gate", link: `/incoming/${e.id}` });
      }
    }
  }
  // Donations typed into the Stock in register (not the ones taken in from the gate, which are counted above).
  const entries = await db.entry.findMany({ where: { module: "purchase", date: { gte: range.start, lt: range.end }, status: { not: "REJECTED" } } });
  const own = entries.filter((e) => !(e.fields as { transferId?: string } | null)?.transferId);
  const itemIds = [...new Set(own.flatMap((e) => e.lines.filter((l) => l.kind === "donation" && l.itemId).map((l) => l.itemId!)))];
  const items = itemIds.length ? await db.item.findMany({ where: { id: { in: itemIds }, deletedAt: undefined } }) : [];
  const byId = new Map(items.map((i) => [i.id, i]));
  for (const e of own) {
    const f = (e.fields ?? {}) as { supplier?: string | null };
    for (const l of e.lines) {
      if (l.kind !== "donation" || !l.itemId || !l.inQty) continue;
      const item = byId.get(l.itemId);
      rows.push({
        day: dateToDay(e.date),
        ref: null,
        donor: l.donorName?.trim() || f.supplier?.trim() || "",
        material: item ? localName(item, locale) : "—",
        qty: l.inQty,
        unit: item?.unit ?? "",
        sentTo: [{ department: "AKSHAY_BHANDAR", departmentOther: null, qty: l.inQty, status: "RECEIVED" }],
        source: "stockIn",
        link: `/registers/purchase/${e.id}`,
      });
    }
  }
  return rows.sort((a, b) => a.day.localeCompare(b.day) || (a.ref ?? "").localeCompare(b.ref ?? ""));
}
