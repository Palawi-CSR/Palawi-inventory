"use client";

import { useActionState, useState } from "react";
import { useTranslations } from "next-intl";
import { Plus, Trash2 } from "lucide-react";
import type { ActionState } from "@/lib/validation";
import { formatINR } from "@/lib/format";
import { isRecordDepartment, lineAmount } from "@/lib/transfer-rules";
import { Button } from "@/components/ui/button";
import { Card, CardTitle, Notice } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { useErrorText } from "@/components/use-error-text";
import { createPurchaseAction } from "./actions";

type Option = { value: string; label: string };
type Row = { key: number; material: string; qty: string; unit: string; rate: string };

const APP_DEPARTMENTS = ["SRP", "MEDTRACK", "SCHOOL"];
const toNum = (s: string) => (s.trim() === "" ? NaN : Number(s.replace(/,/g, "")));

/** A purchase: who it was bought for, from whom, and each thing bought with its quantity and rate. */
export function PurchaseForm({ departments, units, itemNames, today }: { departments: Option[]; units: Option[]; itemNames: string[]; today: string }) {
  const t = useTranslations();
  const errorText = useErrorText();
  const [state, action, pending] = useActionState<ActionState, FormData>(createPurchaseAction, { ok: false });
  const [date, setDate] = useState(today);
  const [department, setDepartment] = useState("");
  const [rows, setRows] = useState<Row[]>([{ key: 0, material: "", qty: "", unit: "kg", rate: "" }]);
  const [nextKey, setNextKey] = useState(1);
  const err = (k: string) => errorText(state.errors?.[k]);

  const set = (key: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const add = () => {
    setRows((rs) => [...rs, { key: nextKey, material: "", qty: "", unit: rs[rs.length - 1]?.unit ?? "kg", rate: "" }]);
    setNextKey((k) => k + 1);
  };
  const remove = (key: number) => setRows((rs) => (rs.length > 1 ? rs.filter((r) => r.key !== key) : rs));
  const amountOf = (r: Row) => {
    const q = toNum(r.qty);
    const rate = toNum(r.rate);
    return Number.isFinite(q) && Number.isFinite(rate) && q > 0 && rate > 0 ? lineAmount(q, rate) : null;
  };
  const total = rows.reduce((s, r) => s + (amountOf(r) ?? 0), 0);
  const where = !department
    ? null
    : department === "AKSHAY_BHANDAR"
      ? t("purchases.goesToBhandar")
      : APP_DEPARTMENTS.includes(department)
        ? t("purchases.goesToApp", { app: departments.find((d) => d.value === department)?.label ?? "" })
        : isRecordDepartment(department)
          ? t("purchases.goesToRecord")
          : null;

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
          <Field id="p-dept" label={t("purchases.department")} error={err("department")} hint={where ?? undefined}>
            <Select id="p-dept" name="department" required value={department} onChange={(e) => setDepartment(e.target.value)}>
              <option value="" disabled>
                {t("common.choose")}
              </option>
              {departments.map((d) => (
                <option key={d.value} value={d.value}>
                  {d.label}
                </option>
              ))}
            </Select>
          </Field>
          {department === "OTHER" && (
            <Field id="p-other" label={t("transfers.otherName")} error={err("departmentOther")}>
              <Input id="p-other" name="departmentOther" maxLength={80} required defaultValue={state.values?.departmentOther} voice />
            </Field>
          )}
          <Field id="p-supplier" label={t("purchases.supplier")} hint={t("purchases.supplierHint")} error={err("supplier")}>
            <Input id="p-supplier" name="supplier" maxLength={200} required defaultValue={state.values?.supplier} voice />
          </Field>
          <Field id="p-bill" label={`${t("purchases.billNo")} (${t("common.optional")})`}>
            <Input id="p-bill" name="billNo" maxLength={60} defaultValue={state.values?.billNo} />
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
            const id = `p-l${r.key}`;
            const lineError = err(`lines.${i}`);
            return (
              <li key={r.key} className="rounded-xl border border-primary-100 p-3">
                <div className="grid gap-3 sm:grid-cols-[minmax(10rem,2fr)_7rem_8rem_8rem_auto] sm:items-end">
                  <Field id={`${id}-m`} label={`${i + 1}. ${t("purchases.material")}`}>
                    <Input id={`${id}-m`} name="material" list="p-items" maxLength={200} value={r.material} onChange={(e) => set(r.key, { material: e.target.value })} required voice />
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
                  <Field id={`${id}-r`} label={t("purchases.rate")}>
                    <Input id={`${id}-r`} name="rate" type="number" inputMode="decimal" step="any" min="0" value={r.rate} onChange={(e) => set(r.key, { rate: e.target.value })} required />
                  </Field>
                  <Button type="button" variant="ghost" size="sm" onClick={() => remove(r.key)} disabled={rows.length === 1} aria-label={t("purchases.removeLine", { n: i + 1 })}>
                    <Trash2 size={18} aria-hidden />
                  </Button>
                </div>
                <p className="mt-2 text-sm text-ink-muted">
                  {t("purchases.amount")}: <span className="font-semibold text-ink">{amount != null ? formatINR(amount) : "—"}</span>
                </p>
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
