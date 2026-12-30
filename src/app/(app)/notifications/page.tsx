import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/auth";
import { tenantDb } from "@/lib/tenant";
import { formatDateTime, formatNumber } from "@/lib/format";
import { getFormatPrefs } from "@/lib/i18n-helpers";
import { unitLabel } from "@/lib/units";
import { notificationWhere, syncGateArrivals } from "@/lib/transfers";
import { gateDonors } from "@/lib/gate-source";
import { Card, PageHeader } from "@/components/ui/card";
import { Pager, pageParam, paging } from "@/components/pager";
import { cn } from "@/lib/utils";

const PAGE_SIZE = 30;
const ALERTS = new Set(["TRANSFER_SHORT", "TRANSFER_REJECTED"]);

export async function generateMetadata() {
  const t = await getTranslations("notifications");
  return { title: t("title") };
}

export default async function NotificationsPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const session = await requireUser();
  const sp = await searchParams;
  const t = await getTranslations();
  const { numerals } = await getFormatPrefs();
  const db = tenantDb(session.clientId);
  await syncGateArrivals(session.clientId);

  const where = notificationWhere(session);
  const total = await db.notification.count({ where });
  const pg = paging(total, pageParam(sp.page), PAGE_SIZE);
  const list = await db.notification.findMany({ where, orderBy: { createdAt: "desc" }, skip: pg.skip, take: pg.take });
  // Seeing the list marks everything as read for this user (the ones shown still say "new" this time).
  await db.notification.updateMany({ where: { ...where, NOT: { readBy: { has: session.userId } } }, data: { readBy: { push: session.userId } } });
  // New arrivals name who gave them (from the Gate Register), never the gate registration number.
  const gateIds = list.map((n) => (n.data as Record<string, unknown> | null)?.gateEntryId).filter((v): v is string => typeof v === "string");
  const donors = gateIds.length ? await gateDonors(gateIds).catch(() => new Map<string, string>()) : new Map<string, string>();

  const text = (type: string, raw: unknown) => {
    const d = (raw ?? {}) as Record<string, string | number | null>;
    const values = {
      material: String(d.material ?? ""),
      materials: String(d.materials ?? ""),
      donor: (typeof d.gateEntryId === "string" && donors.get(d.gateEntryId)) || "—",
      qty: formatNumber(Number(d.qty ?? 0), { numerals }),
      sent: formatNumber(Number(d.sent ?? 0), { numerals }),
      short: formatNumber(Number(d.short ?? 0), { numerals }),
      count: formatNumber(Number(d.count ?? 0), { numerals }),
      unit: unitLabel(t, String(d.unit ?? "")),
      department: d.department ? t(`departments.${d.department}`) : "",
      reason: String(d.reason ?? ""),
    };
    return t.has(`notifications.types.${type}`) ? t(`notifications.types.${type}`, values) : type;
  };

  return (
    <div className="space-y-6">
      <PageHeader title={t("notifications.title")} intro={t("notifications.intro")} />
      <Card className="p-0 sm:p-0">
        {list.length === 0 ? (
          <p className="p-6 text-ink-muted">{t("notifications.empty")}</p>
        ) : (
          <ul className="divide-y divide-primary-100">
            {list.map((n) => {
              const unread = !n.readBy.includes(session.userId);
              return (
                <li key={n.id}>
                  <Link href={n.link ?? "#"} className="flex flex-col gap-1 px-4 py-3 hover:bg-primary-50 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-6">
                    <span className={cn(ALERTS.has(n.type) && "font-semibold text-alert-700", unread && !ALERTS.has(n.type) && "font-semibold text-ink")}>
                      {unread && <span className="mr-2 rounded-full bg-primary-600 px-2 py-0.5 text-xs font-medium text-white">{t("notifications.new")}</span>}
                      {text(n.type, n.data)}
                    </span>
                    <span className="shrink-0 text-sm text-ink-muted">{formatDateTime(n.createdAt, { numerals })}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
      <Pager page={pg.current} pages={pg.pages} total={total} numerals={numerals} href={(n) => `/notifications?page=${n}`} />
    </div>
  );
}
