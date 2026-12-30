import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { CalendarRange, Plus } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { tenantDb } from "@/lib/tenant";
import { formatNumber } from "@/lib/format";
import { getFormatPrefs } from "@/lib/i18n-helpers";
import { stockRows } from "@/lib/stock-view";
import { CATEGORIES, departmentCategories, MODULES } from "@/lib/modules";
import { departmentOf } from "@/lib/roles";
import { Card, Notice, PageHeader } from "@/components/ui/card";
import { DataTable } from "@/components/ui/table";
import { buttonVariants } from "@/components/ui/button";
import { StockBadge } from "@/components/stock-badge";
import { unitLabel } from "@/lib/units";
import { matchesSearch } from "@/lib/search";
import { SearchForm } from "@/components/search-form";
import { Pager, pageParam, paging } from "@/components/pager";

export async function generateMetadata() {
  return { title: (await getTranslations("stock"))("title") };
}

const PAGE_SIZE = 50;

export default async function StockPage({ searchParams }: { searchParams: Promise<{ category?: string; q?: string; page?: string }> }) {
  const session = await requireUser();
  const t = await getTranslations();
  const { locale, numerals } = await getFormatPrefs();
  const sp = await searchParams;
  const category = CATEGORIES.find((c) => c === sp.category);
  const q = (sp.q ?? "").trim().slice(0, 100);
  if (!session.institutionId) return <Notice tone="alert">{t("home.noInstitution")}</Notice>;
  // The Stock room sees only its own kinds of items (personal, cleaning, utensils…).
  const allowed = departmentCategories(departmentOf(session.role));
  const all = (await stockRows(tenantDb(session.clientId), session.institutionId, locale)).filter((r) => !allowed || allowed.includes(r.category));
  // Search by Marathi or English name (typed or spoken) within the chosen category.
  const rows = all.filter((r) => (!category || r.category === category) && matchesSearch(q, [r.name, r.altName]));
  const cats = [...new Set(all.map((r) => r.category))];
  const n = (v: number) => formatNumber(v, { numerals });
  // Same order as before (category, then item), a page at a time.
  const sorted = rows;
  const pg = paging(sorted.length, pageParam(sp.page), PAGE_SIZE);
  const pageRows = sorted.slice(pg.skip, pg.skip + pg.take);
  const href = (page: number) => `/stock?${new URLSearchParams({ ...(category ? { category } : {}), ...(q ? { q } : {}), page: String(page) })}`;

  return (
    <div className="space-y-6">
      <PageHeader title={t("stock.title")} intro={t("stock.intro")}>
        <div className="flex flex-wrap gap-2">
          {MODULES.purchase.createRoles.includes(session.role) && (
            <Link href="/registers/purchase/new" className={buttonVariants()}>
              <Plus size={18} aria-hidden />
              {t("stock.addPurchase")}
            </Link>
          )}
          {/* The month statement lists every item, so it is not offered to the Stock room. */}
          {!allowed && (
            <Link href="/stock/statement" className={buttonVariants({ variant: "outline" })}>
              <CalendarRange size={18} aria-hidden />
              {t("stock.statement")}
            </Link>
          )}
        </div>
      </PageHeader>
      <SearchForm action="/stock" q={q} keep={{ category }} />
      <nav className="flex flex-wrap gap-1" aria-label={t("stock.category")}>
        {[undefined, ...cats].map((c) => (
          <Link
            key={c ?? "all"}
            href={`/stock?${new URLSearchParams({ ...(c ? { category: c } : {}), ...(q ? { q } : {}) })}`}
            aria-current={c === category ? "page" : undefined}
            className={buttonVariants({ variant: c === category ? "primary" : "outline", size: "sm" })}
          >
            {c ? t(`categories.${c}`) : t("stock.allCategories")}
          </Link>
        ))}
      </nav>
      <Card className="p-0 sm:p-0">
        <DataTable
          empty={q ? t("search.noMatchFor", { q }) : t("common.noRecords")}
          columns={[t("entries.item"), t("stock.balance"), t("stock.reorderLevel"), t("stock.daysLeft"), t("stock.status")]}
          rows={pageRows.map((r) => {
            const unit = unitLabel(t, r.unit);
            return {
              key: r.id,
              cells: [
                <Link key="n" href={`/stock/${r.id}`} className="font-medium text-primary-800 hover:underline">
                  {r.name}
                </Link>,
                <span key="b" className="font-semibold">{`${n(r.balance)} ${unit}`}</span>,
                r.reorderLevel != null ? `${n(r.reorderLevel)} ${unit}` : "—",
                r.daysLeft != null ? n(r.daysLeft) : "—",
                <StockBadge key="s" status={r.status} />,
              ],
            };
          })}
        />
      </Card>
      <Pager page={pg.current} pages={pg.pages} total={sorted.length} numerals={numerals} href={href} />
    </div>
  );
}
