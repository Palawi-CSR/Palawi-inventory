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
import { handlesInventory } from "@/lib/roles";
import { allocationState, DEPARTMENTS, remaining } from "@/lib/transfer-rules";
import { allocations } from "@/lib/transfers";
import { Card, CardTitle, Notice, PageHeader } from "@/components/ui/card";
import { DataTable } from "@/components/ui/table";
import { ActionForm } from "@/components/action-form";
import { AllocationBadge, TransferStatusBadge } from "@/components/transfer-badges";
import { AllocateForm } from "@/components/transfer-forms";
import { deletePurchaseAction } from "../actions";

export async function generateMetadata() {
  const t = await getTranslations("purchases");
  return { title: t("detailTitle") };
}

/** One purchase: what was bought, and each line sent to departments (like a gate donation in Incoming stock). */
export default async function PurchasePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ done?: string }> }) {
  const session = await requireUser();
  if (session.role === "BHANDAR_USER") notFound();
  const { id } = await params;
  const sp = await searchParams;
  const db = tenantDb(session.clientId);
  // Deleted purchases can still be opened (from the audit log or a link), marked deleted.
  const p = await db.purchase.findFirst({ where: { id, deletedAt: undefined } });
  if (!p) notFound();
  const [alloc, transfers] = await Promise.all([allocations(session.clientId, [p.id]), db.transfer.findMany({ where: { purchaseId: id }, orderBy: { sentAt: "asc" } })]);
  const t = await getTranslations();
  const { locale, numerals } = await getFormatPrefs();
  const num = (n: number) => formatNumber(n, { numerals });
  const inr = (n: number) => formatINR(n, { numerals });
  // The store user and the admin both work the central inventory.
  const isStore = handlesInventory(session.role);
  const canSend = isStore && !p.deletedAt;
  const anySent = p.lines.some((_, i) => (alloc.get(`${p.id}:${i}`)?.allocated ?? 0) > 1e-9);
  const canDelete = !p.deletedAt && isStore && p.createdById === session.userId && !anySent;
  const departments = DEPARTMENTS.map((d) => ({ value: d, label: t(`departments.${d}`) }));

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
      <PageHeader title={`${t("purchases.detailTitle")}, ${formatDate(p.date, { numerals })}`} intro={t("purchases.detailIntro")} />
      {sp.done === "saved" && <Notice>{t("purchases.saved")}</Notice>}
      {sp.done === "sent" && <Notice>{t("transfers.sent")}</Notice>}
      {sp.done === "handed" && <Notice>{t("transfers.handedOver")}</Notice>}
      {p.deletedAt && (
        <Notice tone="alert">
          {t("purchases.deletedNotice", { by: p.deletedByName ?? "—", on: formatDateTime(p.deletedAt, { numerals }), reason: p.deleteReason ?? "—" })}
        </Notice>
      )}

      <Card>
        <dl className="grid gap-3 sm:grid-cols-2">
          {row(t("purchases.date"), formatDate(p.date, { numerals }))}
          {row(t("purchases.boughtBy"), p.boughtBy)}
          {row(t("purchases.total"), inr(p.total))}
          {row(t("purchases.enteredBy"), `${p.createdByName}, ${formatDateTime(p.createdAt, { numerals })}`)}
          {p.remarks && row(t("purchases.remarks"), localText(p.remarks, locale))}
        </dl>
      </Card>

      {p.lines.map((l, i) => {
        const a = alloc.get(`${p.id}:${i}`);
        const left = remaining(l.qty, a?.allocated ?? 0);
        const unit = unitLabel(t, l.unit);
        const lineTransfers = transfers.filter((tr) => tr.purchaseLine === i);
        return (
          <Card key={i} className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <CardTitle>{`${num(i + 1)}. ${l.material}`}</CardTitle>
                <p className="text-ink-muted">
                  {t("purchases.lineSummary", { qty: num(l.qty), unit, rate: inr(l.rate), amount: inr(l.amount) })}
                </p>
                <p className="text-ink-muted">{t("incoming.lineSummary", { qty: num(l.qty), unit, sent: num(a?.allocated ?? 0), left: num(left) })}</p>
              </div>
              <AllocationBadge state={allocationState(l.qty, a?.allocated ?? 0)} />
            </div>
            {lineTransfers.length > 0 && (
              <DataTable
                columns={[t("transfers.sentOn"), t("transfers.department"), t("transfers.sentQty"), t("transfers.receivedQty"), t("transfers.statusLabel")]}
                rows={lineTransfers.map((tr) => ({
                  key: tr.id,
                  cells: [
                    <Link key="d" href={`/transfers/${tr.id}`} className="whitespace-nowrap text-primary-700 underline-offset-2 hover:underline">
                      {formatDate(tr.sentAt, { numerals })}
                    </Link>,
                    departmentLabel(t, tr.department, tr.departmentOther),
                    `${num(tr.sentQty)} ${unit}`,
                    tr.receivedQty != null ? `${num(tr.receivedQty)} ${unit}` : "—",
                    <TransferStatusBadge key="s" status={tr.status} />,
                  ],
                }))}
                empty=""
              />
            )}
            {canSend && left > 0 && <AllocateForm source="purchase" gateEntryId={p.id} lineIndex={i} remaining={left} unitLabel={unit} departments={departments} />}
          </Card>
        );
      })}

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
