import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { MessageCircle, Phone } from "lucide-react";
import { formatDate } from "@/lib/format";
import { whatsappLink } from "@/lib/sahbhojan-rules";
import type { SahbhojanReminders } from "@/lib/sahbhojan";
import { Badge, Card, CardTitle } from "@/components/ui/card";
import { buttonVariants } from "@/components/ui/button";
import { ActionForm } from "@/components/action-form";
import { callLaterAction, declinedAction, servedAction } from "./actions";

type Row = SahbhojanReminders["upcoming"][number];

/** The three reminder lists: meals coming up, meals to close, and follow-up calls. Actions only for the store user. */
export async function RemindersCard({ data, today, canAct, numerals, back }: { data: SahbhojanReminders; today: string; canAct: boolean; numerals: "latin" | "deva"; back: string }) {
  const t = await getTranslations();
  const d = (day: string) => formatDate(day, { numerals });
  const reason = (r: Row) => r.reasonNote || t(`sahbhojan.reasons.${r.reason}`);
  const meal = (r: Row) => t(`sahbhojan.meals.${r.meal}`);
  const empty = !data.upcoming.length && !data.toClose.length && !data.followUps.length;

  const contact = (r: Row, message: string) => (
    <>
      <a href={`tel:+91${r.mobile}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
        <Phone size={14} aria-hidden />
        {t("sahbhojan.call")} {r.mobile}
      </a>
      <a href={whatsappLink(r.mobile, message)} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: "outline", size: "sm" })}>
        <MessageCircle size={14} aria-hidden />
        {t("sahbhojan.whatsapp")}
      </a>
    </>
  );
  const name = (r: Row) => (
    <Link href={`/sahbhojan/${r.id}`} className="font-medium text-primary-800 hover:underline">
      {r.donorName}
    </Link>
  );

  return (
    <Card className="space-y-5">
      <CardTitle>{t("sahbhojan.reminders")}</CardTitle>
      {empty && <p className="text-ink-muted">{t("sahbhojan.noReminders")}</p>}

      {data.followUps.length > 0 && (
        <section className="space-y-3">
          <h3 className="font-semibold text-alert-700">{t("sahbhojan.followUpCalls")}</h3>
          <ul className="space-y-3">
            {data.followUps.map((r) => (
              <li key={r.id} className="space-y-2 rounded-md border border-alert-600/40 bg-alert-50 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  {name(r)}
                  <Badge tone="alert">{r.followUpDate! < today ? t("sahbhojan.overdue", { date: d(r.followUpDate!) }) : t("sahbhojan.dueOn", { date: d(r.followUpDate!) })}</Badge>
                </div>
                <p className="text-sm">{t("sahbhojan.followUpLine", { name: r.donorName, meal: meal(r), date: d(r.date), reason: reason(r) })}</p>
                {r.followUpNote && <p className="text-sm text-ink-muted">{r.followUpNote}</p>}
                <div className="flex flex-wrap gap-2">
                  {contact(r, t("sahbhojan.waFollowUp", { name: r.donorName, date: d(r.date), reason: reason(r) }))}
                  {canAct && (
                    <Link href={`/sahbhojan/new?from=${r.id}`} className={buttonVariants({ size: "sm" })}>
                      {t("sahbhojan.bookAgain")}
                    </Link>
                  )}
                </div>
                {canAct && (
                  <div className="flex flex-wrap gap-2">
                    <ActionForm action={callLaterAction} hidden={{ id: r.id, back }} label={t("sahbhojan.later")} variant="secondary" />
                    <ActionForm action={declinedAction} hidden={{ id: r.id, back }} label={t("sahbhojan.declined")} variant="ghost" />
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {data.upcoming.length > 0 && (
        <section className="space-y-3">
          <h3 className="font-semibold">{t("sahbhojan.upcoming")}</h3>
          <ul className="space-y-3">
            {data.upcoming.map((r) => (
              <li key={r.id} className="space-y-2 rounded-md border border-primary-100 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  {r.date === today && <Badge tone="pending">{t("sahbhojan.today")}</Badge>}
                  <span>{t("sahbhojan.upcomingLine", { date: d(r.date), meal: meal(r), name: r.donorName, reason: reason(r) })}</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {contact(r, t("sahbhojan.waUpcoming", { name: r.donorName, meal: meal(r), date: d(r.date) }))}
                  <Link href={`/sahbhojan/${r.id}`} className={buttonVariants({ variant: "ghost", size: "sm" })}>
                    {t("common.actions")}
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {data.toClose.length > 0 && (
        <section className="space-y-3">
          <h3 className="font-semibold">{t("sahbhojan.toClose")}</h3>
          <ul className="space-y-3">
            {data.toClose.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2 rounded-md border border-primary-100 p-3">
                <span className="grow">
                  {d(r.date)} — {meal(r)}: {name(r)}
                </span>
                {canAct && <ActionForm action={servedAction} hidden={{ id: r.id, back }} label={t("sahbhojan.markServed")} className="contents" />}
                <Link href={`/sahbhojan/${r.id}`} className={buttonVariants({ variant: "ghost", size: "sm" })}>
                  {t("common.actions")}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </Card>
  );
}
