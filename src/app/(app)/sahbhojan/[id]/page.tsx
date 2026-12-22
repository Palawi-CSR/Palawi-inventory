import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ArrowLeft, MessageCircle, Pencil, Phone } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { recordsBhandar } from "@/lib/roles";
import { tenantDb } from "@/lib/tenant";
import { formatDate, formatDateTime } from "@/lib/format";
import { getFormatPrefs } from "@/lib/i18n-helpers";
import { whatsappLink } from "@/lib/sahbhojan-rules";
import { Badge, Card, CardTitle, Notice, PageHeader } from "@/components/ui/card";
import { DataTable } from "@/components/ui/table";
import { buttonVariants } from "@/components/ui/button";
import { ActionForm } from "@/components/action-form";
import { callLaterAction, cancelAction, declinedAction, servedAction } from "../actions";
import { mealLabel } from "@/lib/sahbhojan-rules";

const STATUS_TONE = { SCHEDULED: "pending", SERVED: "ok", CANCELLED: "alert" } as const;

export default async function SahbhojanDetailPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ done?: string }> }) {
  const { id } = await params;
  const session = await requireUser();
  const db = tenantDb(session.clientId);
  const s = await db.sahbhojan.findFirst({ where: { id } });
  if (!s) notFound();
  const history = await db.sahbhojan.findMany({ where: { institutionId: s.institutionId, mobile: s.mobile }, orderBy: { date: "desc" } });
  const { done } = await searchParams;
  const t = await getTranslations();
  const { numerals } = await getFormatPrefs();
  const canAct = recordsBhandar(session.role);
  const back = `/sahbhojan/${s.id}`;
  const reason = s.reasonNote || t(`sahbhojan.reasons.${s.reason}`);
  const meal = mealLabel(t, s);
  const day = formatDate(s.date, { numerals });
  const doneText: Record<string, string> = {
    saved: t("sahbhojan.saved"),
    updated: t("sahbhojan.updated"),
    served: t("sahbhojan.served"),
    cancelled: t("sahbhojan.cancelled"),
    snoozed: t("sahbhojan.snoozed"),
    closed: t("sahbhojan.closed"),
  };
  const row = (label: string, value: React.ReactNode) => (
    <div>
      <dt className="text-sm text-ink-muted">{label}</dt>
      <dd className="whitespace-pre-line font-medium">{value || "—"}</dd>
    </div>
  );

  return (
    <div className="space-y-6">
      <Link href={`/sahbhojan?month=${s.date.toISOString().slice(0, 7)}`} className={buttonVariants({ variant: "ghost", size: "sm" })}>
        <ArrowLeft size={16} aria-hidden />
        {t("sahbhojan.title")}
      </Link>
      <PageHeader title={s.donorName}>
        <Badge tone={STATUS_TONE[s.status as keyof typeof STATUS_TONE] ?? "neutral"}>{t(`sahbhojan.statuses.${s.status}`)}</Badge>
      </PageHeader>
      {done && doneText[done] && <Notice>{doneText[done]}</Notice>}

      <Card className="space-y-4">
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
          {row(t("sahbhojan.date"), day)}
          {row(t("sahbhojan.meal"), meal)}
          {row(t("sahbhojan.mobile"), s.mobile)}
          {row(t("sahbhojan.reason"), t(`sahbhojan.reasons.${s.reason}`))}
          {s.reasonNote && row(t("sahbhojan.reasonNote"), s.reasonNote)}
          {row(t("sahbhojan.followUp"), s.followUpDate ? `${formatDate(s.followUpDate, { numerals })}${s.followUpStatus ? ` · ${t(`sahbhojan.followUpStatuses.${s.followUpStatus}`)}` : ""}` : t("sahbhojan.noFollowUp"))}
          {s.followUpNote && row(t("sahbhojan.callNote"), s.followUpNote)}
          {row(t("sahbhojan.notes"), s.notes)}
          {row(t("common.createdAt"), `${formatDateTime(s.createdAt, { numerals })} · ${s.createdByName}`)}
        </dl>
        <div className="flex flex-wrap gap-2">
          <a href={`tel:+91${s.mobile}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
            <Phone size={14} aria-hidden />
            {t("sahbhojan.call")}
          </a>
          <a
            href={whatsappLink(
              s.mobile,
              s.status === "SCHEDULED" ? t("sahbhojan.waUpcoming", { name: s.donorName, meal, date: day }) : t("sahbhojan.waFollowUp", { name: s.donorName, date: day, reason }),
            )}
            target="_blank"
            rel="noopener noreferrer"
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            <MessageCircle size={14} aria-hidden />
            {t("sahbhojan.whatsapp")}
          </a>
          {canAct && (
            <Link href={`/sahbhojan/${s.id}/edit`} className={buttonVariants({ variant: "ghost", size: "sm" })}>
              <Pencil size={14} aria-hidden />
              {t("sahbhojan.edit")}
            </Link>
          )}
          {s.previousId && (
            <Link href={`/sahbhojan/${s.previousId}`} className={buttonVariants({ variant: "ghost", size: "sm" })}>
              {t("sahbhojan.previous")}
            </Link>
          )}
          {s.nextId && (
            <Link href={`/sahbhojan/${s.nextId}`} className={buttonVariants({ variant: "ghost", size: "sm" })}>
              {t("sahbhojan.next")}
            </Link>
          )}
        </div>
      </Card>

      {canAct && s.status === "SCHEDULED" && (
        <Card className="space-y-4">
          <CardTitle>{t("common.actions")}</CardTitle>
          <ActionForm action={servedAction} hidden={{ id: s.id, back }} label={t("sahbhojan.markServed")} />
          <ActionForm action={cancelAction} hidden={{ id: s.id, back }} label={t("sahbhojan.markCancelled")} variant="danger" reason={{ name: "reason", label: t("sahbhojan.cancelReason"), required: true }} />
        </Card>
      )}

      {s.followUpStatus === "DUE" && s.status !== "CANCELLED" && (
        <Card className="space-y-3">
          <CardTitle>{t("sahbhojan.followUpCalls")}</CardTitle>
          <p>{t("sahbhojan.followUpLine", { name: s.donorName, meal, date: day, reason })}</p>
          {canAct && (
            <>
              <Link href={`/sahbhojan/new?from=${s.id}`} className={buttonVariants({})}>
                {t("sahbhojan.bookAgain")}
              </Link>
              <ActionForm action={callLaterAction} hidden={{ id: s.id, back }} label={t("sahbhojan.later")} variant="secondary" reason={{ name: "note", label: t("sahbhojan.callNote") }} />
              <ActionForm action={declinedAction} hidden={{ id: s.id, back }} label={t("sahbhojan.declined")} variant="ghost" reason={{ name: "note", label: t("sahbhojan.callNote") }} />
            </>
          )}
        </Card>
      )}

      <section className="space-y-3">
        <CardTitle>{t("sahbhojan.history")}</CardTitle>
        <Card className="p-0 sm:p-0">
          <DataTable
            empty={t("sahbhojan.donorHistoryEmpty")}
            columns={[t("sahbhojan.date"), t("sahbhojan.reason"), t("sahbhojan.meal"), t("sahbhojan.status")]}
            rows={history.map((h) => ({
              key: h.id,
              cells: [
                h.id === s.id ? (
                  <span key="d" className="font-semibold">{formatDate(h.date, { numerals })}</span>
                ) : (
                  <Link key="d" href={`/sahbhojan/${h.id}`} className="font-medium text-primary-800 hover:underline">
                    {formatDate(h.date, { numerals })}
                  </Link>
                ),
                h.reasonNote || t(`sahbhojan.reasons.${h.reason}`),
                mealLabel(t, h),
                t(`sahbhojan.statuses.${h.status}`),
              ],
            }))}
          />
        </Card>
      </section>
    </div>
  );
}
