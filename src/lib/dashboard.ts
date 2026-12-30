import "server-only";
import { cache } from "react";
import { tenantDb, type TenantDb } from "./tenant";
import type { Session } from "./session-token";
import { stockRows } from "./stock-view";
import { todayIST } from "./entry-form";
import { dateToDay, dayToDate } from "./entries";
import { round } from "./stock";
import type { AppLocale } from "./format";
import { mealsRecorded } from "./meals";
import { departmentCategories } from "./modules";
import { departmentOf } from "./roles";

const DAILY_REGISTERS = ["grain", "meals", "milk", "vegetables", "fruit"] as const;

// Shared by the KPI block and the charts, which render separately within one request.
const cachedStock = cache((clientId: string, institutionId: string, locale: AppLocale) => stockRows(tenantDb(clientId), institutionId, locale));

/** KPIs, today's tasks and low stock: the quick part of the home page. Child-identifying data is never used. */
export async function dashboardData(db: TenantDb, session: Session, locale: AppLocale) {
  const institutionId = session.institutionId!;
  const inst = { institutionId };
  const today = todayIST();
  const todayDate = dayToDate(today);
  const monthStart = dayToDate(`${today.slice(0, 7)}-01`);

  const [stock, latestCount, todayEntries, donationsMonth, visitsToday] = await Promise.all([
    cachedStock(session.clientId, institutionId, locale),
    db.entry.findFirst({ where: { ...inst, childCount: { not: null } }, orderBy: { date: "desc" }, select: { childCount: true } }),
    db.entry.findMany({ where: { ...inst, date: todayDate, status: { not: "REJECTED" } }, select: { module: true, fields: true } }),
    db.donation.findMany({ where: { ...inst, date: { gte: monthStart }, status: { not: "REJECTED" } }, select: { amount: true } }),
    db.visit.count({ where: { ...inst, date: todayDate } }),
  ]);

  // Each meal is its own entry now (older entries held all four menus of the day).
  const mealsCount = mealsRecorded(todayEntries.filter((e) => e.module === "meals")).size;
  const filledToday = new Set(todayEntries.map((e) => e.module));
  const missingToday = DAILY_REGISTERS.filter((m) => !filledToday.has(m));
  // Akshay Bhandar's dashboard: only its own (food) stock.
  const allowed = departmentCategories(departmentOf(session.role));
  const lowStock = stock.filter((s) => s.status !== "ok" && (!allowed || allowed.includes(s.category)));

  const kpis = {
    children: latestCount?.childCount ?? null,
    lowStock: lowStock.length,
    meals: mealsCount,
    donations: donationsMonth.length,
    donationCash: round(donationsMonth.reduce((s, d) => s + (d.amount ?? 0), 0)),
    visitorsToday: visitsToday,
  };
  return { kpis, missingToday, lowStock: lowStock.slice(0, 8), filledToday: [...filledToday] };
}

/** The admin charts: visits and donations (each department runs its own stock). Loaded after the KPIs so the page appears quickly. */
export async function dashboardCharts(db: TenantDb, session: Session) {
  const institutionId = session.institutionId!;
  const inst = { institutionId };
  const today = todayIST();
  const yearStart = dayToDate(`${today.slice(0, 4)}-01-01`);

  const [visitsByDay, purposes, newRepeat, donationTypes, donationMonthly, recent] = await Promise.all([
    db.visit.groupBy({ by: ["date"], where: { ...inst, date: { gte: yearStart } }, _count: { _all: true } }),
    db.visit.groupBy({ by: ["purpose"], where: { ...inst, date: { gte: yearStart } }, _count: { _all: true } }),
    Promise.all([db.visitor.count({ where: { ...inst, visitCount: 1 } }), db.visitor.count({ where: { ...inst, visitCount: { gt: 1 } } })]),
    db.donation.groupBy({ by: ["type"], where: { ...inst, date: { gte: yearStart }, status: { not: "REJECTED" } }, _count: { _all: true } }),
    db.donation.groupBy({ by: ["date"], where: { ...inst, date: { gte: yearStart }, status: { not: "REJECTED" } }, _count: { _all: true } }),
    db.auditLog.findMany({ orderBy: { createdAt: "desc" }, take: 8, include: { user: { select: { name: true } } } }),
  ]);
  const visitsMonthly = new Map<string, number>();
  const weekday = Array(7).fill(0) as number[];
  for (const v of visitsByDay) {
    const m = dateToDay(v.date).slice(0, 7);
    visitsMonthly.set(m, (visitsMonthly.get(m) ?? 0) + v._count._all);
    weekday[v.date.getUTCDay()] += v._count._all;
  }
  const donationsByMonth = new Map<string, number>();
  for (const d of donationMonthly) donationsByMonth.set(dateToDay(d.date).slice(0, 7), (donationsByMonth.get(dateToDay(d.date).slice(0, 7)) ?? 0) + d._count._all);

  const sortedPurposes = purposes
    .map((p) => ({ purpose: p.purpose ?? "NONE", count: p._count._all }))
    .sort((a, b) => b.count - a.count);
  const topPurposes = sortedPurposes.slice(0, 10);
  const otherCount = sortedPurposes.slice(10).reduce((s, p) => s + p.count, 0);

  return {
    visitsMonthly: [...visitsMonthly].sort().map(([month, count]) => ({ month, count })),
    weekday,
    purposes: otherCount ? [...topPurposes, { purpose: "OTHER_REST", count: otherCount }] : topPurposes,
    newRepeat: { new: newRepeat[0], repeat: newRepeat[1] },
    donationTypes: donationTypes.map((d) => ({ type: d.type, count: d._count._all })).sort((a, b) => b.count - a.count),
    donationsMonthly: [...donationsByMonth].sort().map(([month, count]) => ({ month, count })),
    recent: recent.map((r) => ({ id: r.id, at: r.createdAt, who: r.user?.name ?? null, action: r.action, entity: r.entity })),
  };
}

export type DashboardData = Awaited<ReturnType<typeof dashboardData>>;
export type DashboardCharts = Awaited<ReturnType<typeof dashboardCharts>>;
