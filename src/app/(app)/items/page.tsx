import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { CheckCircle2, CircleSlash } from "lucide-react";
import { requireAdmin } from "@/lib/auth";
import { tenantDb } from "@/lib/tenant";
import { formatNumber, localName } from "@/lib/format";
import { getFormatPrefs } from "@/lib/i18n-helpers";
import { Badge, Card, CardTitle, Notice, PageHeader } from "@/components/ui/card";
import { DataTable } from "@/components/ui/table";
import { ActionForm } from "@/components/action-form";
import { ItemForm } from "./item-form";
import { saveItem, toggleItemAction } from "./actions";
import { unitLabel } from "@/lib/units";
import { matchesSearch } from "@/lib/search";
import { SearchForm } from "@/components/search-form";
import { Pager, pageParam, paging } from "@/components/pager";

export async function generateMetadata() {
  return { title: (await getTranslations("items"))("title") };
}

const PAGE_SIZE = 50;

export default async function ItemsPage({ searchParams }: { searchParams: Promise<{ done?: string; q?: string; page?: string }> }) {
  const session = await requireAdmin();
  const t = await getTranslations();
  const { locale, numerals } = await getFormatPrefs();
  const { done, q: rawQ, page } = await searchParams;
  const q = (rawQ ?? "").trim().slice(0, 100);
  const db = tenantDb(session.clientId);
  const order = [{ category: "asc" as const }, { code: "asc" as const }];
  // Search by Marathi name, English name or code (typed or spoken) over the names only; then just the page's items are read.
  const names = await db.item.findMany({ orderBy: order, select: { id: true, nameMr: true, nameEn: true, code: true } });
  const matching = names.filter((i) => matchesSearch(q, [i.nameMr, i.nameEn, i.code]));
  const pg = paging(matching.length, pageParam(page), PAGE_SIZE);
  const pageIds = matching.slice(pg.skip, pg.skip + pg.take).map((i) => i.id);
  const items = pageIds.length ? await db.item.findMany({ where: { id: { in: pageIds } }, orderBy: order }) : [];
  const href = (n: number) => `/items?${new URLSearchParams({ ...(q ? { q } : {}), page: String(n) })}`;

  return (
    <div className="space-y-6">
      <PageHeader title={t("items.title")} />
      {done === "saved" && <Notice>{t("items.saved")}</Notice>}
      <SearchForm action="/items" q={q} />
      <Card className="p-0 sm:p-0">
        <DataTable
          empty={q ? t("search.noMatchFor", { q }) : t("common.noRecords")}
          columns={[t("items.code"), t("items.nameMr"), t("items.category"), t("items.unit"), t("items.reorderLevel"), t("entries.status"), t("common.actions")]}
          rows={items.map((i) => ({
            key: i.id,
            cells: [
              <Link key="c" href={`/items/${i.id}`} className="font-mono text-sm text-primary-800 hover:underline">
                {i.code}
              </Link>,
              <span key="n">
                <span className="block font-medium">{localName(i, locale)}</span>
                <span className="block text-sm text-ink-muted">{localName(i, locale === "mr" ? "en" : "mr")}</span>
              </span>,
              `${t(`categories.${i.category}`)}${i.group ? ` · ${t(`vegGroups.${i.group}`)}` : ""}`,
              unitLabel(t, i.unit),
              i.reorderLevel != null ? formatNumber(i.reorderLevel, { numerals }) : "—",
              i.active ? (
                <Badge key="s" tone="ok" icon={<CheckCircle2 size={14} aria-hidden />}>
                  {t("common.active")}
                </Badge>
              ) : (
                <Badge key="s" tone="neutral" icon={<CircleSlash size={14} aria-hidden />}>
                  {t("common.inactive")}
                </Badge>
              ),
              <ActionForm key="a" action={toggleItemAction} hidden={{ id: i.id }} label={i.active ? t("items.deactivate") : t("items.activate")} variant="outline" />,
            ],
          }))}
        />
      </Card>
      <Pager page={pg.current} pages={pg.pages} total={matching.length} numerals={numerals} href={href} />
      <Card>
        <CardTitle className="mb-4">{t("items.add")}</CardTitle>
        <ItemForm action={saveItem.bind(null, null)} />
      </Card>
    </div>
  );
}
