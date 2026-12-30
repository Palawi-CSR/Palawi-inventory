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
import { Button, buttonVariants } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form";
import { dateToDay, dayToDate } from "@/lib/entries";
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

const isDay = (v: string | undefined): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
const nextDay = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + 86400000);
/** The same day a year earlier (29 Feb becomes 28 Feb). */
function yearBefore(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  const last = new Date(Date.UTC(y - 1, m, 0)).getUTCDate();
  return new Date(Date.UTC(y - 1, m - 1, Math.min(d, last))).toISOString().slice(0, 10);
}
const addDaysTo = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const LAST_YEAR_MAX = 200;

type Sp = { month?: string; from?: string; to?: string; done?: string; page?: string };

export default async function SahbhojanPage({ searchParams }: { searchParams: Promise<Sp> }) {
  const session = await requireUser();
  const { month: m, done, page, ...sp } = await searchParams;
  const month = validMonth(m);
  const t = await getTranslations();
  const { numerals } = await getFormatPrefs();
  const db = tenantDb(session.clientId);
  const today = todayIST();
  const canAct = recordsBhandar(session.role);
  // Filter by a date range (from – to, either may be left empty) or else by month. A reversed range is put right.
  let from = isDay(sp.from) ? sp.from : undefined;
  let to = isDay(sp.to) ? sp.to : undefined;
  if (from && to && from > to) [from, to] = [to, from];
  const byRange = !!(from || to);
  const { start, end } = monthRange(month);
  const dateFilter = byRange ? { ...(from ? { gte: dayToDate(from) } : {}), ...(to ? { lt: nextDay(to) } : {}) } : { gte: start, lt: end };
  const where = session.institutionId ? { institutionId: session.institutionId } : {};
  const monthWhere = { ...where, date: dateFilter };
  const query: Record<string, string> = byRange ? { ...(from ? { from } : {}), ...(to ? { to } : {}) } : { month };
  const day = (d: string) => formatDate(dayToDate(d), { numerals });
  const rangeLabel = from && to ? `${day(from)} – ${day(to)}` : from ? t("sahbhojan.filter.fromOnly", { date: day(from) }) : to ? t("sahbhojan.filter.toOnly", { date: day(to) }) : "";
  const total = await db.sahbhojan.count({ where: monthWhere });
  const pg = paging(total, pageParam(page), 25);
  // The same period last year: who gave a meal then (not cancelled), so they can be called to give again. An open end
  // of the range is taken as one month from the other end.
  const periodStart = byRange ? (from ?? addDaysTo(to!, -30)) : `${month}-01`;
  const periodEnd = byRange ? (to ?? addDaysTo(from!, 30)) : addDaysTo(dateToDay(end), -1);
  const lastStart = yearBefore(periodStart);
  const lastEnd = yearBefore(periodEnd);
  const [rows, rem, lastYear, bookedNow] = await Promise.all([
    db.sahbhojan.findMany({ where: monthWhere, orderBy: [{ date: "asc" }, { createdAt: "asc" }], skip: pg.skip, take: pg.take }),
    sahbhojanReminders(db, session.institutionId, today),
    db.sahbhojan.findMany({
      where: { ...where, status: { not: "CANCELLED" }, date: { gte: dayToDate(lastStart), lt: nextDay(lastEnd) } },
      orderBy: [{ date: "asc" }, { createdAt: "asc" }],
      take: LAST_YEAR_MAX,
    }),
    // Donors (by mobile) who already have a booking in the period being looked at.
    db.sahbhojan.findMany({ where: { ...monthWhere, status: { not: "CANCELLED" } }, select: { mobile: true } }),
  ]);
  const alreadyBooked = new Set(bookedNow.map((b) => b.mobile));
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
        <Card>
          <div className="flex flex-wrap items-end gap-x-6 gap-y-4">
            <form method="get" action="/sahbhojan" className="flex flex-wrap items-end gap-3">
              <Field id="s-month" label={t("sahbhojan.filter.month")}>
                <Input id="s-month" name="month" type="month" defaultValue={byRange ? "" : month} required />
              </Field>
              <Button type="submit" variant="outline">
                {t("sahbhojan.filter.show")}
              </Button>
            </form>
            <form method="get" action="/sahbhojan" className="flex flex-wrap items-end gap-3">
              <Field id="s-from" label={t("sahbhojan.filter.from")}>
                <Input id="s-from" name="from" type="date" defaultValue={from ?? ""} />
              </Field>
              <Field id="s-to" label={t("sahbhojan.filter.to")}>
                <Input id="s-to" name="to" type="date" defaultValue={to ?? ""} />
              </Field>
              <Button type="submit" variant="outline">
                {t("sahbhojan.filter.show")}
              </Button>
            </form>
          </div>
        </Card>
        {byRange ? (
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-semibold text-primary-800">{rangeLabel}</span>
            <Link href="/sahbhojan" className={buttonVariants({ variant: "ghost", size: "sm" })}>
              {t("sahbhojan.filter.clear")}
            </Link>
          </div>
        ) : (
          <MonthNav base="/sahbhojan" month={month} label={monthLabel(month, numerals)} />
        )}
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
        <Pager page={pg.current} pages={pg.pages} total={total} numerals={numerals} href={(n) => `/sahbhojan?${new URLSearchParams({ ...query, page: String(n) })}`} />
      </section>

      <section className="space-y-3">
        <div>
          <CardTitle>{t("sahbhojan.lastYear.title")}</CardTitle>
          <p className="text-ink-muted">{t("sahbhojan.lastYear.intro", { from: day(lastStart), to: day(lastEnd) })}</p>
        </div>
        <Card className="p-0 sm:p-0">
          <DataTable
            empty={t("sahbhojan.lastYear.none")}
            columns={[t("sahbhojan.date"), t("sahbhojan.donorName"), t("sahbhojan.mobile"), t("sahbhojan.reason"), t("sahbhojan.meal"), t("sahbhojan.lastYear.thisYear")]}
            rows={lastYear.map((r) => ({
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
                alreadyBooked.has(r.mobile) ? (
                  <Badge key="b" tone="ok">
                    {t("sahbhojan.lastYear.booked")}
                  </Badge>
                ) : canAct ? (
                  <Link key="b" href={`/sahbhojan/new?from=${r.id}`} className={buttonVariants({ size: "sm" })}>
                    {t("sahbhojan.bookAgain")}
                  </Link>
                ) : (
                  <Badge key="b" tone="pending">
                    {t("sahbhojan.lastYear.notBooked")}
                  </Badge>
                ),
              ],
            }))}
          />
        </Card>
        {lastYear.length === LAST_YEAR_MAX && <p className="text-sm text-ink-muted">{t("sahbhojan.lastYear.more", { count: LAST_YEAR_MAX })}</p>}
      </section>
    </div>
  );
}
