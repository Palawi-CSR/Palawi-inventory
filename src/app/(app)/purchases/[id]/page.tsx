import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ArrowLeft } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { tenantDb } from "@/lib/tenant";
import { formatDate, formatDateTime, formatINR, formatNumber, localText } from "@/lib/format";
import { getFormatPrefs } from "@/lib/i18n-helpers";
import { unitLabel } from "@/lib/units";
import { departmentLabel } from "@/lib/department-label";
import { isRecordDepartment } from "@/lib/transfer-rules";
import { syncDepartmentDecisions } from "@/lib/transfers";
import { Card, CardTitle, Notice, PageHeader } from "@/components/ui/card";
import { DataTable } from "@/components/ui/table";
import { ActionForm } from "@/components/action-form";
import { TransferStatusBadge } from "@/components/transfer-badges";
import { deletePurchaseAction } from "../actions";

export async function generateMetadata() {
  const t = await getTranslations("purchases");
  return { title: t("detailTitle") };
}

export default async function PurchasePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ done?: string }> }) {
  const session = await requireUser();
  if (session.role === "BHANDAR_USER") notFound();
  const { id } = await params;
  const sp = await searchParams;
  const db = tenantDb(session.clientId);
  // Deleted purchases can still be opened (from the audit log or a link), marked deleted.
  const p = await db.purchase.findFirst({ where: { id, deletedAt: undefined } });
  if (!p) notFound();
  await syncDepartmentDecisions(session.clientId);
  const transfers = await db.transfer.findMany({ where: { purchaseId: id }, orderBy: { purchaseLine: "asc" } });
  const t = await getTranslations();
  const { locale, numerals } = await getFormatPrefs();
  const num = (n: number) => formatNumber(n, { numerals });
  const inr = (n: number) => formatINR(n, { numerals });
  const dept = departmentLabel(t, p.department, p.departmentOther);
  const taken = !isRecordDepartment(p.department) && transfers.some((tr) => tr.status === "RECEIVED" || tr.status === "PARTIALLY_RECEIVED");
  const canDelete = !p.deletedAt && session.role === "STORE_USER" && p.createdById === session.userId && !taken;

  const row = (label: string, value: React.ReactNode) => (
    <div>
      <dt className="text-sm text-ink-muted">{label}</dt>
      <dd className="font-medium">{value}</dd>
    </div>
  );

  return (
    <div className="space-y-6">
      <Link href={`/purchases?month=${p.date.toISOString().slice(0, 7)}`} className="inline-flex min-h-11 items-center gap-2 text-primary-700 hover:underline">
        <ArrowLeft size={18} aria-hidden />
        {t("purchases.title")}
      </Link>
      <PageHeader title={`${t("purchases.detailTitle")}: ${p.supplier}`} intro={dept} />
      {sp.done === "saved" && <Notice>{isRecordDepartment(p.department) ? t("purchases.savedRecord") : t("purchases.saved")}</Notice>}
      {p.deletedAt && (
        <Notice tone="alert">
          {t("purchases.deletedNotice", { by: p.deletedByName ?? "—", on: formatDateTime(p.deletedAt, { numerals }), reason: p.deleteReason ?? "—" })}
        </Notice>
      )}

      <Card>
        <dl className="grid gap-3 sm:grid-cols-2">
          {row(t("purchases.date"), formatDate(p.date, { numerals }))}
          {row(t("purchases.department"), dept)}
          {row(t("purchases.supplier"), p.supplier)}
          {row(t("purchases.billNo"), p.billNo ?? "—")}
          {row(t("purchases.total"), inr(p.total))}
          {row(t("purchases.enteredBy"), `${p.createdByName}, ${formatDateTime(p.createdAt, { numerals })}`)}
          {p.remarks && row(t("purchases.remarks"), localText(p.remarks, locale))}
        </dl>
      </Card>

      <Card className="space-y-3 p-0 sm:p-0">
        <div className="px-4 pt-4 sm:px-6">
          <CardTitle>{t("purchases.lines")}</CardTitle>
        </div>
        <DataTable
          columns={["#", t("purchases.material"), t("purchases.qty"), t("purchases.rate"), t("purchases.amount"), t("transfers.statusLabel")]}
          rows={p.lines.map((l, i) => {
            const tr = transfers.find((x) => x.purchaseLine === i);
            return {
              key: String(i),
              cells: [
                num(i + 1),
                tr ? (
                  <Link key="m" href={`/transfers/${tr.id}`} className="font-medium text-primary-700 underline-offset-2 hover:underline">
                    {l.material}
                  </Link>
                ) : (
                  l.material
                ),
                <span key="q" className="whitespace-nowrap">{`${num(l.qty)} ${unitLabel(t, l.unit)}`}</span>,
                <span key="r" className="whitespace-nowrap">{inr(l.rate)}</span>,
                <span key="a" className="whitespace-nowrap font-semibold">{inr(l.amount)}</span>,
                tr ? <TransferStatusBadge key="s" status={tr.status} /> : "—",
              ],
            };
          })}
          empty=""
        />
      </Card>

      {canDelete && (
        <Card className="space-y-3">
          <CardTitle>{t("purchases.deleteTitle")}</CardTitle>
          <p className="text-ink-muted">{t("purchases.deleteIntro")}</p>
          <ActionForm action={deletePurchaseAction} hidden={{ id: p.id }} label={t("purchases.delete")} variant="danger" reason={{ name: "reason", label: t("transfers.rejectReason"), required: true }} />
        </Card>
      )}
    </div>
  );
}
