import { getTranslations } from "next-intl/server";
import { requireAdmin } from "@/lib/auth";
import { tenantDb } from "@/lib/tenant";
import { formatDateTime } from "@/lib/format";
import { getFormatPrefs } from "@/lib/i18n-helpers";
import { Card, PageHeader } from "@/components/ui/card";
import { DataTable } from "@/components/ui/table";
import { MonthNav, monthLabel } from "@/components/month-nav";
import { Pager, pageParam, paging } from "@/components/pager";
import { monthRange, validMonth } from "@/lib/ui-data";

export async function generateMetadata() {
  return { title: (await getTranslations("audit"))("title") };
}

const PAGE_SIZE = 50;

function summarise(v: unknown): string {
  if (!v || typeof v !== "object") return "";
  return Object.entries(v as Record<string, unknown>)
    .filter(([, val]) => val !== null && val !== undefined && val !== "")
    .map(([k, val]) => `${k}: ${typeof val === "object" ? JSON.stringify(val) : String(val)}`)
    .join(", ");
}

export default async function AuditPage({ searchParams }: { searchParams: Promise<{ month?: string; page?: string }> }) {
  const session = await requireAdmin();
  const sp = await searchParams;
  const month = validMonth(sp.month);
  const t = await getTranslations();
  const { numerals } = await getFormatPrefs();
  const db = tenantDb(session.clientId);
  const { start, end } = monthRange(month);
  const where = { createdAt: { gte: start, lt: end } };
  const total = await db.auditLog.count({ where });
  const pg = paging(total, pageParam(sp.page), PAGE_SIZE);
  const logs = await db.auditLog.findMany({ where, orderBy: { createdAt: "desc" }, skip: pg.skip, take: pg.take, include: { user: { select: { name: true } } } });
  const label = (ns: string, key: string) => (t.has(`${ns}.${key}`) ? t(`${ns}.${key}`) : key);

  return (
    <div className="space-y-6">
      <PageHeader title={t("audit.title")} intro={t("audit.intro")} />
      <MonthNav base="/audit" month={month} label={monthLabel(month, numerals)} />
      <Card className="p-0 sm:p-0">
        <DataTable
          empty={t("common.noRecords")}
          columns={[t("audit.when"), t("audit.who"), t("audit.action"), t("audit.entity"), t("audit.details")]}
          rows={logs.map((l) => ({
            key: l.id,
            cells: [
              <span key="w" className="whitespace-nowrap text-sm">{formatDateTime(l.createdAt, { numerals })}</span>,
              l.user?.name ?? t("audit.system"),
              label("audit.actions", l.action),
              label("audit.entities", l.entity),
              <span key="d" className="block max-w-md text-sm text-ink-muted">
                {[l.oldValue ? `− ${summarise(l.oldValue)}` : "", l.newValue ? `+ ${summarise(l.newValue)}` : "", l.reason ?? ""]
                  .filter(Boolean)
                  .join(" | ")}
              </span>,
            ],
          }))}
        />
      </Card>
      <Pager page={pg.current} pages={pg.pages} total={total} numerals={numerals} href={(n) => `/audit?month=${month}&page=${n}`} />
    </div>
  );
}
