import "server-only";
import { tenantDb } from "./tenant";
import { todayIST } from "./entry-form";
import { dayToDate } from "./entries";
import { stockRows } from "./stock-view";
import { waitingWhere } from "./transfers";
import { departmentCategories } from "./modules";
import { STOCK_ROOM_MODULES, type LoginDepartment } from "./roles";
import type { AppLocale } from "./format";

/**
 * A department user's dashboard (Stock room, Swagat Kaksha, PHP Office): material waiting to be accepted, what was
 * received this month, and for the Stock room what its registers gave out or used and its low stock.
 */
export async function departmentDashboard(clientId: string, institutionId: string, department: LoginDepartment, locale: AppLocale) {
  const db = tenantDb(clientId);
  const today = todayIST();
  const todayDate = dayToDate(today);
  const monthStartDay = dayToDate(`${today.slice(0, 7)}-01`);
  // receivedAt is a moment: the month starts at midnight in India.
  const monthStart = new Date(`${today.slice(0, 7)}-01T00:00:00+05:30`);
  const received = { department, status: { in: ["RECEIVED", "PARTIALLY_RECEIVED"] }, receivedAt: { gte: monthStart } };
  const isStockRoom = department === "STOCK_ROOM";

  const [waiting, receivedMonth, recent, usage, stock] = await Promise.all([
    db.transfer.count({ where: waitingWhere(department) }),
    db.transfer.count({ where: received }),
    db.transfer.findMany({
      where: { department, status: { not: "PENDING" } },
      orderBy: { sentAt: "desc" },
      take: 5,
      select: { id: true, material: true, sentQty: true, receivedQty: true, unit: true, status: true, sentAt: true },
    }),
    isStockRoom
      ? db.entry.findMany({
          where: { institutionId, module: { in: [...STOCK_ROOM_MODULES] }, date: { gte: monthStartDay }, status: { not: "REJECTED" } },
          select: { module: true, date: true },
        })
      : [],
    isStockRoom ? stockRows(db, institutionId, locale) : [],
  ]);

  const allowed = departmentCategories(department);
  const mine = stock.filter((s) => !allowed || allowed.includes(s.category));
  const low = mine.filter((s) => s.status !== "ok");
  const todays = usage.filter((e) => e.date.getTime() === todayDate.getTime());
  const perRegister = STOCK_ROOM_MODULES.map((m) => ({ module: m, today: todays.filter((e) => e.module === m).length, month: usage.filter((e) => e.module === m).length }));

  return {
    waiting,
    receivedMonth,
    recent,
    isStockRoom,
    usedToday: todays.length,
    usedMonth: usage.length,
    perRegister,
    itemsInStock: mine.filter((s) => s.balance > 0).length,
    lowCount: low.length,
    low: low.slice(0, 8),
  };
}

export type DepartmentDashboard = Awaited<ReturnType<typeof departmentDashboard>>;
