import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ArrowLeft } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { tenantDb } from "@/lib/tenant";
import { formatDate, formatNumber, localName } from "@/lib/format";
import { getFormatPrefs } from "@/lib/i18n-helpers";
import { round } from "@/lib/stock";
import { departmentCategories } from "@/lib/modules";
import { canOpen, departmentOf } from "@/lib/roles";
import { Card, PageHeader } from "@/components/ui/card";
import { DataTable } from "@/components/ui/table";
import { buttonVariants } from "@/components/ui/button";
import { MonthNav, monthLabel } from "@/components/month-nav";
import { Pager, pageParam, paging } from "@/components/pager";
import { monthRange, validMonth } from "@/lib/ui-data";

const PAGE_SIZE = 50;
import { unitLabel } from "@/lib/units";

export default async function ItemLedgerPage({ params, searchParams }: { params: Promise<{ itemId: string }>; searchParams: Promise<{ month?: string; page?: string }> }) {
  const { itemId } = await params;
  const sp = await searchParams;
  const month = validMonth(sp.month);
  const session = await requireUser();
  const db = tenantDb(session.clientId);
  const item = await db.item.findFirst({ where: { id: itemId } });
  // A department sees only its own stock; the admin sees every item.
  const allowed = departmentCategories(departmentOf(session.role));
  if (!item || (allowed && !allowed.includes(item.category))) notFound();
  const t = await getTranslations();
  const { locale, numerals } = await getFormatPrefs();
  // Only the month is read: the stock before it comes as one total (opening), so the page does not grow with years
  // of history. The running balance starts from that opening.
  const { start, end } = monthRange(month);
  const where = { itemId, ...(session.institutionId ? { institutionId: session.institutionId } : {}), status: "APPROVED" as const };
  const [before, moves] = await Promise.all([
    db.stockMovement.groupBy({ by: ["direction"], where: { ...where, date: { lt: start } }, _sum: { qty: true } }),
    db.stockMovement.findMany({ where: { ...where, date: { gte: start, lt: end } }, orderBy: [{ date: "asc" }, { createdAt: "asc" }] }),
  ]);
  let running = round(before.reduce((s, b) => s + (b.direction === "IN" ? 1 : -1) * (b._sum.qty ?? 0), 0));
  const rows = moves.map((m) => {
    running = round(running + (m.direction === "IN" ? m.qty : -m.qty));
    return { m, balance: running };
  });
  const n = (v: number) => formatNumber(v, { numerals });
  // The table shows the month, newest first, a page at a time.
  const inMonth = rows.reverse();
  const pg = paging(inMonth.length, pageParam(sp.page), PAGE_SIZE);
  const shown = inMonth.slice(pg.skip, pg.skip + pg.take);

  return (
    <div className="space-y-6">
      <Link href="/stock" className={buttonVariants({ variant: "ghost", size: "sm" })}>
        <ArrowLeft size={16} aria-hidden />
        {t("stock.title")}
      </Link>
      <PageHeader title={t("stock.ledgerTitle", { item: localName(item, locale) })} />
      <MonthNav base={`/stock/${itemId}`} month={month} label={monthLabel(month, numerals)} />
      <Card className="p-0 sm:p-0">
        <DataTable
          empty={t("stock.noMovements")}
          columns={[t("entries.date"), t("stock.register"), t("stock.type"), t("stock.in"), t("stock.out"), t("stock.runningBalance")]}
          rows={shown.map(({ m, balance }) => ({
            key: m.id,
            cells: [
              formatDate(m.date, { numerals }),
              canOpen(session.role, `/registers/${m.module}/${m.entryId}`) ? (
                <Link key="r" href={`/registers/${m.module}/${m.entryId}`} className="text-primary-800 hover:underline">
                  {t(`modules.${m.module}`)}
                </Link>
              ) : (
                t(`modules.${m.module}`)
              ),
              t(`kinds.${m.type}`),
              m.direction === "IN" ? n(m.qty) : "",
              m.direction === "OUT" ? n(m.qty) : "",
              `${n(balance)} ${unitLabel(t, item.unit)}`,
            ],
          }))}
        />
      </Card>
      <Pager page={pg.current} pages={pg.pages} total={inMonth.length} numerals={numerals} href={(p) => `/stock/${itemId}?month=${month}&page=${p}`} />
    </div>
  );
}
