import Link from "next/link";
import { after } from "next/server";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/auth";
import { formatDate, formatNumber, localText } from "@/lib/format";
import { getFormatPrefs } from "@/lib/i18n-helpers";
import { monthRange, validMonth } from "@/lib/ui-data";
import { tenantDb } from "@/lib/tenant";
import { dateToDay } from "@/lib/entries";
import { unitLabel } from "@/lib/units";
import { gateEnabled, gateEntriesForMonth } from "@/lib/gate-source";
import { allocations, syncGateArrivals } from "@/lib/transfers";
import { allocationState, remaining, type AllocationState } from "@/lib/transfer-rules";
import { Card, Notice, PageHeader } from "@/components/ui/card";
import { DataTable } from "@/components/ui/table";
import { MonthNav, monthLabel } from "@/components/month-nav";
import { Pager, pageParam, paging } from "@/components/pager";
import { AllocationBadge } from "@/components/transfer-badges";

const PAGE_SIZE = 25;
const SHOW = ["ALL", "NONE", "PARTIAL", "FULL"] as const;

export async function generateMetadata() {
  const t = await getTranslations("incoming");
  return { title: t("title") };
}

/** Materials received at the gate (from the Gate Register app) and purchases, with how much of each has been sent to departments. */
export default async function IncomingPage({ searchParams }: { searchParams: Promise<{ month?: string; page?: string; show?: string }> }) {
  const session = await requireUser();
  const sp = await searchParams;
  const month = validMonth(sp.month);
  const show = SHOW.find((s) => s === sp.show) ?? "ALL";
  const t = await getTranslations();
  const { locale, numerals } = await getFormatPrefs();

  const hasGate = await gateEnabled(session.clientId);
  // Announcing new arrivals does not change this list, so it runs after the page is sent.
  if (hasGate) {
    const clientId = session.clientId;
    after(() => syncGateArrivals(clientId));
  }

  // The month's gate entries (Gate Register app) and purchases (they wait here too), read at the same time.
  const { start, end } = monthRange(month);
  let failed = false;
  const [gateEntries, purchases] = await Promise.all([
    hasGate
      ? gateEntriesForMonth(month).catch((e) => {
          console.error("Gate read failed", e);
          failed = true;
          return [] as Awaited<ReturnType<typeof gateEntriesForMonth>>;
        })
      : [],
    tenantDb(session.clientId).purchase.findMany({
      where: { date: { gte: start, lt: end } },
      orderBy: [{ date: "desc" }, { createdAt: "desc" }],
      select: { id: true, date: true, lines: true, boughtBy: true },
    }),
  ]);
  // "From" shows who gave it (the donor's name) or who bought it, never the gate registration number.
  type Incoming = { id: string; day: string; from: string; purchase: boolean; lines: { index: number; material: string; qty: number; unit: string; category: string | null }[] };
  const entries: Incoming[] = [
    ...gateEntries.map((e) => ({ id: e.id, day: e.day, from: e.donorName ? localText(e.donorName, locale) : "—", purchase: false, lines: e.lines })),
    ...purchases.map((p) => ({
      id: p.id,
      day: dateToDay(p.date),
      from: p.boughtBy ? t("transfers.boughtByName", { name: localText(p.boughtBy, locale) }) : t("transfers.fromPurchase"),
      purchase: true,
      lines: p.lines.map((l, index) => ({ index, material: l.material, qty: l.qty, unit: l.unit, category: null })),
    })),
  ].sort((a, b) => b.day.localeCompare(a.day));
  const alloc = await allocations(session.clientId, entries.map((e) => e.id));
  const deptName = (d: string) => t(`departments.${d}`);

  const all = entries.flatMap((e) =>
    e.lines.map((l) => {
      const a = alloc.get(`${e.id}:${l.index}`);
      const state: AllocationState = allocationState(l.qty, a?.allocated ?? 0);
      return { e, l, a, state };
    }),
  );
  const counts = { ALL: all.length, NONE: 0, PARTIAL: 0, FULL: 0 };
  for (const r of all) counts[r.state]++;
  const shown = show === "ALL" ? all : all.filter((r) => r.state === show);
  const pg = paging(shown.length, pageParam(sp.page), PAGE_SIZE);

  const rows = await Promise.all(
    shown.slice(pg.skip, pg.skip + pg.take).map(async ({ e, l, a, state }) => ({
      key: `${e.id}:${l.index}`,
      cells: [
        <span key="d" className="whitespace-nowrap">{formatDate(e.day, { numerals })}</span>,
        <Link key="r" href={e.purchase ? `/purchases/${e.id}` : `/incoming/${e.id}`} className="text-primary-700 underline-offset-2 hover:underline">
          {e.from}
        </Link>,
        <Link key="m" href={e.purchase ? `/purchases/${e.id}` : `/incoming/${e.id}`} className="font-medium text-primary-700 underline-offset-2 hover:underline">
          {l.material}
        </Link>,
        l.category ? localText(l.category, locale) : "—",
        <span key="q" className="whitespace-nowrap">
          {formatNumber(l.qty, { numerals })} {unitLabel(t, l.unit)}
        </span>,
        <div key="s" className="space-y-1">
          <AllocationBadge state={state} />
          {state === "PARTIAL" && (
            <p className="text-sm text-ink-muted">{t("incoming.left", { qty: formatNumber(remaining(l.qty, a!.allocated), { numerals }), unit: unitLabel(t, l.unit) })}</p>
          )}
        </div>,
        a && a.departments.size ? [...a.departments].map(deptName).join(", ") : "—",
      ],
    })),
  );

  const q = (extra: Record<string, string>) => new URLSearchParams({ month, ...(show !== "ALL" ? { show } : {}), ...extra }).toString();

  return (
    <div className="space-y-6">
      <PageHeader title={t("incoming.title")} intro={t("incoming.intro")} />
      {!hasGate && <Notice>{t("incoming.notConnected")}</Notice>}
      {failed && <Notice tone="alert">{t("incoming.readFailed")}</Notice>}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <MonthNav base="/incoming" month={month} label={monthLabel(month, numerals)} extra={show !== "ALL" ? `&show=${show}` : ""} />
        <nav aria-label={t("incoming.filter")} className="flex flex-wrap gap-2">
          {SHOW.map((s) => (
            <Link
              key={s}
              href={`/incoming?${new URLSearchParams({ month, ...(s !== "ALL" ? { show: s } : {}) })}`}
              aria-current={s === show ? "true" : undefined}
              className={
                s === show
                  ? "inline-flex min-h-11 items-center rounded-xl bg-primary-600 px-3 text-white"
                  : "inline-flex min-h-11 items-center rounded-xl border border-primary-200 bg-white px-3 text-primary-800 hover:bg-primary-50"
              }
            >
              {s === "ALL" ? t("common.all") : t(`incoming.allocation.${s}`)} ({formatNumber(counts[s], { numerals })})
            </Link>
          ))}
        </nav>
      </div>

      <Card className="p-0 sm:p-0">
        <DataTable
          columns={[t("incoming.entryDate"), t("transfers.source"), t("incoming.material"), t("items.category"), t("incoming.qty"), t("incoming.allocationStatus"), t("incoming.departments")]}
          rows={rows}
          empty={t("incoming.empty")}
        />
      </Card>
      <Pager page={pg.current} pages={pg.pages} total={shown.length} numerals={numerals} href={(n) => `/incoming?${q({ page: String(n) })}`} />
    </div>
  );
}
