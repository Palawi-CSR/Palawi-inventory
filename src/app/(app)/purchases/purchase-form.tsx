"use client";

import { useActionState, useState } from "react";
import { useTranslations } from "next-intl";
import { Plus, Trash2 } from "lucide-react";
import type { ActionState } from "@/lib/validation";
import { formatINR } from "@/lib/format";
import { unitRate } from "@/lib/transfer-rules";
import { Button } from "@/components/ui/button";
import { Card, CardTitle, Notice } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { useErrorText } from "@/components/use-error-text";
import { createPurchaseAction } from "./actions";

type Option = { value: string; label: string };
type Row = { key: number; material: string; qty: string; unit: string; amount: string };

const toNum = (s: string) => (s.trim() === "" ? NaN : Number(s.replace(/,/g, "")));

/** A purchase: the day, who bought, and each thing bought with its quantity and the total price paid. Sent to departments later. */
export function PurchaseForm({
  units,
  itemNames,
  itemUnits,
  today,
  defaultBoughtBy,
}: {
  units: Option[];
  itemNames: string[];
  /** Lower-case item name (Marathi or English) → its stock unit. */
  itemUnits: Record<string, string>;
  today: string;
  defaultBoughtBy: string;
}) {
  const t = useTranslations();
  const errorText = useErrorText();
  const [state, action, pending] = useActionState<ActionState, FormData>(createPurchaseAction, { ok: false });
  const [date, setDate] = useState(today);
  const [boughtBy, setBoughtBy] = useState(defaultBoughtBy);
  const [rows, setRows] = useState<Row[]>([{ key: 0, material: "", qty: "", unit: "kg", amount: "" }]);
  const [nextKey, setNextKey] = useState(1);
  const err = (k: string) => errorText(state.errors?.[k]);

  const set = (key: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const add = () => {
    setRows((rs) => [...rs, { key: nextKey, material: "", qty: "", unit: rs[rs.length - 1]?.unit ?? "kg", amount: "" }]);
    setNextKey((k) => k + 1);
  };
  const remove = (key: number) => setRows((rs) => (rs.length > 1 ? rs.filter((r) => r.key !== key) : rs));
  const amountOf = (r: Row) => {
    const a = toNum(r.amount);
    return Number.isFinite(a) && a > 0 ? a : null;
  };
  const unitLabel = (u: string) => units.find((o) => o.value === u)?.label ?? u;
  const total = rows.reduce((s, r) => s + (amountOf(r) ?? 0), 0);
  return (
    <form action={action} className="space-y-6" noValidate={false}>
      {state.message && (
        <Notice tone="alert">
          <p>{errorText(state.message)}</p>
        </Notice>
      )}

      <Card className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="p-date" label={t("purchases.date")} error={err("date")}>
            <Input id="p-date" name="date" type="date" max={today} value={date} onChange={(e) => setDate(e.target.value)} required />
          </Field>
          <Field id="p-by" label={t("purchases.boughtBy")} hint={t("purchases.boughtByHint")} error={err("boughtBy")}>
            <Input id="p-by" name="boughtBy" maxLength={120} required value={boughtBy} onChange={(e) => setBoughtBy(e.target.value)} voice />
          </Field>
        </div>
      </Card>

      <Card className="space-y-4">
        <CardTitle>{t("purchases.lines")}</CardTitle>
        <p className="text-ink-muted">{t("purchases.linesHint")}</p>
        <datalist id="p-items">
          {itemNames.map((n) => (
            <option key={n} value={n} />
          ))}
        </datalist>
        <ol className="space-y-4">
          {rows.map((r, i) => {
            const amount = amountOf(r);
            const q = toNum(r.qty);
            const perUnit = amount != null && Number.isFinite(q) && q > 0 ? unitRate(amount, q) : null;
            const id = `p-l${r.key}`;
            const lineError = err(`lines.${i}`);
            return (
              <li key={r.key} className="rounded-xl border border-primary-100 p-3">
                <div className="grid gap-3 sm:grid-cols-[minmax(10rem,2fr)_7rem_8rem_9rem_auto] sm:items-end">
                  <Field id={`${id}-m`} label={`${i + 1}. ${t("purchases.material")}`}>
                    <Input id={`${id}-m`} name="material" list="p-items" maxLength={200} value={r.material} onChange={(e) => {
                        // A known item brings its own unit (e.g. कोबी → नग); the unit can still be changed after.
                        const known = itemUnits[e.target.value.trim().toLowerCase()];
                        set(r.key, known ? { material: e.target.value, unit: known } : { material: e.target.value });
                      }} required voice />
                  </Field>
                  <Field id={`${id}-q`} label={t("purchases.qty")}>
                    <Input id={`${id}-q`} name="qty" type="number" inputMode="decimal" step="any" min="0" value={r.qty} onChange={(e) => set(r.key, { qty: e.target.value })} required />
                  </Field>
                  <Field id={`${id}-u`} label={t("purchases.unit")}>
                    <Select id={`${id}-u`} name="unit" value={r.unit} onChange={(e) => set(r.key, { unit: e.target.value })} required>
                      {units.map((u) => (
                        <option key={u.value} value={u.value}>
                          {u.label}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field id={`${id}-a`} label={t("purchases.totalPrice")}>
                    <Input id={`${id}-a`} name="amount" type="number" inputMode="decimal" step="any" min="0" value={r.amount} onChange={(e) => set(r.key, { amount: e.target.value })} required />
                  </Field>
                  <Button type="button" variant="ghost" size="sm" onClick={() => remove(r.key)} disabled={rows.length === 1} aria-label={t("purchases.removeLine", { n: i + 1 })}>
                    <Trash2 size={18} aria-hidden />
                  </Button>
                </div>
                {perUnit != null && (
                  <p className="mt-2 text-sm text-ink-muted">{t("purchases.perUnit", { rate: formatINR(perUnit), unit: unitLabel(r.unit) })}</p>
                )}
                {lineError && (
                  <p role="alert" className="mt-1 text-sm font-medium text-alert-700">
                    {lineError}
                  </p>
                )}
              </li>
            );
          })}
        </ol>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button type="button" variant="outline" onClick={add} disabled={rows.length >= 50}>
            <Plus size={18} aria-hidden />
            {t("purchases.addLine")}
          </Button>
          <p className="text-lg">
            {t("purchases.total")}: <span className="font-bold">{formatINR(total)}</span>
          </p>
        </div>
      </Card>

      <Card>
        <Field id="p-remarks" label={`${t("purchases.remarks")} (${t("common.optional")})`}>
          <Textarea id="p-remarks" name="remarks" maxLength={500} rows={2} defaultValue={state.values?.remarks} />
        </Field>
      </Card>

      <Button type="submit" loading={pending}>
        {t("purchases.save")}
      </Button>
    </form>
  );
}
