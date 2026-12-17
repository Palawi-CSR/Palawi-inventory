import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { FileSpreadsheet, Plus, Printer } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { tenantDb } from "@/lib/tenant";
import { isModuleKey, MODULES } from "@/lib/modules";
import { formatDate, formatNumber, localText } from "@/lib/format";
import { round } from "@/lib/stock";
import { getFormatPrefs } from "@/lib/i18n-helpers";
import { itemNames, monthRange, validMonth } from "@/lib/ui-data";
import { summarise } from "@/lib/entry-view";
import { dateToDay } from "@/lib/entries";
import { Card, Notice, PageHeader } from "@/components/ui/card";
import { buttonVariants } from "@/components/ui/button";
import { StatusBadge } from "@/components/status-badge";
import { DataTable } from "@/components/ui/table";
import { MonthNav, monthLabel } from "@/components/month-nav";
import { Pager, pageParam, paging } from "@/components/pager";

const PAGE_SIZE = 25;

export async function generateMetadata({ params }: { params: Promise<{ module: string }> }) {
  const { module } = await params;
  const t = await getTranslations("modules");
  return { title: isModuleKey(module) ? t(module) : "" };
}

const STATUSES = ["PENDING", "APPROVED", "REJECTED"] as const;

export default async function RegisterPage({
  params,
  searchParams,
}: {
  params: Promise<{ module: string }>;
  searchParams: Promise<{ month?: string; status?: string; done?: string; page?: string }>;
}) {
  const { module } = await params;
  if (!isModuleKey(module)) notFound();
  const cfg = MODULES[module];
  const session = await requireUser();
  const sp = await searchParams;
  const month = validMonth(sp.month);
  const status = STATUSES.find((s) => s === sp.status);
  const t = await getTranslations();
  const { locale, numerals } = await getFormatPrefs();
  const db = tenantDb(session.clientId);
  const { start, end } = monthRange(month);

  const where = {
    module,
    date: { gte: start, lt: end },
    ...(session.institutionId ? { institutionId: session.institutionId } : {}),
    ...(status ? { status } : {}),
  };
  const total = await db.entry.count({ where });
  const pg = paging(total, pageParam(sp.page), PAGE_SIZE);
  const [entries, names, milkMonth] = await Promise.all([
    db.entry.findMany({ where, orderBy: [{ date: "desc" }, { createdAt: "desc" }], skip: pg.skip, take: pg.take }),
    itemNames(db, locale),
    // Milk: the whole month's ordered quantity, whatever page is shown.
    module === "milk" ? db.entry.findMany({ where: { ...where, status: status ?? { not: "REJECTED" } }, select: { date: true, fields: true } }) : null,
  ]);
  const milk = milkMonth
    ? milkMonth.reduce(
        (a, e) => {
          const f = (e.fields ?? {}) as Record<string, unknown>;
          a.qty += Number(f.milkQty ?? 0);
          a.days.add(dateToDay(e.date));
          return a;
        },
        { qty: 0, days: new Set<string>() },
      )
    : null;

  const summaries = new Map(await Promise.all(entries.map(async (e) => [e.id, await summarise(e, names, numerals)] as const)));
  const open = (id: string, content: React.ReactNode) => (
    <Link href={`/registers/${module}/${id}`} className="text-primary-700 underline-offset-2 hover:underline">
      {content}
    </Link>
  );
  const isMilk = module === "milk";
  const columns = [
    t("entries.date"),
    ...(isMilk ? [t("entries.fields.milkQty"), t("entries.fields.dairyName")] : [t("entries.details")]),
    ...(cfg.childCount ? [t("entries.childCount")] : []),
    t("entries.createdBy"),
    t("entries.status"),
  ];
  const rows = entries.map((e) => {
    const f = (e.fields ?? {}) as Record<string, unknown>;
    const date = formatDate(e.date, { numerals });
    return {
      key: e.id,
      cells: [
        open(e.id, <span className="whitespace-nowrap">{date}</span>),
        ...(isMilk
          ? [
              open(e.id, `${formatNumber(round(Number(f.milkQty ?? 0)), { numerals })} ${t("units.l")}`),
              typeof f.dairyName === "string" && f.dairyName ? localText(f.dairyName, locale) : "—",
            ]
          : [open(e.id, summaries.get(e.id))]),
        ...(cfg.childCount ? [e.childCount != null ? formatNumber(e.childCount, { numerals }) : "—"] : []),
        e.createdByName,
        <StatusBadge key="s" status={e.status} />,
      ],
    };
  });
  const canCreate = cfg.createRoles.includes(session.role);
  const q = `month=${month}`;

  return (
    <div className="space-y-6">
      <PageHeader title={t(`modules.${module}`)}>
        <div className="flex flex-wrap gap-2">
          {canCreate && (
            <Link href={`/registers/${module}/new`} className={buttonVariants()}>
              <Plus size={18} aria-hidden />
              {t("entries.new")}
            </Link>
          )}
          <Link href={`/registers/${module}/print?${q}`} className={buttonVariants({ variant: "outline" })}>
            <Printer size={18} aria-hidden />
            {t("entries.print")}
          </Link>
          <a href={`/registers/${module}/export?${q}`} className={buttonVariants({ variant: "outline" })}>
            <FileSpreadsheet size={18} aria-hidden />
            {t("entries.export")}
          </a>
        </div>
      </PageHeader>

      {sp.done === "deleted" && <Notice>{t("entries.deleted")}</Notice>}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <MonthNav base={`/registers/${module}`} month={month} label={monthLabel(month, numerals)} extra={status ? `&status=${status}` : ""} />
        <nav className="flex flex-wrap gap-1" aria-label={t("entries.status")}>
          {[undefined, ...STATUSES].map((s) => (
            <Link
              key={s ?? "all"}
              href={`/registers/${module}?${q}${s ? `&status=${s}` : ""}`}
              aria-current={s === status ? "page" : undefined}
              className={buttonVariants({ variant: s === status ? "primary" : "outline", size: "sm" })}
            >
              {s ? t(`status.${s}`) : t("entries.allStatuses")}
            </Link>
          ))}
        </nav>
      </div>

      {milk && (
        <section aria-label={t("milk.monthTotal")} className="grid grid-cols-2 gap-3">
          <div className="rounded-card border border-primary-100 bg-white p-4">
            <p className="text-sm text-ink-muted">{t("milk.monthTotal")}</p>
            <p className="text-2xl font-semibold text-primary-800">
              {formatNumber(round(milk.qty), { numerals })} {t("units.l")}
            </p>
          </div>
          <div className="rounded-card border border-primary-100 bg-white p-4">
            <p className="text-sm text-ink-muted">{t("milk.daysOrdered")}</p>
            <p className="text-2xl font-semibold text-primary-800">
              {formatNumber(milk.days.size, { numerals })}
              {milk.days.size > 0 && <span className="ml-2 text-base font-normal text-ink-muted">{t("milk.perDay", { qty: formatNumber(round(milk.qty / milk.days.size), { numerals }) })}</span>}
            </p>
          </div>
        </section>
      )}

      <Card className="p-0 sm:p-0">
        <DataTable columns={columns} rows={rows} empty={t("entries.noEntries")} />
      </Card>
      <Pager page={pg.current} pages={pg.pages} total={total} numerals={numerals} href={(n) => `/registers/${module}?${q}${status ? `&status=${status}` : ""}&page=${n}`} />
    </div>
  );
}
