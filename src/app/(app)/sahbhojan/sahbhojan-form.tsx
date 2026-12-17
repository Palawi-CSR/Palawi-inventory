"use client";

import { useActionState, useState } from "react";
import { useTranslations } from "next-intl";
import { FOLLOW_UPS, SAHBHOJAN_MEALS, SAHBHOJAN_REASONS, followUpDateFor, type FollowUpChoice } from "@/lib/sahbhojan-rules";
import { Button } from "@/components/ui/button";
import { Card, Notice } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { useErrorText } from "@/components/use-error-text";
import { saveSahbhojanAction } from "./actions";

export type SahbhojanValues = {
  id?: string;
  previousId?: string;
  donorName: string;
  mobile: string;
  reason: string;
  reasonNote: string;
  date: string;
  meal: string;
  mealNote: string;
  followUp: FollowUpChoice;
  followUpCustom: string;
  notes: string;
};

export function SahbhojanForm({ initial }: { initial: SahbhojanValues }) {
  const t = useTranslations();
  const errorText = useErrorText();
  const [state, action, pending] = useActionState(saveSahbhojanAction, { ok: false });
  // After a failed submit without JavaScript the page is re-rendered: start from the submitted values.
  const sent = state.values ?? {};
  const [v, setV] = useState<SahbhojanValues>({ ...initial, ...(sent as Partial<SahbhojanValues>) });
  const err = (k: string) => errorText(state.errors?.[k]);
  const set = (k: keyof SahbhojanValues) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setV((s) => ({ ...s, [k]: e.target.value }));
  const callOn = v.date && /^\d{4}-\d{2}-\d{2}$/.test(v.date) ? followUpDateFor(v.date, v.followUp, v.followUpCustom) : null;
  const show = (day: string) => day.split("-").reverse().join("-");

  return (
    <form action={action} className="space-y-6">
      {state.message && !state.ok && <Notice tone="alert">{errorText(state.message)}</Notice>}
      {v.id && <input type="hidden" name="id" value={v.id} />}
      {v.previousId && <input type="hidden" name="previousId" value={v.previousId} />}
      <Card className="grid gap-4 sm:grid-cols-2">
        <Field id="donorName" label={t("sahbhojan.donorName")} error={err("donorName")}>
          <Input id="donorName" name="donorName" required value={v.donorName} onChange={set("donorName")} autoComplete="off" />
        </Field>
        <Field id="mobile" label={t("sahbhojan.mobile")} error={err("mobile")}>
          <Input id="mobile" name="mobile" required inputMode="tel" value={v.mobile} onChange={set("mobile")} autoComplete="off" />
        </Field>
        <Field id="reason" label={t("sahbhojan.reason")} error={err("reason")}>
          <Select id="reason" name="reason" required value={v.reason} onChange={set("reason")}>
            <option value="" />
            {SAHBHOJAN_REASONS.map((r) => (
              <option key={r} value={r}>
                {t(`sahbhojan.reasons.${r}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field id="reasonNote" label={`${t("sahbhojan.reasonNote")} (${t("common.optional")})`} error={err("reasonNote")}>
          <Input id="reasonNote" name="reasonNote" value={v.reasonNote} onChange={set("reasonNote")} placeholder={t("sahbhojan.reasonNoteHint")} />
        </Field>
        <Field id="date" label={t("sahbhojan.date")} error={err("date")}>
          <Input id="date" name="date" type="date" required value={v.date} onChange={set("date")} />
        </Field>
        <Field id="meal" label={t("sahbhojan.meal")} error={err("meal")}>
          <Select id="meal" name="meal" required value={v.meal} onChange={set("meal")}>
            {SAHBHOJAN_MEALS.map((m) => (
              <option key={m} value={m}>
                {t(`sahbhojan.meals.${m}`)}
              </option>
            ))}
          </Select>
        </Field>
        {v.meal === "OTHER" && (
          <Field id="mealNote" label={t("sahbhojan.mealNote")} error={err("mealNote")}>
            <Input id="mealNote" name="mealNote" required maxLength={100} value={v.mealNote} onChange={set("mealNote")} placeholder={t("sahbhojan.mealNoteHint")} />
          </Field>
        )}
        <Field id="followUp" label={t("sahbhojan.followUp")} error={err("followUp")}>
          <Select id="followUp" name="followUp" required value={v.followUp} onChange={set("followUp")}>
            {FOLLOW_UPS.map((f) => (
              <option key={f} value={f}>
                {t(`sahbhojan.followUpChoices.${f}`)}
              </option>
            ))}
          </Select>
          <p className="text-sm text-ink-muted">{callOn ? t("sahbhojan.followUpOn", { date: show(callOn) }) : t("sahbhojan.noFollowUp")}</p>
        </Field>
        {v.followUp === "CUSTOM" && (
          <Field id="followUpCustom" label={t("sahbhojan.followUpCustom")} error={err("followUpCustom")}>
            <Input id="followUpCustom" name="followUpCustom" type="date" required value={v.followUpCustom} onChange={set("followUpCustom")} />
          </Field>
        )}
        <Field id="notes" label={`${t("sahbhojan.notes")} (${t("common.optional")})`} error={err("notes")} className="sm:col-span-2">
          <Textarea id="notes" name="notes" value={v.notes} onChange={set("notes")} />
        </Field>
      </Card>
      <Button type="submit" size="lg" loading={pending} className="w-full sm:w-auto">
        {pending ? t("common.saving") : t("common.save")}
      </Button>
    </form>
  );
}
