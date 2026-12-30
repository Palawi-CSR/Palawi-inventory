import { getTranslations } from "next-intl/server";
import { FileSpreadsheet } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { tenantDb } from "@/lib/tenant";
import { formatNumber } from "@/lib/format";
import { getFormatPrefs } from "@/lib/i18n-helpers";
import { validMonth } from "@/lib/ui-data";
import { monthlyStatement } from "@/lib/statement";
import { departmentCategories } from "@/lib/modules";
import { departmentOf } from "@/lib/roles";
import { Card, Notice, PageHeader } from "@/components/ui/card";
import { DataTable } from "@/components/ui/table";
import { buttonVariants } from "@/components/ui/button";
import { MonthNav, monthLabel } from "@/components/month-nav";
import { unitLabel } from "@/lib/units";
import { matchesSearch } from "@/lib/search";
import { SearchForm } from "@/components/search-form";
import { Pager, pageParam, paging } from "@/components/pager";

const PAGE_SIZE = 50;

export default async function StatementPage({ searchParams }: { searchParams: Promise<{ month?: string; q?: string; page?: string }> }) {
  const session = await requireUser();
  const sp = await searchParams;
  const month = validMonth(sp.month);
  const q = (sp.q ?? "").trim().slice(0, 100);
  const t = await getTranslations();
  const { locale, numerals } = await getFormatPrefs();
  if (!session.institutionId) return <Notice tone="alert">{t("home.noInstitution")}</Notice>;
  // The Stock room sees only its own kinds of items (personal, cleaning, utensils…).
  const allowed = departmentCategories(departmentOf(session.role));
  const rows = (await monthlyStatement(tenantDb(session.clientId), session.institutionId, month, locale)).filter(
    (r) => (!allowed || allowed.includes(r.category)) && matchesSearch(q, [r.name, r.altName]),
  );
  const n = (v: number) => formatNumber(v, { numerals });
  const pg = paging(rows.length, pageParam(sp.page), PAGE_SIZE);
  const href = (p: number) => `/stock/statement?${new URLSearchParams({ month, ...(q ? { q } : {}), page: String(p) })}`;

  return (
    <div className="space-y-6">
      <PageHeader title={t("stock.statement")} intro={t("stock.intro")}>
        <a href={`/stock/statement/export?month=${month}`} className={buttonVariants({ variant: "outline" })}>
          <FileSpreadsheet size={18} aria-hidden />
          {t("entries.export")}
        </a>
      </PageHeader>
      <MonthNav base="/stock/statement" month={month} label={monthLabel(month, numerals)} />
      <SearchForm action="/stock/statement" q={q} keep={{ month }} />
      <Card className="p-0 sm:p-0">
        <DataTable
          empty={q ? t("search.noMatchFor", { q }) : t("stock.noMovements")}
          columns={[t("entries.item"), t("stock.category"), t("stock.opening"), t("stock.received"), t("stock.consumed"), t("stock.closing")]}
          rows={rows.slice(pg.skip, pg.skip + pg.take).map((r) => ({
            key: r.id,
            cells: [`${r.name} (${unitLabel(t, r.unit)})`, t(`categories.${r.category}`), n(r.opening), n(r.received), n(r.consumed), <strong key="c">{n(r.closing)}</strong>],
          }))}
        />
      </Card>
      <Pager page={pg.current} pages={pg.pages} total={rows.length} numerals={numerals} href={href} />
    </div>
  );
}
