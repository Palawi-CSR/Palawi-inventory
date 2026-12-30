import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { CheckCircle2, FileSpreadsheet, Minus, Plus, Printer } from "lucide-react";
import { mealsRecorded } from "@/lib/meals";
import { todayIST } from "@/lib/entry-form";
import { requireUser } from "@/lib/auth";
import { registerScope } from "@/lib/register-scope";
import { tenantDb } from "@/lib/tenant";
import { isModuleKey, MEALS, MILK_ITEM_CODE, MODULES } from "@/lib/modules";
import { formatDate, formatNumber } from "@/lib/format";
import { round } from "@/lib/stock";
import { getFormatPrefs } from "@/lib/i18n-helpers";
import { itemNames, monthRange, validMonth } from "@/lib/ui-data";
import { summarise } from "@/lib/entry-view";
import { dateToDay, dayToDate, getBalances } from "@/lib/entries";
import { Card, Notice, PageHeader } from "@/components/ui/card";
import { buttonVariants } from "@/components/ui/button";
import { DataTable } from "@/components/ui/table";
import { MonthNav, monthLabel } from "@/components/month-nav";
import { Pager, pageParam, paging } from "@/components/pager";

const PAGE_SIZE = 25;

export async function generateMetadata({ params }: { params: Promise<{ module: string }> }) {
  const { module } = await params;
  const t = await getTranslations("modules");
  return { title: isModuleKey(module) ? t(module) : "" };
}

export default async function RegisterPage({
  params,
  searchParams,
}: {
  params: Promise<{ module: string }>;
  searchParams: Promise<{ month?: string; done?: string; page?: string }>;
}) {
  const { module } = await params;
  if (!isModuleKey(module)) notFound();
  const cfg = MODULES[module];
  const session = await requireUser();
  const sp = await searchParams;
  const month = validMonth(sp.month);
  const t = await getTranslations();
  const { locale, numerals } = await getFormatPrefs();
  const db = tenantDb(session.clientId);
  const { start, end } = monthRange(month);

  const where = {
    module,
    date: { gte: start, lt: end },
    ...(session.institutionId ? { institutionId: session.institutionId } : {}),
    // No approval step any more; entries rejected under the old process are left out.
    status: { not: "REJECTED" as const },
    // The Stock room sees only the stock-ins of its own kinds of items.
    ...(await registerScope(db, module, session.role)),
  };
  const total = await db.entry.count({ where });
  const pg = paging(total, pageParam(sp.page), PAGE_SIZE);
  const [entries, names, milkMonth, milkItem] = await Promise.all([
    db.entry.findMany({ where, orderBy: [{ date: "desc" }, { createdAt: "desc" }], skip: pg.skip, take: pg.take }),
    itemNames(db, locale),
    // Milk: the whole month's ordered quantity, whatever page is shown.
    module === "milk" ? db.entry.findMany({ where, select: { date: true, fields: true } }) : null,
    module === "milk" ? db.item.findFirst({ where: { code: MILK_ITEM_CODE }, select: { id: true } }) : null,
  ]);
  // Milk in stock now: ordered and received from the gate, less what the grain & provisions register says was used.
  const milkLeft =
    milkItem && session.institutionId ? (await getBalances(db, session.institutionId, { itemIds: [milkItem.id] })).get(milkItem.id)?.approved ?? 0 : 0;
  const canRecordUse = MODULES.grain.createRoles.includes(session.role);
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
    ...(isMilk ? [t("entries.fields.milkQty")] : [t("entries.details")]),
    ...(cfg.childCount ? [t("entries.childCount")] : []),
    t("entries.createdBy"),
  ];
  const rows = entries.map((e) => {
    const f = (e.fields ?? {}) as Record<string, unknown>;
    const date = formatDate(e.date, { numerals });
    return {
      key: e.id,
      cells: [
        open(e.id, <span className="whitespace-nowrap">{date}</span>),
        ...(isMilk
          ? [open(e.id, `${formatNumber(round(Number(f.milkQty ?? 0)), { numerals })} ${t("units.l")}`)]
          : [open(e.id, summaries.get(e.id))]),
        ...(cfg.childCount ? [e.childCount != null ? formatNumber(e.childCount, { numerals }) : "—"] : []),
        // Accepted from the gate: say so, so nobody counts it twice.
        f.transferId ? `${e.createdByName} · ${t("milk.fromGate", { ref: String(f.gateRef ?? "") })}` : e.createdByName,
      ],
    };
  });
  const canCreate = cfg.createRoles.includes(session.role);
  const mealsToday =
    module === "meals"
      ? mealsRecorded(
          await db.entry.findMany({
            where: { module, date: dayToDate(todayIST()), status: { not: "REJECTED" }, ...(session.institutionId ? { institutionId: session.institutionId } : {}) },
            select: { fields: true },
          }),
        )
      : null;
  const q = `month=${month}`;

  return (
    <div className="space-y-6">
      <PageHeader title={t(`modules.${module}`)}>
        <div className="flex flex-wrap gap-2">
          {canCreate && module !== "meals" && (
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

      {/* Meal Register: one entry per meal, each with the items used for it. Done today = ticked. */}
      {canCreate && mealsToday && (
        <section aria-label={t("entries.mealButtons")} className="space-y-2">
          <p className="text-ink-muted">{t("entries.mealButtons")}</p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {MEALS.map((m) => {
              const done = mealsToday.has(m);
              return (
                <Link key={m} href={`/registers/meals/new?meal=${m}`} className={`${buttonVariants({ variant: done ? "outline" : "primary", size: "lg" })} justify-center`}>
                  {done ? <CheckCircle2 size={18} aria-hidden /> : <Plus size={18} aria-hidden />}
                  {t(`entries.fields.${m}`)}
                  {done && <span className="sr-only"> — {t("entries.mealDoneToday")}</span>}
                </Link>
              );
            })}
          </div>
        </section>
      )}

      <MonthNav base={`/registers/${module}`} month={month} label={monthLabel(month, numerals)} />

      {milk && (
        <section aria-label={t("milk.monthTotal")} className="grid grid-cols-2 gap-3 lg:grid-cols-3">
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
          <div className="col-span-2 flex flex-col gap-2 rounded-card border border-primary-300 bg-primary-50 p-4 lg:col-span-1">
            <p className="text-sm text-ink-muted">{t("milk.inStock")}</p>
            <p className={`text-2xl font-semibold ${milkLeft < 0 ? "text-alert-700" : "text-primary-800"}`}>
              {formatNumber(round(milkLeft), { numerals })} {t("units.l")}
            </p>
            {canRecordUse && milkItem && (
              <Link href={`/registers/grain/new?item=${milkItem.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
                <Minus size={16} aria-hidden />
                {t("milk.recordUse")}
              </Link>
            )}
          </div>
        </section>
      )}

      <Card className="p-0 sm:p-0">
        <DataTable columns={columns} rows={rows} empty={t("entries.noEntries")} />
      </Card>
      <Pager page={pg.current} pages={pg.pages} total={total} numerals={numerals} href={(n) => `/registers/${module}?${q}&page=${n}`} />
    </div>
  );
}
