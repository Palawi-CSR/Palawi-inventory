"use client";

import { useActionState, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Plus, Trash2 } from "lucide-react";
import { MODULES, OTHER, UNIT_ALTERNATIVES, UNITS, type HeaderField, type ModuleKey } from "@/lib/modules";
import { SOURCES } from "@/lib/entry-form";
import { unitLabel } from "@/lib/units";
import { WHOLE_UNITS } from "@/lib/stock";
import type { ItemOption } from "@/lib/ui-data";
import type { ActionState } from "@/lib/validation";
import { Button } from "./ui/button";
import { Card, Notice } from "./ui/card";
import { Field, Input, Select, Textarea } from "./ui/form";
import { useErrorText } from "./use-error-text";
import { ItemSearchBox } from "./item-search-box";
import { matchesSearch } from "@/lib/search";

export type LineValue = {
  itemId: string;
  inQty: string;
  outQty: string;
  qty: string;
  kind: string;
  source: string;
  donorName: string;
  /** Total price paid for a purchase line (₹); the rate per unit is worked out from it. */
  amount: string;
  expiryDate: string;
  acknowledged: boolean;
  note: string;
  /** Unit the quantity is typed in; empty = the item's own unit. */
  unit?: string;
  newItemName?: string;
  newItemUnit?: string;
  newItemUnitOther?: string;
};
export type EntryInitial = {
  date: string;
  childCount: string;
  fields: Record<string, string>;
  lines: LineValue[];
  remarks: string;
};

const emptyLine = (kind = ""): LineValue => ({
  itemId: "",
  inQty: "",
  outQty: "",
  qty: "",
  kind,
  source: "purchased",
  donorName: "",
  amount: "",
  expiryDate: "",
  acknowledged: true,
  note: "",
});

