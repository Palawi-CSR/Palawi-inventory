import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Plus } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { recordsBhandar } from "@/lib/roles";
import { tenantDb } from "@/lib/tenant";
import { formatDate } from "@/lib/format";
import { getFormatPrefs } from "@/lib/i18n-helpers";
import { monthRange, validMonth } from "@/lib/ui-data";
import { todayIST } from "@/lib/entry-form";
import { sahbhojanReminders } from "@/lib/sahbhojan";
import { Badge, Card, CardTitle, Notice, PageHeader } from "@/components/ui/card";
import { DataTable } from "@/components/ui/table";
import { buttonVariants } from "@/components/ui/button";
import { MonthNav, monthLabel } from "@/components/month-nav";
import { Pager, pageParam, paging } from "@/components/pager";
import { RemindersCard } from "./reminders-card";
import { SahbhojanTabs } from "./tabs";
import { mealLabel } from "@/lib/sahbhojan-rules";

export async function generateMetadata() {
  return { title: (await getTranslations("sahbhojan"))("title") };
}

const STATUS_TONE = { SCHEDULED: "pending", SERVED: "ok", CANCELLED: "alert" } as const;
const FOLLOW_TONE = { DUE: "alert", BOOKED: "ok", DECLINED: "neutral" } as const;

export default async function SahbhojanPage({ searchParams }: { searchParams: Promise<{ month?: string; done?: string; page?: string }> }) {
  const session = await requireUser();
  const { month: m, done, page } = await searchParams;
  const month = validMonth(m);
  const t = await getTranslations();
  const { numerals } = await getFormatPrefs();
  const { start, end } = monthRange(month);
  const db = tenantDb(session.clientId);
  const today = todayIST();
  const canAct = recordsBhandar(session.role);
  const where = session.institutionId ? { institutionId: session.institutionId } : {};
  const monthWhere = { ...where, date: { gte: start, lt: end } };
  const total = await db.sahbhojan.count({ where: monthWhere });
  const pg = paging(total, pageParam(page), 25);
  const [rows, rem] = await Promise.all([
    db.sahbhojan.findMany({ where: monthWhere, orderBy: [{ date: "asc" }, { createdAt: "asc" }], skip: pg.skip, take: pg.take }),
    sahbhojanReminders(db, session.institutionId, today),
  ]);
  const doneText: Record<string, string> = {
    served: t("sahbhojan.served"),
    cancelled: t("sahbhojan.cancelled"),
    snoozed: t("sahbhojan.snoozed"),
    closed: t("sahbhojan.closed"),
  };

  return (
    <div className="space-y-6">
      <PageHeader title={t("sahbhojan.title")} intro={t("sahbhojan.intro")}>
        {canAct && (
          <Link href="/sahbhojan/new" className={buttonVariants({ size: "lg" })}>
            <Plus size={18} aria-hidden />
            {t("sahbhojan.add")}
          </Link>
        )}
      </PageHeader>
      <SahbhojanTabs active="bookings" />
      {done && doneText[done] && <Notice>{doneText[done]}</Notice>}
      {!canAct && <Notice>{t("sahbhojan.viewOnly")}</Notice>}

      <RemindersCard data={rem} today={today} canAct={canAct} numerals={numerals} back="/sahbhojan" />

      <section className="space-y-3">
        <CardTitle>{t("sahbhojan.list")}</CardTitle>
        <MonthNav base="/sahbhojan" month={month} label={monthLabel(month, numerals)} />
        <Card className="p-0 sm:p-0">
          <DataTable
            empty={t("sahbhojan.none")}
            columns={[t("sahbhojan.date"), t("sahbhojan.donorName"), t("sahbhojan.mobile"), t("sahbhojan.reason"), t("sahbhojan.meal"), t("sahbhojan.status"), t("sahbhojan.followUp")]}
            rows={rows.map((r) => ({
              key: r.id,
              cells: [
                formatDate(r.date, { numerals }),
                <Link key="n" href={`/sahbhojan/${r.id}`} className="font-medium text-primary-800 hover:underline">
                  {r.donorName}
                </Link>,
                <a key="m" href={`tel:+91${r.mobile}`} className="whitespace-nowrap hover:underline">
                  {r.mobile}
                </a>,
                <span key="r" className="block max-w-xs text-sm">
                  {t(`sahbhojan.reasons.${r.reason}`)}
                  {r.reasonNote && <span className="block text-ink-muted">{r.reasonNote}</span>}
                </span>,
                mealLabel(t, r),
                <Badge key="s" tone={STATUS_TONE[r.status as keyof typeof STATUS_TONE] ?? "neutral"}>
                  {t(`sahbhojan.statuses.${r.status}`)}
                </Badge>,
                r.followUpDate ? (
                  <span key="f" className="block text-sm">
                    {formatDate(r.followUpDate, { numerals })}
                    {r.followUpStatus && (
                      <span className="mt-1 block">
                        <Badge tone={FOLLOW_TONE[r.followUpStatus as keyof typeof FOLLOW_TONE] ?? "neutral"}>{t(`sahbhojan.followUpStatuses.${r.followUpStatus}`)}</Badge>
                      </span>
                    )}
                  </span>
                ) : (
                  "—"
                ),
              ],
            }))}
          />
        </Card>
        <Pager page={pg.current} pages={pg.pages} total={total} numerals={numerals} href={(n) => `/sahbhojan?month=${month}&page=${n}`} />
      </section>
    </div>
  );
}
