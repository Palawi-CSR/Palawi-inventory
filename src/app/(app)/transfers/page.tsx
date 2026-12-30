import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/auth";
import { tenantDb } from "@/lib/tenant";
import { formatDate, formatNumber, localText } from "@/lib/format";
import { gateDonors } from "@/lib/gate-source";
import { getFormatPrefs } from "@/lib/i18n-helpers";
import { monthRange, validMonth } from "@/lib/ui-data";
import { unitLabel } from "@/lib/units";
import { DEPARTMENTS, isDepartment, TRANSFER_STATUSES } from "@/lib/transfer-rules";
import { Card, PageHeader } from "@/components/ui/card";
import { Field, Select } from "@/components/ui/form";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/ui/table";
import { MonthNav, monthLabel } from "@/components/month-nav";
import { Pager, pageParam, paging } from "@/components/pager";
import { TransferStatusBadge } from "@/components/transfer-badges";
import { departmentLabel } from "@/lib/department-label";

const PAGE_SIZE = 25;

export async function generateMetadata() {
  const t = await getTranslations("transfers");
  return { title: t("title") };
}

/** Every transfer sent from the incoming gate stock, month by month, with what each department received. */
export default async function TransfersPage({ searchParams }: { searchParams: Promise<{ month?: string; page?: string; department?: string; status?: string }> }) {
  const session = await requireUser();
  const sp = await searchParams;
  const month = validMonth(sp.month);
  const department = isDepartment(sp.department) ? sp.department : null;
  const status = (TRANSFER_STATUSES as readonly string[]).includes(sp.status ?? "") ? sp.status! : null;
  const t = await getTranslations();
  const { locale, numerals } = await getFormatPrefs();
  const db = tenantDb(session.clientId);
  const { start, end } = monthRange(month);

  const where = { sentAt: { gte: start, lt: end }, ...(department ? { department } : {}), ...(status ? { status } : {}) };
  const total = await db.transfer.count({ where });
  const pg = paging(total, pageParam(sp.page), PAGE_SIZE);
  const [list, waiting] = await Promise.all([
    db.transfer.findMany({ where, orderBy: { sentAt: "desc" }, skip: pg.skip, take: pg.take }),
    db.transfer.count({ where: { status: "TRANSFERRED" } }),
  ]);
  const num = (n: number) => formatNumber(n, { numerals });

  // "From": the donor's name for a gate donation, who bought it for a purchase (read once for the whole page).
  const gateIds = list.filter((tr) => !tr.purchaseId && tr.gateEntryId).map((tr) => tr.gateEntryId!);
  const purchaseIds = [...new Set(list.filter((tr) => tr.purchaseId).map((tr) => tr.purchaseId!))];
  const [donors, buyers] = await Promise.all([
    gateDonors(gateIds).catch((e) => {
      console.error("Gate read failed", e);
      return new Map<string, string>();
    }),
    purchaseIds.length ? db.purchase.findMany({ where: { id: { in: purchaseIds }, deletedAt: undefined }, select: { id: true, boughtBy: true } }) : [],
  ]);
  const boughtBy = new Map(buyers.map((p) => [p.id, p.boughtBy]));

  const rows = await Promise.all(
    list.map(async (tr) => {
      const unit = unitLabel(t, tr.unit);
      const short = tr.receivedQty != null && tr.receivedQty < tr.sentQty;
      return {
        key: tr.id,
        cells: [
          <Link key="d" href={`/transfers/${tr.id}`} className="whitespace-nowrap text-primary-700 underline-offset-2 hover:underline">
            {formatDate(tr.sentAt, { numerals })}
          </Link>,
          tr.purchaseId ? (
            <Link key="g" href={`/purchases/${tr.purchaseId}`} className="text-primary-700 underline-offset-2 hover:underline">
              {boughtBy.get(tr.purchaseId) ? t("transfers.boughtByName", { name: localText(boughtBy.get(tr.purchaseId)!, locale) }) : t("transfers.fromPurchase")}
            </Link>
          ) : tr.gateEntryId ? (
            <Link key="g" href={`/incoming/${tr.gateEntryId}`} className="text-primary-700 underline-offset-2 hover:underline">
              {donors.get(tr.gateEntryId) ? localText(donors.get(tr.gateEntryId)!, locale) : tr.gateRef ?? "—"}
            </Link>
          ) : (
            tr.gateRef ?? "—"
          ),
          <Link key="m" href={`/transfers/${tr.id}`} className="font-medium text-primary-700 underline-offset-2 hover:underline">
            {tr.material}
          </Link>,
          departmentLabel(t, tr.department, tr.departmentOther),
          <span key="s" className="whitespace-nowrap">{`${num(tr.sentQty)} ${unit}`}</span>,
          <span key="r" className={short ? "whitespace-nowrap font-semibold text-alert-700" : "whitespace-nowrap"}>
            {tr.receivedQty != null ? `${num(tr.receivedQty)} ${unit}` : "—"}
          </span>,
          tr.receivedAt ? formatDate(tr.receivedAt, { numerals }) : "—",
          <TransferStatusBadge key="st" status={tr.status} />,
        ],
      };
    }),
  );
  const filters = { ...(department ? { department } : {}), ...(status ? { status } : {}) };
  const extra = Object.entries(filters).map(([k, v]) => `&${k}=${v}`).join("");

  return (
    <div className="space-y-6">
      <PageHeader title={t("transfers.title")} intro={t("transfers.intro")}>
        {waiting > 0 && (
          <Link href={`/transfers?month=${month}&status=TRANSFERRED`} className="text-primary-700 underline-offset-2 hover:underline">
            {t("transfers.waiting", { count: num(waiting) })}
          </Link>
        )}
      </PageHeader>

      <div className="flex flex-wrap items-end justify-between gap-3">
        <MonthNav base="/transfers" month={month} label={monthLabel(month, numerals)} extra={extra} />
        <form method="get" className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="month" value={month} />
          <Field id="f-dept" label={t("transfers.department")}>
            <Select id="f-dept" name="department" defaultValue={department ?? ""}>
              <option value="">{t("common.all")}</option>
              {DEPARTMENTS.map((d) => (
                <option key={d} value={d}>
                  {t(`departments.${d}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="f-status" label={t("transfers.statusLabel")}>
            <Select id="f-status" name="status" defaultValue={status ?? ""}>
              <option value="">{t("common.all")}</option>
              {TRANSFER_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(`transfers.status.${s}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Button type="submit" variant="outline">
            {t("transfers.filter")}
          </Button>
        </form>
      </div>

      <Card className="p-0 sm:p-0">
        <DataTable
          columns={[t("transfers.sentOn"), t("transfers.source"), t("incoming.material"), t("transfers.department"), t("transfers.sentQty"), t("transfers.receivedQty"), t("transfers.receivedOn"), t("transfers.statusLabel")]}
          rows={rows}
          empty={t("transfers.empty")}
        />
      </Card>
      <Pager page={pg.current} pages={pg.pages} total={total} numerals={numerals} href={(n) => `/transfers?month=${month}${extra}&page=${n}`} />
    </div>
  );
}
