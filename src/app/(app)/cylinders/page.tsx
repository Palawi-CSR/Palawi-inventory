import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { AlertTriangle, Plus } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { recordsBhandar } from "@/lib/roles";
import { tenantDb } from "@/lib/tenant";
import { formatINR, formatNumber } from "@/lib/format";
import { getFormatPrefs } from "@/lib/i18n-helpers";
import { monthRange, validMonth } from "@/lib/ui-data";
import { todayIST } from "@/lib/entry-form";
import { loadCylinders, plainFill } from "@/lib/gas";
import { CYLINDER_STATES, monthSummary, storeStatus } from "@/lib/gas-rules";
import { Badge, Card, CardTitle, Notice, PageHeader } from "@/components/ui/card";
import { buttonVariants } from "@/components/ui/button";
import { MonthNav, monthLabel } from "@/components/month-nav";
import { Pager, pageParam, paging } from "@/components/pager";
import { CylinderCard, FillsTable, STATE_TONE } from "./cylinder-parts";

export async function generateMetadata() {
  return { title: (await getTranslations("gas"))("title") };
}

const PAGE_SIZE = 20;
const DONE = ["filled", "start", "mainEnd", "finish", "undone"] as const;

export default async function CylindersPage({ searchParams }: { searchParams: Promise<{ month?: string; page?: string; done?: string }> }) {
  const session = await requireUser();
  const sp = await searchParams;
  const month = validMonth(sp.month);
  const t = await getTranslations();
  const { numerals } = await getFormatPrefs();
  const db = tenantDb(session.clientId);
  const today = todayIST();
  const canAct = recordsBhandar(session.role);
  const { start, end } = monthRange(month);
  const inst = session.institutionId ? { institutionId: session.institutionId } : {};
  // Fills with anything happening in the month: refilled, put on the stove, weighed or emptied.
  const range = { gte: start, lt: end };
  const monthWhere = { ...inst, OR: [{ filledOn: range }, { startedOn: range }, { mainEndOn: range }, { endedOn: range }] };

  const [cylinders, total] = await Promise.all([loadCylinders(db, session.institutionId), db.gasFill.count({ where: monthWhere })]);
  const pg = paging(total, pageParam(sp.page), PAGE_SIZE);
  const [pageFills, summaryFills] = await Promise.all([
    db.gasFill.findMany({ where: monthWhere, orderBy: [{ filledOn: "desc" }, { createdAt: "desc" }], skip: pg.skip, take: pg.take }),
    db.gasFill.findMany({ where: { ...inst, OR: [{ filledOn: range }, { endedOn: range }] } }),
  ]);
  const tags = new Map(cylinders.map((c) => [c.cylinder.id, c.cylinder.tag]));
  const store = storeStatus(cylinders.map((c) => c.state));
  const sum = monthSummary(summaryFills.map(plainFill), month);
  const n = (v: number) => formatNumber(v, { numerals });
  const kg = (v: number) => t("gas.kg", { kg: n(v) });
  const done = DONE.find((d) => d === sp.done);
  const back = `/cylinders?month=${month}`;

  const tiles = [
    { label: t("gas.sum.refills"), value: n(sum.refills) },
    { label: t("gas.sum.gasFilled"), value: kg(sum.gasFilled) },
    { label: t("gas.sum.amount"), value: sum.amount ? formatINR(sum.amount, { numerals }) : "—" },
    { label: t("gas.sum.emptied"), value: n(sum.emptied) },
    { label: t("gas.sum.gasUsed"), value: kg(sum.gasUsed) },
    { label: t("gas.sum.avgDays"), value: sum.avgDays != null ? t("gas.daysValue", { days: n(sum.avgDays) }) : "—" },
  ];

  return (
    <div className="space-y-6">
      <PageHeader title={t("gas.title")} intro={t("gas.intro")}>
        {canAct && (
          <Link href="/cylinders/new" className={buttonVariants({ size: "lg" })}>
            <Plus size={18} aria-hidden />
            {t("gas.add")}
          </Link>
        )}
      </PageHeader>
      {done && <Notice>{t(`gas.done.${done}`)}</Notice>}
      {!canAct && <Notice>{t("gas.viewOnly")}</Notice>}
      {store.noSpare && (
        <Notice tone="alert">
          <span className="flex items-center gap-2 font-medium">
            <AlertTriangle size={18} aria-hidden />
            {t("gas.noSpare")}
          </span>
        </Notice>
      )}

      {cylinders.length === 0 ? (
        <Card className="space-y-2">
          <p>{t("gas.noCylinders")}</p>
          <p className="text-sm text-ink-muted">{t("gas.tagHowTo")}</p>
        </Card>
      ) : (
        <>
          <ul className="flex flex-wrap gap-2" aria-label={t("gas.status")}>
            {CYLINDER_STATES.map((s) => (
              <li key={s}>
                <Badge tone={STATE_TONE[s]}>
                  {t(`gas.states.${s}`)}: {n(store.count[s])}
                </Badge>
              </li>
            ))}
          </ul>
          <div className="grid gap-4 md:grid-cols-2">
            {cylinders.map((c) => (
              <CylinderCard key={c.cylinder.id} cylinder={c.cylinder} latest={c.latest} state={c.state} canAct={canAct} today={today} numerals={numerals} back={back} />
            ))}
          </div>
          <details className="rounded-card border border-primary-100 bg-white p-4 text-sm">
            <summary className="cursor-pointer font-medium text-primary-800">{t("gas.howTitle")}</summary>
            <ol className="mt-2 list-decimal space-y-1 pl-5 text-ink-muted">
              <li>{t("gas.how1")}</li>
              <li>{t("gas.how2")}</li>
              <li>{t("gas.how3")}</li>
              <li>{t("gas.how4")}</li>
              <li>{t("gas.how5")}</li>
            </ol>
          </details>
        </>
      )}

      <section className="space-y-3">
        <CardTitle>{t("gas.monthTitle")}</CardTitle>
        <MonthNav base="/cylinders" month={month} label={monthLabel(month, numerals)} />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
          {tiles.map((x) => (
            <div key={x.label} className="rounded-card border border-primary-100 bg-white p-4">
              <p className="text-sm text-ink-muted">{x.label}</p>
              <p className="text-xl font-semibold text-primary-800">{x.value}</p>
            </div>
          ))}
        </div>
        <Card className="p-0 sm:p-0">
          <FillsTable fills={pageFills.map(plainFill)} tags={tags} numerals={numerals} />
        </Card>
        <Pager page={pg.current} pages={pg.pages} total={total} numerals={numerals} href={(p) => `/cylinders?month=${month}&page=${p}`} />
      </section>
    </div>
  );
}
