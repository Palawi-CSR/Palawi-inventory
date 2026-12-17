"use client";

import { useActionState, useState } from "react";
import { useTranslations } from "next-intl";
import { CAPACITIES } from "@/lib/gas-rules";
import { OTHER } from "@/lib/modules";
import type { ActionState } from "@/lib/validation";
import { Button } from "@/components/ui/button";
import { Card, Notice } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { useErrorText } from "@/components/use-error-text";

export type CylinderValues = { tag: string; serialNo: string; capacityKg: number | null; emptyWeight: string; notes: string };

/** Add or edit a cylinder: its number (tag), size and usual empty weight. */
export function CylinderForm({ action, initial }: { action: (prev: ActionState, fd: FormData) => Promise<ActionState>; initial: CylinderValues }) {
  const t = useTranslations();
  const errorText = useErrorText();
  const [state, formAction, pending] = useActionState(action, { ok: false });
  const sent = state.values ?? {};
  const known = initial.capacityKg == null || (CAPACITIES as readonly number[]).includes(initial.capacityKg);
  const [capacity, setCapacity] = useState(sent.capacity ?? (initial.capacityKg == null ? "14.2" : known ? String(initial.capacityKg) : OTHER));
  const err = (k: string) => errorText(state.errors?.[k]);
  const opt = (l: string) => `${l} (${t("common.optional")})`;

  return (
    <form action={formAction} className="space-y-6">
      {state.message && !state.ok && <Notice tone="alert">{errorText(state.message)}</Notice>}
      <Card className="grid gap-4 sm:grid-cols-2">
        <Field id="tag" label={t("gas.tag")} hint={t("gas.tagHint")} error={err("tag")}>
          <Input id="tag" name="tag" required maxLength={20} defaultValue={sent.tag ?? initial.tag} voice={false} />
        </Field>
        <Field id="serialNo" label={opt(t("gas.serialNo"))} hint={t("gas.serialNoHint")} error={err("serialNo")}>
          <Input id="serialNo" name="serialNo" maxLength={40} defaultValue={sent.serialNo ?? initial.serialNo} voice={false} />
        </Field>
        <Field id="capacity" label={t("gas.capacity")} error={err("capacity")}>
          <Select id="capacity" name="capacity" value={capacity} onChange={(e) => setCapacity(e.target.value)}>
            {CAPACITIES.map((c) => (
              <option key={c} value={String(c)}>
                {t("gas.capacityKg", { kg: c })}
              </option>
            ))}
            <option value={OTHER}>{t("common.other")}</option>
          </Select>
        </Field>
        {capacity === OTHER && (
          <Field id="capacityOther" label={t("gas.capacityOther")} error={err("capacityOther")}>
            <Input id="capacityOther" name="capacityOther" type="number" inputMode="decimal" min={0} step="any" required defaultValue={sent.capacityOther ?? (known ? "" : String(initial.capacityKg))} />
          </Field>
        )}
        <Field id="emptyWeight" label={opt(t("gas.emptyWeight"))} hint={t("gas.emptyWeightHint")} error={err("emptyWeight")}>
          <Input id="emptyWeight" name="emptyWeight" type="number" inputMode="decimal" min={0} step="0.01" defaultValue={sent.emptyWeight ?? initial.emptyWeight} />
        </Field>
        <Field id="notes" label={opt(t("gas.notes"))} error={err("notes")} className="sm:col-span-2">
          <Textarea id="notes" name="notes" defaultValue={sent.notes ?? initial.notes} />
        </Field>
      </Card>
      <Button type="submit" size="lg" loading={pending} className="w-full sm:w-auto">
        {pending ? t("common.saving") : t("common.save")}
      </Button>
    </form>
  );
}
