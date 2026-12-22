import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/auth";
import { recordsBhandar } from "@/lib/roles";
import { tenantDb } from "@/lib/tenant";
import { PageHeader } from "@/components/ui/card";
import { CylinderForm } from "../cylinder-form";
import { saveCylinderAction } from "../actions";

export async function generateMetadata() {
  return { title: (await getTranslations("gas"))("add") };
}

export default async function NewCylinderPage() {
  const session = await requireUser();
  if (!recordsBhandar(session.role)) redirect("/cylinders");
  const t = await getTranslations();
  // Suggest the next free number.
  const tags = (await tenantDb(session.clientId).gasCylinder.findMany({ where: { institutionId: session.institutionId ?? undefined }, select: { tag: true } })).map((c) => c.tag);
  let next = 1;
  while (tags.includes(String(next))) next++;
  return (
    <div className="space-y-6">
      <PageHeader title={t("gas.add")} intro={t("gas.tagHowTo")} />
      <CylinderForm action={saveCylinderAction.bind(null, null)} initial={{ tag: String(next), serialNo: "", capacityKg: null, emptyWeight: "", notes: "" }} />
    </div>
  );
}