export function EntryForm({
  module,
  action,
  items,
  available,
  initial,
  today,
  isAdmin,
  suggestions = [],
  submitLabel,
}: {
  module: ModuleKey;
  action: (prev: ActionState, fd: FormData) => Promise<ActionState>;
  items: ItemOption[];
  /** Stock usable per item (approved + pending in − pending out). */
  available: Record<string, number>;
  initial?: EntryInitial;
  today: string;
  isAdmin: boolean;
  suggestions?: string[];
  submitLabel: string;
}) {
  const cfg = MODULES[module];
  const t = useTranslations();
  const errorText = useErrorText();
  const [state, formAction, pending] = useActionState(action, { ok: false });
  const [date, setDate] = useState(initial?.date ?? today);
  const [childCount, setChildCount] = useState(initial?.childCount ?? "");
  const [fields, setFields] = useState<Record<string, string>>(initial?.fields ?? {});
  const [remarks, setRemarks] = useState(initial?.remarks ?? "");
  const [lines, setLines] = useState<LineValue[]>(initial?.lines.length ? initial.lines : [emptyLine(cfg.kinds?.[0])]);
  const err = (k: string) => errorText(state.errors?.[k]);
  // Item search text per line (filters that line's item list).
  const [searches, setSearches] = useState<Record<number, string>>({});
  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  const grouped = useMemo(() => {
    const g = new Map<string, ItemOption[]>();
    for (const i of items) {
      const key = i.category === "VEGETABLE" && i.group ? `vegGroups.${i.group}` : `categories.${i.category}`;
      g.set(key, [...(g.get(key) ?? []), i]);
    }
    return [...g];
  }, [items]);

  const setLine = (idx: number, patch: Partial<LineValue>) => setLines((ls) => ls.map((l, i) => (i === idx ? { ...l, ...patch } : l)));
  const visibleHeader = cfg.header.filter((f) => !f.adminOnly || isAdmin);
  const fmtQty = (n: number) => (Math.round(n * 1000) / 1000).toString();

  return (
    <form action={formAction} className="space-y-6">
      {state.message && !state.ok && (
        <Notice tone="alert">
          <p className="font-medium">{errorText(state.message)}</p>
          {state.details && (
            <ul className="mt-1 list-disc pl-5">
              {state.details.map((d) => (
                <li key={d}>{d}</li>
              ))}
            </ul>
          )}
        </Notice>
      )}

      <Card className="grid gap-4 sm:grid-cols-2">
        <Field id="date" label={t("entries.date")} error={err("date")}>
          <Input id="date" name="date" type="date" required max={today} value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        {cfg.childCount && (
          <Field id="childCount" label={t("entries.childCount")} error={err("childCount")}>
            <Input
              id="childCount"
              name="childCount"
              type="number"
              inputMode="numeric"
              min={0}
              max={1000}
              required
              value={childCount}
              onChange={(e) => setChildCount(e.target.value)}
            />
          </Field>
        )}
        {visibleHeader.map((f) => (
          <HeaderInput
            key={f.name}
            field={f}
            value={fields[f.name] ?? ""}
            onChange={(v) => setFields((s) => ({ ...s, [f.name]: v }))}
            error={err(`fields.${f.name}`)}
            label={t(`entries.fields.${f.name}`)}
            optionLabel={(o) => t(`${f.optionPrefix ?? "expenseCategories"}.${o}`)}
            suggestions={suggestions}
            today={today}
          />
        ))}
      </Card>

      {cfg.lineMode !== "none" && (
        <section aria-labelledby="lines-heading" className="space-y-3">
          <h2 id="lines-heading" className="text-lg font-semibold text-primary-800">
            {t("entries.lines")}
          </h2>
          {state.errors?.lines && <Notice tone="alert">{err("lines")}</Notice>}
          {lines.map((l, idx) => {
            const item = itemById.get(l.itemId);
            const isNew = l.itemId === OTHER;
            const baseUnit = isNew ? (l.newItemUnit === OTHER ? l.newItemUnitOther ?? "" : l.newItemUnit ?? "") : item?.unit ?? "";
            const choices = !isNew && item ? Object.keys(UNIT_ALTERNATIVES[item.unit] ?? {}) : [];
            const typedUnit = choices.includes(l.unit ?? "") ? l.unit! : baseUnit;
            const unit = baseUnit ? unitLabel(t, typedUnit) : "";
            // Registers that only take from stock cannot use a brand-new item (it has no stock yet).
            const allowNew = cfg.lineMode !== "out";
            const p = `lines.${idx}`;
            const avail = l.itemId ? available[l.itemId] ?? 0 : null;
            const showAvail = avail !== null && (cfg.lineMode === "out" || cfg.lineMode === "kind");
            // Vegetables/fruit: if some is in stock (e.g. from the gate) it is used first.
            const showSameday = cfg.lineMode === "sameday" && avail !== null && avail > 0;
            const whole = WHOLE_UNITS.has(typedUnit);
            const stockLabel = (n: number) => `${fmtQty(n)} ${unitLabel(t, baseUnit)}`;
            return (
              <Card key={idx} className="grid gap-3 p-3 sm:grid-cols-12 sm:items-end sm:p-4">
                {cfg.lineMode === "kind" && (
                  <Field id={`${p}.kind`} label={t("entries.kind")} error={err(`${p}.kind`)} className="sm:col-span-3">
                    <Select id={`${p}.kind`} name={`${p}.kind`} value={l.kind} onChange={(e) => setLine(idx, { kind: e.target.value })}>
                      {cfg.kinds!.map((k) => (
                        <option key={k} value={k}>
                          {t(`kinds.${k}`)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                )}
                <Field
                  id={`${p}.itemId`}
                  label={t("entries.item")}
                  error={err(`${p}.itemId`)}
                  className={cfg.lineMode === "kind" ? "sm:col-span-4" : "sm:col-span-5"}
                >
                  {items.length > 8 && (
                    <ItemSearchBox
                      id={`${p}.search`}
                      value={searches[idx] ?? ""}
                      onChange={(q) => {
                        setSearches((s) => ({ ...s, [idx]: q }));
                        // Typed or spoken name that fits exactly one item: choose it straight away.
                        const hits = items.filter((i) => matchesSearch(q, [i.name, i.altName]));
                        if (q.trim() && hits.length === 1 && hits[0].id !== l.itemId) setLine(idx, { itemId: hits[0].id, unit: "" });
                      }}
                    />
                  )}
                  <Select id={`${p}.itemId`} name={`${p}.itemId`} value={l.itemId} onChange={(e) => setLine(idx, { itemId: e.target.value, unit: "" })}>
                    <option value="">{t("entries.selectItem")}</option>
                    {grouped.map(([label, opts]) => {
                      const shown = opts.filter((o) => o.id === l.itemId || matchesSearch(searches[idx], [o.name, o.altName]));
                      return shown.length ? (
                        <optgroup key={label} label={t(label)}>
                          {shown.map((o) => (
                            <option key={o.id} value={o.id}>
                              {o.name}
                            </option>
                          ))}
                        </optgroup>
                      ) : null;
                    })}
                    {allowNew && <option value={OTHER}>{t("entries.otherItem")}</option>}
                  </Select>
                  {searches[idx]?.trim() && !items.some((i) => matchesSearch(searches[idx], [i.name, i.altName])) && (
                    <p className="text-sm font-medium text-alert-700">{t("search.noMatch")}</p>
                  )}
                  {!allowNew && !l.itemId && <p className="text-sm text-ink-muted">{t("entries.notInListOut")}</p>}
                  {showAvail && (
                    <p className={avail! <= 0 && cfg.lineMode === "out" ? "text-sm font-medium text-alert-700" : "text-sm text-ink-muted"}>
                      {t("entries.available", { qty: stockLabel(avail!) })}
                    </p>
                  )}
                  {showSameday && <p className="text-sm text-ink-muted">{t("entries.availableSameday", { qty: stockLabel(avail!) })}</p>}
                </Field>

                {isNew && (
                  <>
                    <Field id={`${p}.newItemName`} label={t("entries.newItemName")} error={err(`${p}.newItemName`)} className="sm:col-span-4">
                      <Input id={`${p}.newItemName`} name={`${p}.newItemName`} required value={l.newItemName ?? ""} onChange={(e) => setLine(idx, { newItemName: e.target.value })} />
                    </Field>
                    <Field id={`${p}.newItemUnit`} label={t("items.unit")} error={err(`${p}.newItemUnit`)} className="sm:col-span-3">
                      <Select id={`${p}.newItemUnit`} name={`${p}.newItemUnit`} required value={l.newItemUnit ?? ""} onChange={(e) => setLine(idx, { newItemUnit: e.target.value })}>
                        <option value="" />
                        {UNITS.map((u) => (
                          <option key={u} value={u}>
                            {t(`units.${u}`)}
                          </option>
                        ))}
                        <option value={OTHER}>{t("common.other")}</option>
                      </Select>
                    </Field>
                    {l.newItemUnit === OTHER && (
                      <Field id={`${p}.newItemUnitOther`} label={t("items.unitOther")} className="sm:col-span-3">
                        <Input id={`${p}.newItemUnitOther`} name={`${p}.newItemUnitOther`} required maxLength={20} value={l.newItemUnitOther ?? ""} onChange={(e) => setLine(idx, { newItemUnitOther: e.target.value })} />
                      </Field>
                    )}
                  </>
                )}

                <QtyInput id={`${p}.qty`} label={`${t(cfg.qtyLabel ?? "entries.qty")} ${unit && `(${unit})`}`} value={l.qty} onChange={(v) => setLine(idx, { qty: v })} error={err(`${p}.qty`)} whole={whole} hint={whole ? t("entries.wholeHint") : undefined} />
                {choices.length > 1 && (
                  <Field id={`${p}.unit`} label={t("entries.unitTyped")} className="sm:col-span-2">
                    <Select id={`${p}.unit`} name={`${p}.unit`} value={typedUnit} onChange={(e) => setLine(idx, { unit: e.target.value })}>
                      {choices.map((u) => (
                        <option key={u} value={u}>
                          {unitLabel(t, u)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                )}

                {cfg.lineExtras.includes("source") && (
                  <Field id={`${p}.source`} label={t("entries.source")} className="sm:col-span-3">
                    <Select id={`${p}.source`} name={`${p}.source`} value={l.source} onChange={(e) => setLine(idx, { source: e.target.value })}>
                      {SOURCES.map((src) => (
                        <option key={src} value={src}>
                          {t(`sources.${src}`)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                )}
                {cfg.lineExtras.includes("donorName") && (l.source === "donated" || l.source === "other" || l.kind === "donation") && (
                  <Field id={`${p}.donorName`} label={l.source === "other" ? t("entries.sourceOther") : t("entries.donorName")} className="sm:col-span-4">
                    <Input id={`${p}.donorName`} name={`${p}.donorName`} value={l.donorName} onChange={(e) => setLine(idx, { donorName: e.target.value })} />
                  </Field>
                )}
                {cfg.lineExtras.includes("rate") && l.kind === "purchase" && (
                  <QtyInput id={`${p}.amount`} label={t("entries.totalPrice")} value={l.amount} onChange={(v) => setLine(idx, { amount: v })} error={err(`${p}.amount`)} />
                )}
                {cfg.lineExtras.includes("expiryDate") && l.kind !== "opening" && (
                  <Field id={`${p}.expiryDate`} label={`${t("entries.expiryDate")} (${t("common.optional")})`} className="sm:col-span-3">
                    <Input id={`${p}.expiryDate`} name={`${p}.expiryDate`} type="date" value={l.expiryDate} onChange={(e) => setLine(idx, { expiryDate: e.target.value })} />
                  </Field>
                )}
                {cfg.lineExtras.includes("acknowledged") && (
                  <label className="flex min-h-11 items-center gap-2 sm:col-span-3">
                    <input
                      type="checkbox"
                      name={`${p}.acknowledged`}
                      checked={l.acknowledged}
                      onChange={(e) => setLine(idx, { acknowledged: e.target.checked })}
                      className="size-5 accent-primary-600"
                    />
                    <span>{t("entries.acknowledged")}</span>
                  </label>
                )}
                {cfg.lineExtras.includes("note") && (
                  <Field id={`${p}.note`} label={`${t("entries.note")} (${t("common.optional")})`} className="sm:col-span-6">
                    <Input id={`${p}.note`} name={`${p}.note`} value={l.note} onChange={(e) => setLine(idx, { note: e.target.value })} />
                  </Field>
                )}
                <div className="sm:col-span-1 sm:text-right">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setLines((ls) => (ls.length === 1 ? [emptyLine(cfg.kinds?.[0])] : ls.filter((_, i) => i !== idx)));
                      setSearches({});
                    }}
                    aria-label={`${t("entries.removeLine")} ${idx + 1}`}
                  >
                    <Trash2 size={18} aria-hidden />
                  </Button>
                </div>
              </Card>
            );
          })}
          <Button type="button" variant="outline" onClick={() => setLines((ls) => [...ls, emptyLine(cfg.kinds?.[0])])}>
            <Plus size={18} aria-hidden />
            {t("entries.addLine")}
          </Button>
        </section>
      )}

      <Card>
        <Field id="remarks" label={`${t("entries.remarks")} (${t("common.optional")})`}>
          <Textarea id="remarks" name="remarks" value={remarks} onChange={(e) => setRemarks(e.target.value)} />
        </Field>
      </Card>

      <Button type="submit" size="lg" loading={pending} className="w-full sm:w-auto">
        {pending ? t("common.saving") : submitLabel}
      </Button>
    </form>
  );
}

function QtyInput({ id, label, value, onChange, error, whole, hint }: { id: string; label: string; value: string; onChange: (v: string) => void; error?: string; whole?: boolean; hint?: string }) {
  return (
    <Field id={id} label={label} error={error} hint={hint} className="sm:col-span-2">
      <Input
        id={id}
        name={id}
        type="number"
        inputMode={whole ? "numeric" : "decimal"}
        min={0}
        step={whole ? 1 : "any"}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
      />
    </Field>
  );
}

function HeaderInput({
  field,
  value,
  onChange,
  error,
  label,
  optionLabel,
  suggestions,
  today,
}: {
  field: HeaderField;
  value: string;
  onChange: (v: string) => void;
  error?: string;
  label: string;
  optionLabel: (o: string) => string;
  suggestions: string[];
  today: string;
}) {
  const id = `fields.${field.name}`;
  const common = { id, name: id, value, required: field.required, "aria-invalid": error ? true : undefined } as const;
  return (
    <Field id={id} label={label} error={error} className={field.type === "textarea" ? "sm:col-span-2" : undefined}>
      {field.type === "textarea" ? (
        <>
          <Input {...common} list={`${id}-list`} onChange={(e) => onChange(e.target.value)} autoComplete="off" />
          {/* Past menus offered as suggestions (reusable menu templates). */}
          <datalist id={`${id}-list`}>
            {suggestions.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
        </>
      ) : field.type === "select" ? (
        <Select {...common} onChange={(e) => onChange(e.target.value)}>
          <option value="" />
          {field.options!.map((o) => (
            <option key={o} value={o}>
              {optionLabel(o)}
            </option>
          ))}
        </Select>
      ) : (
        <Input
          {...common}
          type={field.type === "number" ? "number" : field.type === "date" ? "date" : "text"}
          inputMode={field.type === "number" ? "decimal" : undefined}
          min={field.type === "number" ? 0 : undefined}
          step={field.type === "number" ? "any" : undefined}
          max={field.type === "date" ? today : undefined}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </Field>
  );
}
