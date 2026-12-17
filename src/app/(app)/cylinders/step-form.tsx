"use client";

import { useActionState } from "react";
import type { ActionState } from "@/lib/validation";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/form";
import { useErrorText } from "@/components/use-error-text";

export type StepField = {
  name: string;
  label: string;
  type: "date" | "weight" | "money" | "text";
  defaultValue?: string;
  required?: boolean;
  hint?: string;
  max?: string;
};

/** A small form for one cylinder step (refill, on the stove, weighed, empty): a few fields and one button. */
export function StepForm({
  action,
  hidden,
  fields,
  label,
  variant = "primary",
  idPrefix,
}: {
  action: (prev: ActionState, fd: FormData) => Promise<ActionState>;
  hidden: Record<string, string>;
  fields: StepField[];
  label: string;
  variant?: "primary" | "secondary" | "outline" | "ghost" | "danger";
  idPrefix: string;
}) {
  const [state, formAction, pending] = useActionState(action, { ok: false });
  const errorText = useErrorText();
  const sent = state.ok ? {} : (state.values ?? {});
  const fieldNames = new Set(fields.map((f) => f.name));
  const general = state.message && !state.ok && !Object.keys(state.errors ?? {}).some((k) => fieldNames.has(k));

  return (
    <form action={formAction} className="space-y-3">
      {Object.entries(hidden).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      {general && <Notice tone="alert">{errorText(state.message)}</Notice>}
      {fields.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2">
          {fields.map((f) => {
            const id = `${idPrefix}-${f.name}`;
            return (
              <Field key={f.name} id={id} label={f.label} hint={f.hint} error={errorText(state.errors?.[f.name])}>
                <Input
                  id={id}
                  name={f.name}
                  type={f.type === "date" ? "date" : f.type === "text" ? "text" : "number"}
                  inputMode={f.type === "weight" || f.type === "money" ? "decimal" : undefined}
                  step={f.type === "weight" ? "0.01" : f.type === "money" ? "any" : undefined}
                  min={f.type === "weight" || f.type === "money" ? 0 : undefined}
                  max={f.max}
                  required={f.required}
                  defaultValue={sent[f.name] ?? f.defaultValue}
                  aria-invalid={state.errors?.[f.name] ? true : undefined}
                />
              </Field>
            );
          })}
        </div>
      )}
      <Button type="submit" variant={variant} loading={pending}>
        {label}
      </Button>
    </form>
  );
}
