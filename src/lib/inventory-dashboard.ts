import "server-only";
import { tenantDb } from "./tenant";
import { todayIST } from "./entry-form";
import { dateToDay, dayToDate } from "./entries";
import { round } from "./stock";
import { gateEnabled, gateEntriesForMonth, type GateEntry } from "./gate-source";
import { allocations } from "./transfers";
import { allocationState } from "./transfer-rules";

/** Midnight in India (where the home is) of a YYYY-MM-DD day, as a moment: for times such as when a transfer was sent. */
const istMidnight = (day: string) => new Date(`${day}T00:00:00+05:30`);

/**
 * The central inventory at a glance, for the store user and the admin: purchases and donations today and this
 * month, material still to be sent, transfers waiting on a department, and what came back short or refused.
 */
export async function inventoryDashboard(clientId: string) {
  const db = tenantDb(clientId);
  const today = todayIST();
  const month = today.slice(0, 7);
  const monthStartDay = dayToDate(`${month}-01`);
  const todayDay = dayToDate(today);
  const monthStart = istMidnight(`${month}-01`);
  const todayStart = istMidnight(today);
  const hasGate = await gateEnabled(clientId);

  let gateFailed = false;
  const [gateMonth, purchasesMonth, sentMonth, sentToday, waitingDept, problems] = await Promise.all([
    hasGate
      ? gateEntriesForMonth(month).catch((e) => {
          console.error("Gate read failed", e);
          gateFailed = true;
          return [] as GateEntry[];
        })
      : ([] as GateEntry[]),
    db.purchase.findMany({
      where: { date: { gte: monthStartDay } },
      orderBy: [{ date: "desc" }, { createdAt: "desc" }],
      select: { id: true, date: true, boughtBy: true, total: true, lines: true },
    }),
    db.transfer.count({ where: { sentAt: { gte: monthStart } } }),
    db.transfer.count({ where: { sentAt: { gte: todayStart } } }),
    db.transfer.count({ where: { status: "TRANSFERRED" } }),
    db.transfer.count({ where: { status: { in: ["PARTIALLY_RECEIVED", "REJECTED"] }, receivedAt: { gte: monthStart } } }),
  ]);

  // Donations: gate entries with materials (the Gate Register app). A client without it counts donations typed into
  // the Stock in register.
  let donations: { today: number; month: number; todayItems: number; monthItems: number };
  if (hasGate) {
    const todays = gateMonth.filter((e) => e.day === today);
    donations = {
      today: todays.length,
      month: gateMonth.length,
      todayItems: todays.reduce((s, e) => s + e.lines.length, 0),
      monthItems: gateMonth.reduce((s, e) => s + e.lines.length, 0),
    };
  } else {
    const entries = await db.entry.findMany({
      where: { module: "purchase", date: { gte: monthStartDay }, status: { not: "REJECTED" }, lines: { some: { kind: "donation" } } },
      select: { date: true, lines: true },
    });
    const lineCount = (e: (typeof entries)[number]) => e.lines.filter((l) => l.kind === "donation").length;
    const todays = entries.filter((e) => e.date.getTime() === todayDay.getTime());
    donations = {
      today: todays.length,
      month: entries.length,
      todayItems: todays.reduce((s, e) => s + lineCount(e), 0),
      monthItems: entries.reduce((s, e) => s + lineCount(e), 0),
    };
  }

  const purchasesToday = purchasesMonth.filter((p) => p.date.getTime() === todayDay.getTime());
  const sum = (list: { total: number }[]) => round(list.reduce((s, p) => s + (p.total ?? 0), 0));

  // Material of this month (gate and purchases) not yet sent to any department, or only part of it.
  const alloc = await allocations(clientId, [...gateMonth.map((e) => e.id), ...purchasesMonth.map((p) => p.id)]);
  let toSend = 0;
  for (const e of gateMonth) for (const l of e.lines) if (allocationState(l.qty, alloc.get(`${e.id}:${l.index}`)?.allocated ?? 0) !== "FULL") toSend++;
  for (const p of purchasesMonth) p.lines.forEach((l, i) => allocationState(l.qty, alloc.get(`${p.id}:${i}`)?.allocated ?? 0) !== "FULL" && toSend++);

  return {
    hasGate,
    gateFailed,
    purchases: { today: purchasesToday.length, todayAmount: sum(purchasesToday), month: purchasesMonth.length, monthAmount: sum(purchasesMonth) },
    donations,
    transfers: { today: sentToday, month: sentMonth, waitingDept, problems },
    toSend,
    month,
    recentDonations: [...gateMonth]
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, 5)
      .map((e) => ({ id: e.id, day: e.day, donor: e.donorName, materials: e.lines.map((l) => l.material).join(", ") })),
    recentPurchases: purchasesMonth.slice(0, 5).map((p) => ({ id: p.id, day: dateToDay(p.date), boughtBy: p.boughtBy, total: p.total, materials: p.lines.map((l) => l.material).join(", ") })),
  };
}

export type InventoryDashboard = Awaited<ReturnType<typeof inventoryDashboard>>;
