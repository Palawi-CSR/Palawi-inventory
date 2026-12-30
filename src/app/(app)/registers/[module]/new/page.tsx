import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/auth";
import { tenantDb } from "@/lib/tenant";
import { isModuleKey, MEALS, MODULES } from "@/lib/modules";
import { todayIST } from "@/lib/entry-form";
import { getFormatPrefs } from "@/lib/i18n-helpers";
import { PageHeader } from "@/components/ui/card";
import { EntryForm } from "@/components/entry-form";
import { saveEntry } from "../../actions";
import { loadFormData } from "../form-data";

export default async function NewEntryPage({ params, searchParams }: { params: Promise<{ module: string }>; searchParams: Promise<{ item?: string; meal?: string }> }) {
  const { module } = await params;
  if (!isModuleKey(module)) notFound();
  const session = await requireUser();
  if (!MODULES[module].createRoles.includes(session.role)) redirect(`/registers/${module}?denied=1`);
  const t = await getTranslations();
  const { locale } = await getFormatPrefs();
  const data = await loadFormData(tenantDb(session.clientId), module, session.institutionId, locale, session.role);
  // Opened for one item (e.g. "record milk used" on the milk register): start with that item chosen.
  const { item, meal } = await searchParams;
  const today = todayIST();
  // Meal Register opened from one of the four meal buttons: start with that meal chosen.
  const mealChosen = module === "meals" && (MEALS as readonly string[]).includes(meal ?? "") ? meal! : null;
  const withItem = !!item && data.items.some((i) => i.id === item);
  const initial =
    withItem || mealChosen
      ? {
          date: today,
          childCount: "",
          fields: (mealChosen ? { meal: mealChosen } : {}) as Record<string, string>,
          remarks: "",
          lines: withItem
            ? [{ itemId: item!, inQty: "", outQty: "", qty: "", kind: MODULES[module].kinds?.[0] ?? "", source: "purchased", donorName: "", amount: "", expiryDate: "", acknowledged: true, note: "" }]
            : [],
        }
      : undefined;
  const title = mealChosen ? `${t(`modules.${module}`)}: ${t(`entries.fields.${mealChosen}`)}` : t("entries.newTitle", { register: t(`modules.${module}`) });

  return (
    <div className="space-y-6">
      <PageHeader title={title} intro={module === "meals" ? t("entries.mealIntro") : undefined} />
      <EntryForm
        module={module}
        action={saveEntry.bind(null, module, null)}
        items={data.items}
        available={data.available}
        initial={initial}
        suggestions={data.suggestions}
        today={today}
        isAdmin={session.role === "ADMIN"}
        submitLabel={t("common.save")}
      />
    </div>
  );
}
