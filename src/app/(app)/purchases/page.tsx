import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Plus } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { tenantDb } from "@/lib/tenant";
import { formatDate, formatINR, formatNumber } from "@/lib/format";
import { getFormatPrefs } from "@/lib/i18n-helpers";
import { monthRange, validMonth } from "@/lib/ui-data";
import { DEPARTMENTS, isDepartment } from "@/lib/transfer-rules";
import { departmentLabel } from "@/lib/department-label";
import { canRecordPurchase } from "@/lib/purchases";
import { Card, Notice, PageHeader } from "@/components/ui/card";
import { Field, Select } from "@/components/ui/form";
import { Button, buttonVariants } from "@/components/ui/button";
import { DataTable } from "@/components/ui/table";
import { MonthNav, monthLabel } from "@/components/month-nav";
import { Pager, pageParam, paging } from "@/components/pager";

const PAGE_SIZE = 25;

export async function generateMetadata() {
  const t = await getTranslations("purchases");
  return { title: t("title") };
}

/** Purchases month by month: what was bought, for which department, from whom and for how much. */
export default async function PurchasesPage({ searchParams }: { searchParams: Promise<{ month?: string; page?: string; department?: string; denied?: string }> }) {
  const session = await requireUser();
  const sp = await searchParams;
  const month = validMonth(sp.month);
  const department = isDepartment(sp.department) ? sp.department : null;
  const t = await getTranslations();
  const { numerals } = await getFormatPrefs();
  const db = tenantDb(session.clientId);
  const { start, end } = monthRange(month);
  const where = { date: { gte: start, lt: end }, ...(department ? { department } : {}) };
  const [total, sum] = await Promise.all([db.purchase.count({ where }), db.purchase.aggregate({ where, _sum: { total: true } })]);
  const pg = paging(total, pageParam(sp.page), PAGE_SIZE);
  const list = await db.purchase.findMany({ where, orderBy: [{ date: "desc" }, { createdAt: "desc" }], skip: pg.skip, take: pg.take });
  const num = (n: number) => formatNumber(n, { numerals });
  const extra = department ? `&department=${department}` : "";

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

      <div className="flex flex-wrap items-end justify-between gap-3">
        <MonthNav base="/purchases" month={month} label={monthLabel(month, numerals)} extra={extra} />
        <form method="get" className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="month" value={month} />
          <Field id="f-dept" label={t("purchases.department")}>
            <Select id="f-dept" name="department" defaultValue={department ?? ""}>
              <option value="">{t("common.all")}</option>
              {DEPARTMENTS.map((d) => (
                <option key={d} value={d}>
                  {t(`departments.${d}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Button type="submit" variant="outline">
            {t("transfers.filter")}
          </Button>
        </form>
      </div>

      <p className="text-lg">
        {t("purchases.monthTotal")}: <span className="font-bold">{formatINR(sum._sum.total ?? 0, { numerals })}</span>
      </p>

      <Card className="p-0 sm:p-0">
        <DataTable
          columns={[t("purchases.date"), t("purchases.department"), t("purchases.supplier"), t("purchases.billNo"), t("purchases.lines"), t("purchases.total"), t("purchases.enteredBy")]}
          rows={list.map((p) => ({
            key: p.id,
            cells: [
              <Link key="d" href={`/purchases/${p.id}`} className="whitespace-nowrap text-primary-700 underline-offset-2 hover:underline">
                {formatDate(p.date, { numerals })}
              </Link>,
              departmentLabel(t, p.department, p.departmentOther),
              <Link key="s" href={`/purchases/${p.id}`} className="font-medium text-primary-700 underline-offset-2 hover:underline">
                {p.supplier}
              </Link>,
              p.billNo ?? "—",
              p.lines.map((l) => l.material).join(", ").slice(0, 120),
              <span key="t" className="whitespace-nowrap font-semibold">{formatINR(p.total, { numerals })}</span>,
              p.createdByName,
            ],
          }))}
          empty={t("purchases.empty")}
        />
      </Card>
      <Pager page={pg.current} pages={pg.pages} total={total} numerals={numerals} href={(n) => `/purchases?month=${month}${extra}&page=${n}`} />
      <p className="text-sm text-ink-muted">{t("purchases.countLine", { count: num(total) })}</p>
    </div>
  );
}
