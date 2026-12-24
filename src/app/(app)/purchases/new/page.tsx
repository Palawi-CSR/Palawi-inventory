import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/auth";
import { tenantDb } from "@/lib/tenant";
import { todayIST } from "@/lib/entry-form";
import { getFormatPrefs } from "@/lib/i18n-helpers";
import { itemNames } from "@/lib/ui-data";
import { UNITS } from "@/lib/modules";
import { unitLabel } from "@/lib/units";
import { canRecordPurchase } from "@/lib/purchases";
import { PageHeader } from "@/components/ui/card";
import { PurchaseForm } from "../purchase-form";

export async function generateMetadata() {
  const t = await getTranslations("purchases");
  return { title: t("newTitle") };
}

export default async function NewPurchasePage() {
  const session = await requireUser();
  if (!canRecordPurchase(session)) redirect("/purchases?denied=1");
  const t = await getTranslations();
  const { locale } = await getFormatPrefs();
  const names = [...new Set([...(await itemNames(tenantDb(session.clientId), locale)).values()].map((i) => i.name))].sort((a, b) => a.localeCompare(b));
  // The unit of each item, by its Marathi and English name, so picking an item sets its unit (cabbage in नग, rice in किलो).
  const items = await tenantDb(session.clientId).item.findMany({ where: { active: true }, select: { nameMr: true, nameEn: true, unit: true } });
  const itemUnits: Record<string, string> = {};
  for (const i of items) {
    for (const n of [i.nameMr, i.nameEn]) {
      const k = n?.trim().toLowerCase();
      if (k && !(k in itemUnits) && (UNITS as readonly string[]).includes(i.unit)) itemUnits[k] = i.unit;
    }
  }
  return (
    <div className="space-y-6">
      <PageHeader title={t("purchases.newTitle")} intro={t("purchases.newIntro")} />
      <PurchaseForm
        units={UNITS.map((u) => ({ value: u, label: unitLabel(t, u) }))}
        itemNames={names}
        itemUnits={itemUnits}
        today={todayIST()}
        defaultBoughtBy={session.name}
      />
    </div>
  );
}
