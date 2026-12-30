import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ArrowLeft } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { tenantDb } from "@/lib/tenant";
import { formatDate, formatDateTime, formatNumber, localName, localText } from "@/lib/format";
import { getFormatPrefs } from "@/lib/i18n-helpers";
import { unitLabel } from "@/lib/units";
import { CATEGORIES, departmentCategories } from "@/lib/modules";
import { Card, CardTitle, Notice, PageHeader } from "@/components/ui/card";
import { ActionForm } from "@/components/action-form";
import { TransferStatusBadge } from "@/components/transfer-badges";
import { ReceiveForm } from "@/components/transfer-forms";
import { rejectAction, resendAction, withdrawAction } from "../actions";
import { decidedInApp, syncDepartmentDecisions } from "@/lib/transfers";

import { canOpen, canReceiveFor, departmentOf, handlesInventory, keepsStock } from "@/lib/roles";
import { gateDonors } from "@/lib/gate-source";
import { isMilkName, milkItemId } from "@/lib/milk";
import { isRecordDepartment, normalizeUnit } from "@/lib/transfer-rules";
import { departmentLabel } from "@/lib/department-label";

export async function generateMetadata() {
  const t = await getTranslations("transfers");
  return { title: t("detailTitle") };
}

export default async function TransferPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ done?: string }> }) {
  const session = await requireUser();
  const { id } = await params;
  const sp = await searchParams;
  const db = tenantDb(session.clientId);
  // Decisions made in the SRP / MedTrack / School applications are picked up before showing the transfer.
  await syncDepartmentDecisions(session.clientId, { transferId: id });
  const tr = await db.transfer.findFirst({ where: { id } });
  // A department user sees only what was sent to their own department.
  const myDepartment = departmentOf(session.role);
  const bhandar = myDepartment !== null;
  if (!tr || (myDepartment && tr.department !== myDepartment)) notFound();
  const t = await getTranslations();
  const { locale, numerals } = await getFormatPrefs();
  const unit = unitLabel(t, tr.unit);
  const num = (n: number) => formatNumber(n, { numerals });
  // SRP, MedTrack and the School approve in their own application; here the store only follows the request.
  const inApp = await decidedInApp(session.clientId, tr.department);
  const waitingInApp = inApp && tr.status === "TRANSFERRED";
  const open = tr.status === "TRANSFERRED" && canReceiveFor(session.role, tr.department) && !inApp;
  // Resend / take back a request: whoever works the central inventory (store user or admin).
  const isStore = handlesInventory(session.role);
  const appName = t(`departments.${tr.department}`);
  const forStock = keepsStock(tr.department);
  // Each department keeps only its own kinds of items: Akshay Bhandar food, the Stock room personal, cleaning, utensils…
  const allowedCategories = departmentCategories(tr.department);

  // Akshay Bhandar / Stock room: the stock items it could go in as, with a guess (same name, or what this material became last time).
  let items: { value: string; label: string; altName: string; unit: string; unitLabel: string }[] | undefined;
  let suggested: string | null = null;
  if (open && forStock) {
    // Milk from the gate goes into the milk stock item; make sure there is one to pick.
    const milkId = tr.department === "AKSHAY_BHANDAR" && isMilkName(tr.material) ? await milkItemId(db, session.clientId) : null;
    const [all, before] = await Promise.all([
      db.item.findMany({ where: { active: true, ...(allowedCategories ? { category: { in: [...allowedCategories] } } : {}) }, orderBy: [{ category: "asc" }, { code: "asc" }] }),
      db.transfer.findFirst({ where: { material: tr.material, itemId: { not: null } }, orderBy: { receivedAt: "desc" }, select: { itemId: true } }),
    ]);
    items = all.map((i) => ({ value: i.id, label: `${localName(i, locale)} (${unitLabel(t, i.unit)})`, altName: localName(i, locale === "mr" ? "en" : "mr"), unit: i.unit, unitLabel: unitLabel(t, i.unit) }));
    const name = tr.material.trim().toLowerCase();
    suggested =
      milkId ??
      (before?.itemId && all.some((i) => i.id === before.itemId) ? before.itemId : null) ??
      all.find((i) => i.nameEn.trim().toLowerCase() === name || i.nameMr.trim().toLowerCase() === name)?.id ??
      null;
  }
  const [item, stockEntry] = await Promise.all([
    tr.itemId ? db.item.findFirst({ where: { id: tr.itemId, deletedAt: undefined } }) : null,
    tr.entryId ? db.entry.findFirst({ where: { id: tr.entryId, deletedAt: undefined }, select: { module: true } }) : null,
  ]);
  const short = tr.receivedQty != null && tr.receivedQty < tr.sentQty;
  // Who it came from: the donor's name (gate), or who bought it (purchase).
  const [donor, purchase] = await Promise.all([
    !tr.purchaseId && tr.gateEntryId
      ? gateDonors([tr.gateEntryId])
          .then((m) => m.get(tr.gateEntryId!) || null)
          .catch(() => null)
      : null,
    tr.purchaseId ? db.purchase.findFirst({ where: { id: tr.purchaseId, deletedAt: undefined }, select: { boughtBy: true } }) : null,
  ]);
  const fromText = tr.purchaseId
    ? purchase?.boughtBy
      ? t("transfers.boughtByName", { name: localText(purchase.boughtBy, locale) })
      : t("transfers.fromPurchase")
    : donor
      ? localText(donor, locale)
      : (tr.gateRef ?? "—");
  // The stock-in entry is opened only by those who may open the register.
  const stockEntryHref = tr.entryId ? `/registers/${stockEntry?.module ?? "purchase"}/${tr.entryId}` : null;

  const row = (label: string, value: React.ReactNode) => (
    <div>
      <dt className="text-sm text-ink-muted">{label}</dt>
      <dd className="font-medium">{value}</dd>
    </div>
  );

  return (
    <div className="space-y-6">
      <Link
        href={bhandar ? "/receive" : `/transfers?month=${tr.sentAt.toISOString().slice(0, 7)}`}
        className="inline-flex min-h-11 items-center gap-2 text-primary-700 hover:underline"
      >
        <ArrowLeft size={18} aria-hidden />
        {bhandar ? t("receive.title") : t("transfers.title")}
      </Link>
      <PageHeader title={`${tr.material} → ${departmentLabel(t, tr.department, tr.departmentOther)}`}>
        <TransferStatusBadge status={tr.status} />
      </PageHeader>
      {sp.done === "received" && <Notice>{t("transfers.receivedDone")}</Notice>}
      {sp.done === "rejected" && <Notice>{t("transfers.rejectedDone")}</Notice>}
      {sp.done === "posted" && <Notice>{t("transfers.postedDone", { app: appName })}</Notice>}
      {sp.done === "withdrawn" && <Notice>{t("transfers.withdrawnDone")}</Notice>}
      {waitingInApp && !tr.externalId && (
        <Notice tone="alert">
          <p className="font-medium">{t("transfers.postFailedNotice", { app: appName })}</p>
          {isStore && <ActionForm action={resendAction} hidden={{ id: tr.id }} label={t("transfers.resend", { app: appName })} />}
        </Notice>
      )}
      {waitingInApp && tr.externalId && <Notice>{t("transfers.waitingInApp", { app: appName })}</Notice>}
      {isRecordDepartment(tr.department) && tr.status === "RECEIVED" && tr.receivedById === tr.sentById && <Notice>{t("transfers.recordedHere")}</Notice>}
      {short && <Notice tone="alert">{t("transfers.shortNotice", { qty: num(tr.sentQty - tr.receivedQty!), unit })}</Notice>}

      <Card>
        <dl className="grid gap-3 sm:grid-cols-2">
          {tr.purchaseId
            ? row(t("transfers.source"), bhandar ? fromText : <Link href={`/purchases/${tr.purchaseId}`} className="text-primary-700 underline-offset-2 hover:underline">{fromText}</Link>)
            : row(t("transfers.source"), bhandar || !tr.gateEntryId ? fromText : <Link href={`/incoming/${tr.gateEntryId}`} className="text-primary-700 underline-offset-2 hover:underline">{fromText}</Link>)}
          {!tr.purchaseId && tr.gateRef && row(t("incoming.gateRef"), tr.gateRef)}
          {row(tr.purchaseId ? t("purchases.date") : t("incoming.entryDate"), formatDate(tr.gateDate, { numerals }))}
          {row(t("transfers.sentQty"), `${num(tr.sentQty)} ${unit}`)}
          {row(t("transfers.receivedQty"), tr.receivedQty != null ? `${num(tr.receivedQty)} ${unit}` : "—")}
          {row(t("transfers.sentBy"), `${tr.sentByName}, ${formatDateTime(tr.sentAt, { numerals })}`)}
          {row(tr.status === "REJECTED" ? t("transfers.rejectedBy") : t("transfers.receivedBy"), tr.receivedByName ? `${tr.receivedByName}, ${formatDateTime(tr.receivedAt!, { numerals })}` : "—")}
          {tr.note && row(t("transfers.note"), localText(tr.note, locale))}
          {tr.receiveNote && row(t("transfers.receiveNote"), localText(tr.receiveNote, locale))}
          {tr.rejectReason && row(t("transfers.rejectReason"), localText(tr.rejectReason, locale))}
          {item && row(t("transfers.stockItem"), localName(item, locale))}
          {tr.externalId &&
            row(
              t("transfers.requestIn", { app: appName }),
              `${tr.externalDb} › ${tr.externalCollection}${tr.externalAt ? `, ${formatDateTime(tr.externalAt, { numerals })}` : ""}`,
            )}
          {stockEntryHref && canOpen(session.role, stockEntryHref) && row(t("transfers.stockEntry"), <Link href={stockEntryHref} className="text-primary-700 underline-offset-2 hover:underline">{t("transfers.openEntry")}</Link>)}
        </dl>
      </Card>

      {open && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card className="space-y-3">
            <CardTitle>{t("transfers.receiveTitle")}</CardTitle>
            <p className="text-ink-muted">{forStock ? t(tr.purchaseId ? "transfers.receiveIntroPurchase" : "transfers.receiveIntroStock", { department: appName }) : t("transfers.receiveIntro")}</p>
            <ReceiveForm
              id={tr.id}
              sentQty={tr.sentQty}
              unit={normalizeUnit(tr.unit)}
              unitLabel={unit}
              items={items}
              suggestedItemId={suggested}
              categories={forStock ? (allowedCategories ?? (CATEGORIES as readonly string[])).map((c) => ({ value: c, label: t(`categories.${c}`) })) : undefined}

            />
          </Card>
          <Card className="space-y-3">
            <CardTitle>{t("transfers.rejectTitle")}</CardTitle>
            <p className="text-ink-muted">{t("transfers.rejectIntro")}</p>
            <ActionForm action={rejectAction} hidden={{ id: tr.id }} label={t("transfers.reject")} variant="danger" reason={{ name: "reason", label: t("transfers.rejectReason"), required: true }} />
          </Card>
        </div>
      )}

      {waitingInApp && isStore && (
        <Card className="space-y-3">
          <CardTitle>{t("transfers.withdrawTitle")}</CardTitle>
          <p className="text-ink-muted">{t("transfers.withdrawIntro", { app: appName })}</p>
          <ActionForm action={withdrawAction} hidden={{ id: tr.id }} label={t("transfers.withdraw")} variant="danger" reason={{ name: "reason", label: t("transfers.rejectReason"), required: true }} />
        </Card>
      )}
    </div>
  );
}
