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
const addDaysTo = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const EARLIER_MAX = 300;

/**
 * Whether a day (any year) falls on the same dates as the period, by day and month: 1–15 Jan matches 1–15 Jan of
 * every year. A period over the year end (25 Dec – 5 Jan) wraps; a period of a year or more matches every day.
 */
function sameDates(day: string, start: string, end: string): boolean {
  if (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`) >= 365 * 86400000) return true;
  const md = day.slice(5);
  const a = start.slice(5);
  const b = end.slice(5);
  return a <= b ? md >= a && md <= b : md >= a || md <= b;
}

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
  // Every sahbhojan given on the same dates in earlier years (not cancelled), so those donors can be called to give
  // again. An open end of the range is taken as one month from the other end.
  const periodStart = byRange ? (from ?? addDaysTo(to!, -30)) : `${month}-01`;
  const periodEnd = byRange ? (to ?? addDaysTo(from!, 30)) : addDaysTo(dateToDay(end), -1);
  const [rows, rem, before, bookedNow] = await Promise.all([
    db.sahbhojan.findMany({ where: monthWhere, orderBy: [{ date: "asc" }, { createdAt: "asc" }], skip: pg.skip, take: pg.take }),
    sahbhojanReminders(db, session.institutionId, today),
    // Only what is needed to match by day and month (the register is small: a few meals a week).
    db.sahbhojan.findMany({
      where: { ...where, status: { not: "CANCELLED" }, date: { lt: dayToDate(periodStart) } },
      select: { id: true, date: true },
    }),
    // Donors (by mobile) who already have a booking in the period being looked at.
    db.sahbhojan.findMany({ where: { ...monthWhere, status: { not: "CANCELLED" } }, select: { mobile: true } }),
  ]);
  const earlierIds = before.filter((r) => sameDates(dateToDay(r.date), periodStart, periodEnd)).map((r) => r.id);
  const earlierAll = earlierIds.length ? await db.sahbhojan.findMany({ where: { id: { in: earlierIds } } }) : [];
  // By day and month within the period (from its first day, across the year end too), newest year first on the same day.
  const order = (d: Date) => {
    const md = dateToDay(d).slice(5);
    return md >= periodStart.slice(5) ? md : `~${md}`;
  };
  const earlier = earlierAll.sort((a, b) => order(a.date).localeCompare(order(b.date)) || b.date.getTime() - a.date.getTime()).slice(0, EARLIER_MAX);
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
          <p className="text-ink-muted">{t("sahbhojan.lastYear.intro", { period: rangeLabel || monthLabel(month, numerals) })}</p>
        </div>
        <Card className="p-0 sm:p-0">
          <DataTable
            empty={t("sahbhojan.lastYear.none")}
            columns={[t("sahbhojan.date"), t("sahbhojan.donorName"), t("sahbhojan.mobile"), t("sahbhojan.reason"), t("sahbhojan.meal"), t("sahbhojan.lastYear.thisYear")]}
            rows={earlier.map((r) => ({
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
        {earlierAll.length > EARLIER_MAX && <p className="text-sm text-ink-muted">{t("sahbhojan.lastYear.more", { count: EARLIER_MAX })}</p>}
      </section>
    </div>
  );
}
