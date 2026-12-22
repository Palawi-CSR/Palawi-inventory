import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/auth";
import { recordsBhandar } from "@/lib/roles";
import { tenantDb } from "@/lib/tenant";
import { dateToDay } from "@/lib/entries";
import { PageHeader } from "@/components/ui/card";
import { SahbhojanForm } from "../../sahbhojan-form";

export async function generateMetadata() {
  return { title: (await getTranslations("sahbhojan"))("edit") };
}

export default async function EditSahbhojanPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await requireUser();
  if (!recordsBhandar(session.role)) redirect(`/sahbhojan/${id}`);
  const s = await tenantDb(session.clientId).sahbhojan.findFirst({ where: { id } });
  if (!s) notFound();
  const t = await getTranslations();
  // A follow-up already settled keeps its outcome; the choice shown is only used while the call is still open.
  const followUpDay = s.followUpDate ? dateToDay(s.followUpDate) : "";
  return (
    <div className="space-y-6">
      <PageHeader title={t("sahbhojan.edit")} />
      <SahbhojanForm
        initial={{
          id: s.id,
          donorName: s.donorName,
          mobile: s.mobile,
          reason: s.reason,
          reasonNote: s.reasonNote ?? "",
          date: dateToDay(s.date),
          meal: s.meal,
          mealNote: s.mealNote ?? "",
          followUp: followUpDay ? "CUSTOM" : "NONE",
          followUpCustom: followUpDay,
          notes: s.notes ?? "",
        }}
      />
    </div>
  );
}
