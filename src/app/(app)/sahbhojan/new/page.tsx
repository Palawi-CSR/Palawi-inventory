import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/auth";
import { recordsBhandar } from "@/lib/roles";
import { tenantDb } from "@/lib/tenant";
import { todayIST } from "@/lib/entry-form";
import { dateToDay } from "@/lib/entries";
import { formatDate } from "@/lib/format";
import { getFormatPrefs } from "@/lib/i18n-helpers";
import { sameDateNextYear } from "@/lib/sahbhojan-rules";
import { Notice, PageHeader } from "@/components/ui/card";
import { SahbhojanForm, type SahbhojanValues } from "../sahbhojan-form";
import { mealLabel } from "@/lib/sahbhojan-rules";

export async function generateMetadata() {
  return { title: (await getTranslations("sahbhojan"))("add") };
}

export default async function NewSahbhojanPage({ searchParams }: { searchParams: Promise<{ from?: string }> }) {
  const session = await requireUser();
  if (!recordsBhandar(session.role)) redirect("/sahbhojan");
  const t = await getTranslations();
  const { numerals } = await getFormatPrefs();
  const today = todayIST();
  const { from } = await searchParams;
  // "Book again" from a follow-up call: same donor, reason and meal, on the same date this year (or the next one).
  const previous = from ? await tenantDb(session.clientId).sahbhojan.findFirst({ where: { id: from } }) : null;
  let date = today;
  if (previous) {
    date = sameDateNextYear(dateToDay(previous.date));
    while (date < today) date = sameDateNextYear(date);
  }
  const initial: SahbhojanValues = {
    previousId: previous?.id,
    donorName: previous?.donorName ?? "",
    mobile: previous?.mobile ?? "",
    reason: previous?.reason ?? "",
    reasonNote: previous?.reasonNote ?? "",
    date,
    meal: previous?.meal ?? "DINNER",
    mealNote: previous?.mealNote ?? "",
    followUp: "YEAR",
    followUpCustom: "",
    notes: "",
  };
  return (
    <div className="space-y-6">
      <PageHeader title={previous ? t("sahbhojan.bookAgain") : t("sahbhojan.add")} />
      {previous && (
        <Notice>
          {t("sahbhojan.lastTime")}: {formatDate(previous.date, { numerals })} — {mealLabel(t, previous)} ({previous.reasonNote || t(`sahbhojan.reasons.${previous.reason}`)})
        </Notice>
      )}
      <SahbhojanForm initial={initial} />
    </div>
  );
}
