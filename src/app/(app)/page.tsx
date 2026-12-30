import { Suspense } from "react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import {
  AlertTriangle,
  Apple,
  BookOpen,
  Carrot,
  CheckCircle2,
  Clock,
  HandPlatter,
  Milk,
  DoorOpen,
  PackagePlus,
  Scale,
  Shirt,
  SprayCan,
  UtensilsCrossed,
  Wheat,
} from "lucide-react";
import { requireUser, type Session } from "@/lib/auth";
import { tenantDb } from "@/lib/tenant";
import { formatDate, formatDateTime, formatINR, formatNumber, localText, type AppLocale, type NumeralStyle } from "@/lib/format";
import { getFormatPrefs } from "@/lib/i18n-helpers";
import { dashboardCharts, dashboardData, type DashboardData } from "@/lib/dashboard";
import { inventoryDashboard, type InventoryDashboard } from "@/lib/inventory-dashboard";
import { Badge, Card, CardTitle, Notice } from "@/components/ui/card";
import { StockBadge } from "@/components/stock-badge";
import { ChartCard } from "@/components/chart-card";
import { HeatStrip } from "@/components/heat-strip";
import { Spinner } from "@/components/ui/spinner";
import { todayIST } from "@/lib/entry-form";
import { sahbhojanReminders } from "@/lib/sahbhojan";
import { loadCylinders } from "@/lib/gas";
import { storeStatus } from "@/lib/gas-rules";
import { unitLabel } from "@/lib/units";
import { mealLabel } from "@/lib/sahbhojan-rules";
import { BHANDAR_MODULES, departmentOf } from "@/lib/roles";
import { departmentDashboard, type DepartmentDashboard } from "@/lib/department-dashboard";
import { TransferStatusBadge } from "@/components/transfer-badges";
import { waitingWhere } from "@/lib/transfers";
import { PackageOpen } from "lucide-react";

const CARDS = [
  { key: "grain", href: "/registers/grain", icon: Wheat, daily: true },
  { key: "meals", href: "/registers/meals", icon: UtensilsCrossed, daily: true },
  { key: "milk", href: "/registers/milk", icon: Milk, daily: true },
  { key: "vegetables", href: "/registers/vegetables", icon: Carrot, daily: true },
  { key: "fruit", href: "/registers/fruit", icon: Apple, daily: true },
  { key: "personal", href: "/registers/personal", icon: Shirt },
  { key: "cleaning", href: "/registers/cleaning", icon: SprayCan },
  { key: "utensils", href: "/registers/utensils", icon: BookOpen },
  { key: "gate", href: "/gate", icon: DoorOpen },
  { key: "purchase", href: "/registers/purchase", icon: PackagePlus },
  { key: "adjustment", href: "/registers/adjustment", icon: Scale, adminOnly: true },
] as const;

