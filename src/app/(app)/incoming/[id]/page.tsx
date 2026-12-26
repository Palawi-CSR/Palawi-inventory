import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ArrowLeft } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { tenantDb } from "@/lib/tenant";
import { formatDate, formatDateTime, formatNumber, localText } from "@/lib/format";
import { getFormatPrefs } from "@/lib/i18n-helpers";
import { unitLabel } from "@/lib/units";
import { gateEnabled, gateEntry } from "@/lib/gate-source";
import { allocations } from "@/lib/transfers";
import { allocationState, DEPARTMENTS, remaining } from "@/lib/transfer-rules";
import { Card, CardTitle, Notice, PageHeader } from "@/components/ui/card";
import { DataTable } from "@/components/ui/table";
import { AllocationBadge, TransferStatusBadge } from "@/components/transfer-badges";
import { AllocateForm } from "@/components/transfer-forms";
import { departmentLabel } from "@/lib/department-label";
import { handlesInventory } from "@/lib/roles";

export async function generateMetadata() {
  const t = await getTranslations("incoming");
  return { title: t("entryTitle") };
}

export default async function IncomingEntryPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ done?: string }> }) {
  const session = await requireUser();
  const { id } = await params;
  const sp = await searchParams;
  if (!(await gateEnabled(session.clientId))) notFound();
  const entry = await gateEntry(id);
  if (!entry) notFound();
  const t = await getTranslations();
  const { locale, numerals } = await getFormatPrefs();
  const db = tenantDb(session.clientId);
  const [alloc, transfers, gateLines] = await Promise.all([
    allocations(session.clientId, [entry.id]),
    db.transfer.findMany({ where: { gateEntryId: entry.id }, orderBy: { sentAt: "asc" } }),
    db.gateLine.findMany({ where: { gateEntryId: entry.id } }),
  ]);
  // The store user and the admin send material on to departments (there is no time limit).
  const canSend = handlesInventory(session.role);
  const departments = DEPARTMENTS.map((d) => ({ value: d, label: t(`departments.${d}`) }));
  const num = (n: number) => formatNumber(n, { numerals });

  return (
    <div className="space-y-6">
      <Link href={`/incoming?month=${entry.day.slice(0, 7)}`} className="inline-flex min-h-11 items-center gap-2 text-primary-700 hover:underline">
        <ArrowLeft size={18} aria-hidden />
        {t("incoming.title")}
      </Link>
      <PageHeader title={`${t("incoming.entryTitle")} ${entry.ref ?? ""}`.trim()} intro={t("incoming.entryIntro")} />
      {sp.done === "sent" && <Notice>{t("transfers.sent")}</Notice>}
      {sp.done === "handed" && <Notice>{t("transfers.handedOver")}</Notice>}

      <Card>
        <dl className="grid gap-3 sm:grid-cols-2">
          <div>
            <dt className="text-sm text-ink-muted">{t("incoming.entryDate")}</dt>
            <dd className="font-medium">{formatDate(entry.day, { numerals })}</dd>
          </div>
          <div>
            <dt className="text-sm text-ink-muted">{t("incoming.gateRef")}</dt>
            <dd className="font-medium">{entry.ref ?? "—"}</dd>
          </div>
          <div>
            <dt className="text-sm text-ink-muted">{t("incoming.donor")}</dt>
            <dd className="font-medium">{entry.donorName ? localText(entry.donorName, locale) : "—"}</dd>
          </div>
          <div>
            <dt className="text-sm text-ink-muted">{t("incoming.savedAt")}</dt>
            <dd className="font-medium">{formatDateTime(entry.createdAt, { numerals })}</dd>
          </div>
          {entry.remark && (
            <div className="sm:col-span-2">
              <dt className="text-sm text-ink-muted">{t("incoming.remark")}</dt>
              <dd>{localText(entry.remark, locale)}</dd>
            </div>
          )}
        </dl>
      </Card>

      {entry.lines.map((l) => {
        const a = alloc.get(`${entry.id}:${l.index}`);
        const left = remaining(l.qty, a?.allocated ?? 0);
        const unit = unitLabel(t, l.unit);
        const lineId = gateLines.find((g) => g.lineIndex === l.index)?.id;
        const lineTransfers = lineId ? transfers.filter((tr) => tr.gateLineId === lineId) : [];
        return (
          <Card key={l.index} className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <CardTitle>{l.material}</CardTitle>
                <p className="text-ink-muted">
                  {t("incoming.lineSummary", { qty: num(l.qty), unit, sent: num(a?.allocated ?? 0), left: num(left) })}
                </p>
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

            {canSend && left > 0 && <AllocateForm gateEntryId={entry.id} lineIndex={l.index} remaining={left} unitLabel={unit} departments={departments} />}
          </Card>
        );
      })}
    </div>
  );
}
