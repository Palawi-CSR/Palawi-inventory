import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Plus } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { tenantDb } from "@/lib/tenant";
import { formatDate, formatINR, formatNumber } from "@/lib/format";
import { getFormatPrefs } from "@/lib/i18n-helpers";
import { monthRange, validMonth } from "@/lib/ui-data";
import { allocationState, type AllocationState } from "@/lib/transfer-rules";
import { allocations } from "@/lib/transfers";
import { canRecordPurchase } from "@/lib/purchases";
import { Card, Notice, PageHeader } from "@/components/ui/card";
import { buttonVariants } from "@/components/ui/button";
import { DataTable } from "@/components/ui/table";
import { MonthNav, monthLabel } from "@/components/month-nav";
import { Pager, pageParam, paging } from "@/components/pager";
import { AllocationBadge } from "@/components/transfer-badges";

const PAGE_SIZE = 25;

export async function generateMetadata() {
  const t = await getTranslations("purchases");
  return { title: t("title") };
}

/** Purchases month by month: what was bought, by whom, for how much, and how much has been sent to departments. */
export default async function PurchasesPage({ searchParams }: { searchParams: Promise<{ month?: string; page?: string; denied?: string }> }) {
  const session = await requireUser();
  const sp = await searchParams;
  const month = validMonth(sp.month);
  const t = await getTranslations();
  const { numerals } = await getFormatPrefs();
  const db = tenantDb(session.clientId);
  const { start, end } = monthRange(month);
  const where = { date: { gte: start, lt: end } };
  const [total, sum] = await Promise.all([db.purchase.count({ where }), db.purchase.aggregate({ where, _sum: { total: true } })]);
  const pg = paging(total, pageParam(sp.page), PAGE_SIZE);
  const list = await db.purchase.findMany({ where, orderBy: [{ date: "desc" }, { createdAt: "desc" }], skip: pg.skip, take: pg.take });
  const alloc = await allocations(session.clientId, list.map((p) => p.id));
  // A purchase is sent when every line is; partly when some of it is.
  const stateOf = (p: (typeof list)[number]): AllocationState => {
    const states = p.lines.map((l, i) => allocationState(l.qty, alloc.get(`${p.id}:${i}`)?.allocated ?? 0));
    if (states.every((s) => s === "FULL")) return "FULL";
    if (states.every((s) => s === "NONE")) return "NONE";
    return "PARTIAL";
  };

  return (
    <div className="space-y-6">
      <PageHeader title={t("purchases.title")} intro={t("purchases.intro")}>
        {canRecordPurchase(session) && (
          <Link href="/purchases/new" className={buttonVariants()}>
            <Plus size={18} aria-hidden />
            {t("purchases.new")}
          </Link>
        )}
      </PageHeader>
      {sp.denied && <Notice tone="alert">{t("common.denied")}</Notice>}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <MonthNav base="/purchases" month={month} label={monthLabel(month, numerals)} />
        <p className="text-lg">
          {t("purchases.monthTotal")}: <span className="font-bold">{formatINR(sum._sum.total ?? 0, { numerals })}</span>
        </p>
      </div>

      <Card className="p-0 sm:p-0">
        <DataTable
          columns={[t("purchases.date"), t("purchases.boughtBy"), t("purchases.lines"), t("purchases.total"), t("incoming.allocationStatus"), t("purchases.enteredBy")]}
          rows={list.map((p) => ({
            key: p.id,
            cells: [
              <Link key="d" href={`/purchases/${p.id}`} className="whitespace-nowrap text-primary-700 underline-offset-2 hover:underline">
                {formatDate(p.date, { numerals })}
              </Link>,
              p.boughtBy,
              <Link key="m" href={`/purchases/${p.id}`} className="font-medium text-primary-700 underline-offset-2 hover:underline">
                {p.lines.map((l) => l.material).join(", ").slice(0, 120)}
              </Link>,
              <span key="t" className="whitespace-nowrap font-semibold">{formatINR(p.total, { numerals })}</span>,
              <AllocationBadge key="s" state={stateOf(p)} />,
              p.createdByName,
            ],
          }))}
          empty={t("purchases.empty")}
        />
      </Card>
      <Pager page={pg.current} pages={pg.pages} total={total} numerals={numerals} href={(n) => `/purchases?month=${month}&page=${n}`} />
      <p className="text-sm text-ink-muted">{t("purchases.countLine", { count: formatNumber(total, { numerals }) })}</p>
    </div>
  );
}