export default async function HomePage({ searchParams }: { searchParams: Promise<{ denied?: string }> }) {
  const session = await requireUser();
  const t = await getTranslations();
  const { locale, numerals } = await getFormatPrefs();
  const { denied } = await searchParams;
  const isAdmin = session.role === "ADMIN";
  const isBhandar = session.role === "BHANDAR_USER";
  if (!session.institutionId) return <Notice tone="alert">{t("home.noInstitution")}</Notice>;
  const heading = (
    <>
      {denied && <Notice tone="alert">{t("common.denied")}</Notice>}
      <div>
        <h1 className="text-2xl font-semibold text-primary-800">{t("home.welcome", { name: session.name })}</h1>
        <p className="text-ink-muted">{t("home.signedInAs", { role: t(`roles.${session.role}`) })}</p>
      </div>
    </>
  );
  // Stock room, Swagat Kaksha and PHP Office: what was sent to them, and the Stock room's registers and stock.
  const myDepartment = departmentOf(session.role);
  if (myDepartment && !isBhandar) {
    const dd = await departmentDashboard(session.clientId, session.institutionId, myDepartment, locale);
    return (
      <div className="space-y-6">
        {heading}
        <DepartmentOverview dd={dd} numerals={numerals} />
      </div>
    );
  }
  // The store user and the admin work the central inventory: its key figures come first.
  if (!isBhandar) {
    const [inv, d] = await Promise.all([inventoryDashboard(session.clientId), isAdmin ? dashboardData(tenantDb(session.clientId), session, locale) : null]);
    return (
      <div className="space-y-6">
        {heading}
        <InventoryOverview inv={inv} numerals={numerals} locale={locale} />
        {isAdmin && d && <AdminSections d={d} hasGate={inv.hasGate} session={session} locale={locale} numerals={numerals} />}
      </div>
    );
  }

  const d = await dashboardData(tenantDb(session.clientId), session, locale);
  const n = (v: number) => formatNumber(v, { numerals });
  const kpis = [
    { label: t("dashboard.kpi.children"), value: d.kpis.children != null ? n(d.kpis.children) : "—" },
    { label: t("dashboard.kpi.lowStock"), value: n(d.kpis.lowStock), alert: d.kpis.lowStock > 0, href: "/stock" },
    { label: t("dashboard.kpi.meals", { count: n(d.kpis.meals) }), value: `${n(d.kpis.meals)}/${n(4)}`, href: "/registers/meals" },
  ] as { label: string; value: string; alert?: boolean; href?: string }[];

  return (
    <div className="space-y-6">
      {heading}

      <section aria-label={t("dashboard.title")} className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {kpis.map((k) => {
          const body = (
            <>
              <p className="text-sm text-ink-muted">{k.label}</p>
              <p className={`text-2xl font-semibold ${k.alert ? "text-alert-700" : "text-primary-800"}`}>
                {k.alert && <AlertTriangle size={18} aria-hidden className="mr-1 inline align-baseline" />}
                {k.value}
              </p>
            </>
          );
          return k.href ? (
            <Link key={k.label} href={k.href} className="rounded-card border border-primary-100 bg-white p-4 hover:border-primary-300">
              {body}
            </Link>
          ) : (
            <div key={k.label} className="rounded-card border border-primary-100 bg-white p-4">
              {body}
            </div>
          );
        })}
      </section>

      <Suspense fallback={null}>
        <WaitingCard session={session} numerals={numerals} />
      </Suspense>
      <Suspense fallback={null}>
        <GasAlert session={session} />
      </Suspense>
      <Suspense fallback={null}>
        <SahbhojanCard session={session} numerals={numerals} />
      </Suspense>

      <Card>
        <CardTitle>{t("home.registersTitle")}</CardTitle>
        <ul className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {CARDS.filter((c) => (BHANDAR_MODULES as readonly string[]).includes(c.key)).map((c) => {
            const Icon = c.icon;
            const filled = "daily" in c && d.filledToday.includes(c.key);
            return (
              <li key={c.key}>
                <Link href={c.href} className="flex h-full items-start gap-3 rounded-xl border border-primary-100 bg-surface p-3 hover:border-primary-400 hover:bg-primary-50">
                  <Icon aria-hidden className="mt-0.5 shrink-0 text-primary-600" />
                  <div className="min-w-0 space-y-1">
                    <p className="font-medium text-ink">{c.key === "gate" ? t("modules.gate") : t(`modules.${c.key}`)}</p>
                    {"daily" in c &&
                      (filled ? (
                        <Badge tone="ok" icon={<CheckCircle2 size={14} aria-hidden />}>
                          {t("dashboard.filled")}
                        </Badge>
                      ) : (
                        <Badge tone="pending" icon={<Clock size={14} aria-hidden />}>
                          {t("dashboard.missingLabel")}
                        </Badge>
                      ))}
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="space-y-3">
          <CardTitle>{t("dashboard.tasks")}</CardTitle>
          {d.missingToday.length === 0 ? (
            <p className="flex items-center gap-2 text-secondary-800">
              <CheckCircle2 size={18} aria-hidden />
              {t("dashboard.allFilled")}
            </p>
          ) : (
            <>
              <p className="text-sm text-ink-muted">{t("dashboard.missing")}</p>
              <ul className="flex flex-wrap gap-2">
                {d.missingToday.map((m) => (
                  <li key={m}>
                    <Link href={`/registers/${m}/new`} className="inline-flex min-h-11 items-center rounded-xl border border-primary-300 bg-white px-3 text-primary-800 hover:bg-primary-50">
                      + {t(`modules.${m}`)}
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Card>
        <Card className="space-y-3">
          <CardTitle>{t("stock.lowStock")}</CardTitle>
          <LowStockList lowStock={d.lowStock} numerals={numerals} />
        </Card>
      </div>
    </div>
  );
}

async function LowStockList({ lowStock, numerals }: { lowStock: DashboardData["lowStock"]; numerals: NumeralStyle }) {
  const t = await getTranslations();
  if (lowStock.length === 0) return <p className="text-ink-muted">{t("dashboard.noData")}</p>;
  return (
    <ul className="space-y-2">
      {lowStock.map((s) => (
        <li key={s.id} className="flex flex-wrap items-center justify-between gap-2">
          <Link href={`/stock/${s.id}`} className="text-primary-800 hover:underline">
            {s.name}: {formatNumber(s.balance, { numerals })} {unitLabel(t, s.unit)}
          </Link>
          <StockBadge status={s.status} />
        </li>
      ))}
    </ul>
  );
}

type Kpi = { label: string; value: string; sub?: string; alert?: boolean; href?: string };

function KpiTile({ k }: { k: Kpi }) {
  const body = (
    <>
      <p className="text-sm text-ink-muted">{k.label}</p>
      <p className={`text-2xl font-semibold ${k.alert ? "text-alert-700" : "text-primary-800"}`}>
        {k.alert && <AlertTriangle size={18} aria-hidden className="mr-1 inline align-baseline" />}
        {k.value}
      </p>
      {k.sub && <p className="text-sm text-ink-muted">{k.sub}</p>}
    </>
  );
  return k.href ? (
    <Link href={k.href} className="rounded-card border border-primary-100 bg-white p-4 hover:border-primary-300">
      {body}
    </Link>
  ) : (
    <div className="rounded-card border border-primary-100 bg-white p-4">{body}</div>
  );
}

/** Store user and admin: purchases and donations today and this month, and what needs doing in the central inventory. */
async function InventoryOverview({ inv, numerals, locale }: { inv: InventoryDashboard; numerals: NumeralStyle; locale: AppLocale }) {
  const t = await getTranslations();
  const n = (v: number) => formatNumber(v, { numerals });
  const inr = (v: number) => formatINR(v, { numerals });
  const items = (count: number) => t("dashboard.inv.items", { count: n(count) });
  const donationsHref = inv.hasGate ? "/incoming" : "/reports?type=donation";
  const top: Kpi[] = [
    { label: t("dashboard.inv.purchasesToday"), value: n(inv.purchases.today), sub: inr(inv.purchases.todayAmount), href: "/purchases" },
    { label: t("dashboard.inv.purchasesMonth"), value: n(inv.purchases.month), sub: inr(inv.purchases.monthAmount), href: "/purchases" },
    { label: t("dashboard.inv.donationsToday"), value: n(inv.donations.today), sub: items(inv.donations.todayItems), href: donationsHref },
    { label: t("dashboard.inv.donationsMonth"), value: n(inv.donations.month), sub: items(inv.donations.monthItems), href: donationsHref },
  ];
  const work: Kpi[] = [
    ...(inv.hasGate
      ? [
          { label: t("dashboard.inv.toSend"), value: n(inv.toSend), sub: t("dashboard.inv.thisMonth"), href: `/incoming?month=${inv.month}&show=NONE` },
          { label: t("dashboard.inv.waitingDept"), value: n(inv.transfers.waitingDept), href: `/transfers?month=${inv.month}&status=TRANSFERRED` },
          { label: t("dashboard.inv.sentToday"), value: n(inv.transfers.today), sub: t("dashboard.inv.sentMonth", { count: n(inv.transfers.month) }), href: "/transfers" },
          { label: t("dashboard.inv.problems"), value: n(inv.transfers.problems), sub: t("dashboard.inv.thisMonth"), alert: inv.transfers.problems > 0, href: "/notifications" },
        ]
      : []),
  ];
  return (
    <>
      {inv.gateFailed && <Notice tone="alert">{t("incoming.readFailed")}</Notice>}
      <section aria-label={t("dashboard.title")} className="space-y-3">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {top.map((k) => (
            <KpiTile key={k.label} k={k} />
          ))}
        </div>
        {work.length > 0 && (
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {work.map((k) => (
              <KpiTile key={k.label} k={k} />
            ))}
          </div>
        )}
      </section>
      <div className="grid gap-4 lg:grid-cols-2">
        {inv.hasGate && (
          <Card className="space-y-3">
            <CardTitle>{t("dashboard.inv.recentDonations")}</CardTitle>
            {inv.recentDonations.length === 0 ? (
              <p className="text-ink-muted">{t("dashboard.noData")}</p>
            ) : (
              <ul className="space-y-2">
                {inv.recentDonations.map((r) => (
                  <li key={r.id}>
                    <Link href={`/incoming/${r.id}`} className="block rounded-md border border-primary-100 p-2 text-sm hover:bg-primary-50">
                      <span className="font-medium text-primary-800">{r.donor ? localText(r.donor, locale) : "—"}</span>
                      <span className="text-ink-muted"> · {formatDate(r.day, { numerals })}</span>
                      <span className="block truncate text-ink-muted">{r.materials}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}
        <Card className="space-y-3">
          <CardTitle>{t("dashboard.inv.recentPurchases")}</CardTitle>
          {inv.recentPurchases.length === 0 ? (
            <p className="text-ink-muted">{t("dashboard.noData")}</p>
          ) : (
            <ul className="space-y-2">
              {inv.recentPurchases.map((r) => (
                <li key={r.id}>
                  <Link href={`/purchases/${r.id}`} className="block rounded-md border border-primary-100 p-2 text-sm hover:bg-primary-50">
                    <span className="font-medium text-primary-800">{localText(r.boughtBy, locale)}</span>
                    <span className="text-ink-muted">
                      {" "}
                      · {formatDate(r.day, { numerals })} · {inr(r.total)}
                    </span>
                    <span className="block truncate text-ink-muted">{r.materials}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <Link href="/purchases/new" className="inline-flex min-h-11 items-center rounded-xl bg-primary-600 px-4 text-white hover:bg-primary-700">
            + {t("purchases.new")}
          </Link>
        </Card>
      </div>
    </>
  );
}

/**
 * A department user's dashboard: material waiting to be accepted and received this month; for the Stock room also
 * what its registers gave out or used today and this month, quick buttons to record use, and its low stock.
 */
async function DepartmentOverview({ dd, numerals }: { dd: DepartmentDashboard; numerals: NumeralStyle }) {
  const t = await getTranslations();
  const n = (v: number) => formatNumber(v, { numerals });
  const kpis: Kpi[] = [
    { label: t("dashboard.dept.waiting"), value: n(dd.waiting), alert: dd.waiting > 0, href: "/receive" },
    { label: t("dashboard.dept.receivedMonth"), value: n(dd.receivedMonth), href: "/receive?show=done" },
    ...(dd.isStockRoom
      ? [
          { label: t("dashboard.dept.usedToday"), value: n(dd.usedToday), sub: dd.perRegister.map((r) => `${t(`modules.${r.module}`)} ${n(r.today)}`).join(" · ") },
          { label: t("dashboard.dept.usedMonth"), value: n(dd.usedMonth), sub: dd.perRegister.map((r) => `${t(`modules.${r.module}`)} ${n(r.month)}`).join(" · ") },
          { label: t("dashboard.dept.itemsInStock"), value: n(dd.itemsInStock), href: "/stock" },
          { label: t("dashboard.kpi.lowStock"), value: n(dd.lowCount), alert: dd.lowCount > 0, href: "/stock" },
        ]
      : []),
  ];
  return (
    <>
      <section aria-label={t("dashboard.title")} className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        {kpis.map((k) => (
          <KpiTile key={k.label} k={k} />
        ))}
      </section>
      {dd.isStockRoom && (
        <Card className="space-y-3">
          <CardTitle>{t("dashboard.dept.recordUse")}</CardTitle>
          <p className="text-ink-muted">{t("dashboard.dept.recordUseIntro")}</p>
          <ul className="flex flex-wrap gap-2">
            {dd.perRegister.map((r) => (
              <li key={r.module}>
                <Link href={`/registers/${r.module}/new`} className="inline-flex min-h-11 items-center rounded-xl bg-primary-600 px-4 font-medium text-white hover:bg-primary-700">
                  + {t(`modules.${r.module}`)}
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="space-y-3">
          <CardTitle>{t("dashboard.dept.recent")}</CardTitle>
          {dd.recent.length === 0 ? (
            <p className="text-ink-muted">{t("dashboard.noData")}</p>
          ) : (
            <ul className="space-y-2">
              {dd.recent.map((r) => {
                const unit = unitLabel(t, r.unit);
                return (
                  <li key={r.id}>
                    <Link href={`/transfers/${r.id}`} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-primary-100 p-2 text-sm hover:bg-primary-50">
                      <span>
                        <span className="font-medium text-primary-800">{r.material}</span>
                        <span className="text-ink-muted">
                          {" "}
                          · {n(r.receivedQty ?? r.sentQty)} {unit} · {formatDate(r.sentAt, { numerals })}
                        </span>
                      </span>
                      <TransferStatusBadge status={r.status} />
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
        {dd.isStockRoom && (
          <Card className="space-y-3">
            <CardTitle>{t("stock.lowStock")}</CardTitle>
            <LowStockList lowStock={dd.low} numerals={numerals} />
          </Card>
        )}
      </div>
    </>
  );
}

/** Admin: the registers it keeps an eye on (not Akshay Bhandar's), low stock and the charts. */
async function AdminSections({ d, hasGate, session, locale, numerals }: { d: DashboardData; hasGate: boolean; session: Session; locale: AppLocale; numerals: NumeralStyle }) {
  const t = await getTranslations();
  const cards = CARDS.filter((c) => !(BHANDAR_MODULES as readonly string[]).includes(c.key) && !(c.key === "gate" && hasGate));
  return (
    <>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardTitle>{t("home.registersTitle")}</CardTitle>
          <ul className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {cards.map((c) => {
              const Icon = c.icon;
              return (
                <li key={c.key}>
                  <Link href={c.href} className="flex h-full items-start gap-3 rounded-xl border border-primary-100 bg-surface p-3 hover:border-primary-400 hover:bg-primary-50">
                    <Icon aria-hidden className="mt-0.5 shrink-0 text-primary-600" />
                    <p className="font-medium text-ink">{c.key === "gate" ? t("modules.gate") : t(`modules.${c.key}`)}</p>
                  </Link>
                </li>
              );
            })}
          </ul>
        </Card>
        <Card className="space-y-3">
          <CardTitle>
            {t("stock.lowStock")} ({formatNumber(d.kpis.lowStock, { numerals })})
          </CardTitle>
          <LowStockList lowStock={d.lowStock} numerals={numerals} />
        </Card>
      </div>
      <Suspense fallback={<Spinner label={t("common.loading")} />}>
        <Charts session={session} locale={locale} numerals={numerals} />
      </Suspense>
    </>
  );
}

/** Admin charts: streamed in after the KPIs, so the top of the page shows straight away. */
async function Charts({ session, locale, numerals }: { session: Session; locale: AppLocale; numerals: NumeralStyle }) {
  const t = await getTranslations();
  const c = await dashboardCharts(tenantDb(session.clientId), session, locale);
  const n = (v: number) => formatNumber(v, { numerals });
  const short = (day: string) => formatDate(new Date(`${day}T00:00:00Z`), { numerals }).slice(0, 5);
  const month = (m: string) => `${m.slice(5, 7)}/${m.slice(2, 4)}`;
  const chartLabels = { table: t("dashboard.table"), chart: t("dashboard.chart"), csv: t("dashboard.csv"), noData: t("dashboard.noData"), item: t("entries.item") };

  return (
    <section aria-label={t("dashboard.title")} className="grid gap-4 lg:grid-cols-2">
      <ChartCard
        title={t("dashboard.charts.stockLevels")}
        kind="hbar"
        labels={chartLabels}
        alertLabel={t("stockStatus.low")}
        series={[
          { key: "balance", label: t("stock.balance") },
          { key: "reorder", label: t("stock.reorderLevel") },
        ]}
        rows={c.stockLevels.map((s) => ({ label: s.name, balance: s.balance, reorder: s.reorder, alert: s.alert }))}
      />
      <ChartCard
        title={t("dashboard.charts.daysLeft")}
        kind="hbar"
        labels={chartLabels}
        alertLabel={t("stockStatus.low")}
        series={[{ key: "days", label: t("stock.daysLeft") }]}
        rows={c.daysLeft.map((s) => ({ label: s.name, days: s.days, alert: s.alert }))}
      />
      <ChartCard
        title={t("dashboard.charts.inOut")}
        kind="bar"
        unit={t("units.kg")}
        labels={chartLabels}
        series={[
          { key: "in", label: t("stock.in") },
          { key: "out", label: t("stock.out") },
        ]}
        rows={c.inOut.map((w) => ({ label: short(w.week), in: w.in, out: w.out }))}
      />
      <ChartCard
        title={t("dashboard.charts.visitorsMonthly")}
        kind="line"
        labels={chartLabels}
        series={[{ key: "count", label: t("gate.visitCount") }]}
        rows={c.visitsMonthly.map((v) => ({ label: month(v.month), count: v.count }))}
      />
      <ChartCard
        title={t("dashboard.charts.purposes")}
        kind="hbar"
        labels={chartLabels}
        series={[{ key: "count", label: t("gate.visitCount") }]}
        rows={c.purposes.map((p) => ({
          label: p.purpose === "NONE" ? "—" : p.purpose === "OTHER_REST" ? t("gate.purposes.OTHER") + " +" : t(`gate.purposes.${p.purpose}`),
          count: p.count,
        }))}
      />
      <ChartCard
        title={t("dashboard.charts.newRepeat")}
        kind="bar"
        labels={chartLabels}
        series={[{ key: "count", label: t("gate.visitors") }]}
        rows={[
          { label: t("dashboard.newVisitors"), count: c.newRepeat.new },
          { label: t("dashboard.repeatVisitors"), count: c.newRepeat.repeat },
        ]}
      />
      <HeatStrip
        title={t("dashboard.charts.weekday")}
        cells={(() => {
          const names = t("dashboard.weekdays").split(",");
          const max = Math.max(1, ...c.weekday);
          return c.weekday.map((v, i) => ({ key: String(i), label: names[i], value: n(v), level: Math.round((v / max) * 5), title: `${names[i]}: ${v}` }));
        })()}
      />
      <ChartCard
        title={t("dashboard.charts.donationTypes")}
        kind="hbar"
        labels={chartLabels}
        series={[{ key: "count", label: t("donations.title") }]}
        rows={c.donationTypes.map((x) => ({ label: t(`donations.types.${x.type}`), count: x.count }))}
      />
      <ChartCard
        title={t("donations.title")}
        kind="bar"
        labels={chartLabels}
        series={[{ key: "count", label: t("donations.title") }]}
        rows={c.donationsMonthly.map((x) => ({ label: month(x.month), count: x.count }))}
      />
      <Card className="space-y-2 p-4 sm:p-5">
        <h3 className="font-semibold text-primary-800">{t("dashboard.recent")}</h3>
        <ul className="space-y-1 text-sm">
          {c.recent.map((r) => (
            <li key={r.id} className="flex flex-wrap gap-x-2">
              <span className="text-ink-muted">{formatDateTime(r.at, { numerals })}</span>
              <span>{r.who ?? t("audit.system")}</span>
              <span>
                {t.has(`audit.actions.${r.action}`) ? t(`audit.actions.${r.action}`) : r.action} · {t.has(`audit.entities.${r.entity}`) ? t(`audit.entities.${r.entity}`) : r.entity}
              </span>
            </li>
          ))}
        </ul>
        <Link href="/audit" className="text-sm text-primary-800 hover:underline">
          {t("nav.audit")} →
        </Link>
      </Card>
    </section>
  );
}

/** Sahbhojan reminders at a glance: follow-up calls first (they bring the next meal), then upcoming meals. */
async function SahbhojanCard({ session, numerals }: { session: Session; numerals: NumeralStyle }) {
  const t = await getTranslations();
  const today = todayIST();
  const r = await sahbhojanReminders(tenantDb(session.clientId), session.institutionId, today);
  if (!r.upcoming.length && !r.followUps.length && !r.toClose.length) return null;
  const n = (v: number) => formatNumber(v, { numerals });
  const lines = [
    ...r.followUps.map((x) => ({ id: x.id, alert: true, text: t("sahbhojan.followUpLine", { name: x.donorName, meal: mealLabel(t, x), date: formatDate(x.date, { numerals }), reason: x.reasonNote || t(`sahbhojan.reasons.${x.reason}`) }) })),
    ...r.upcoming.map((x) => ({ id: x.id, alert: false, text: t("sahbhojan.upcomingLine", { date: formatDate(x.date, { numerals }), meal: mealLabel(t, x), name: x.donorName, reason: x.reasonNote || t(`sahbhojan.reasons.${x.reason}`) }) })),
  ].slice(0, 5);
  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2">
          <HandPlatter size={20} aria-hidden />
          {t("sahbhojan.dashboardTitle")}
        </CardTitle>
        <Link href="/sahbhojan" className="text-sm font-medium text-primary-800 hover:underline">
          {t("sahbhojan.dashboardCount", { upcoming: n(r.upcoming.length), calls: n(r.followUps.length), close: n(r.toClose.length) })}
        </Link>
      </div>
      <ul className="space-y-2">
        {lines.map((l) => (
          <li key={`${l.alert}-${l.id}`}>
            <Link href={`/sahbhojan/${l.id}`} className={`block rounded-md border p-2 text-sm hover:bg-primary-50 ${l.alert ? "border-alert-600/40 text-alert-700" : "border-primary-100"}`}>
              {l.alert && <AlertTriangle size={14} aria-hidden className="mr-1 inline align-baseline" />}
              {l.text}
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Akshay Bhandar user: material the store has sent that is waiting to be accepted. */
async function WaitingCard({ session, numerals }: { session: Session; numerals: NumeralStyle }) {
  const waiting = await tenantDb(session.clientId).transfer.count({ where: waitingWhere("AKSHAY_BHANDAR") });
  if (!waiting) return null;
  const t = await getTranslations();
  return (
    <Link href="/receive" className="flex items-center gap-3 rounded-card border border-primary-300 bg-primary-50 p-4 font-medium text-primary-800 hover:border-primary-500">
      <PackageOpen size={22} aria-hidden className="shrink-0 text-primary-600" />
      <span className="flex-1">{t("receive.dashboard", { count: formatNumber(waiting, { numerals }) })}</span>
      <span aria-hidden>→</span>
    </Link>
  );
}

/** Red alert when no full gas cylinder is waiting in store (time to order a refill). */
async function GasAlert({ session }: { session: Session }) {
  const cylinders = await loadCylinders(tenantDb(session.clientId), session.institutionId);
  if (!storeStatus(cylinders.map((c) => c.state)).noSpare) return null;
  const t = await getTranslations();
  return (
    <Link href="/cylinders" className="flex items-center gap-2 rounded-card border border-alert-600 bg-alert-50 p-4 font-medium text-alert-700 hover:underline">
      <AlertTriangle size={18} aria-hidden />
      {t("gas.noSpare")}
    </Link>
  );
}
