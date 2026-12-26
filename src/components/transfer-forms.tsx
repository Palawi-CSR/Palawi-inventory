"use client";

import { useActionState, useState } from "react";
import { useTranslations } from "next-intl";
import type { ActionState } from "@/lib/validation";
import { canConvert } from "@/lib/modules";
import { isRecordDepartment } from "@/lib/transfer-rules";
import { allocateAction, receiveAction } from "@/app/(app)/transfers/actions";
import { Button } from "./ui/button";
import { Notice } from "./ui/card";
import { Field, Input, Select } from "./ui/form";
import { useErrorText } from "./use-error-text";
import { ItemSearchBox } from "./item-search-box";
import { matchesSearch } from "@/lib/search";

type Option = { value: string; label: string };

/** Send some or all of an incoming line (gate donation or purchase) to a department. */
export function AllocateForm({
  gateEntryId,
  lineIndex,
  remaining,
  unitLabel,
  departments,
  source = "gate",
}: {
  /** The gate entry id, or the purchase id when source is "purchase". */
  gateEntryId: string;
  source?: "gate" | "purchase";
  lineIndex: number;
  remaining: number;
  unitLabel: string;
  departments: Option[];
}) {
  const t = useTranslations();
  const errorText = useErrorText();
  const [state, action, pending] = useActionState<ActionState, FormData>(allocateAction, { ok: false });
  const [department, setDepartment] = useState("");
  const id = `al-${gateEntryId}-${lineIndex}`;
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="gateEntryId" value={gateEntryId} />
      <input type="hidden" name="lineIndex" value={lineIndex} />
      <input type="hidden" name="source" value={source} />
      {state.message && (
        <Notice tone="alert">
          <p>{errorText(state.message)}</p>
        </Notice>
      )}
      <div className="grid gap-3 sm:grid-cols-[1fr_10rem]">
        <Field id={`${id}-d`} label={t("transfers.department")}>
          <Select id={`${id}-d`} name="department" required value={department} onChange={(e) => setDepartment(e.target.value)}>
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
        <Field id={`${id}-q`} label={`${t("transfers.sendQty")} (${unitLabel})`}>
          <Input id={`${id}-q`} name="qty" type="number" inputMode="decimal" step="any" min="0" max={remaining} defaultValue={remaining} required />
        </Field>
      </div>
      {department === "OTHER" && (
        <Field id={`${id}-o`} label={t("transfers.otherName")}>
          <Input id={`${id}-o`} name="departmentOther" maxLength={80} required voice />
        </Field>
      )}
      {isRecordDepartment(department) && <p className="text-sm text-ink-muted">{t("transfers.recordHint")}</p>}
      <Field id={`${id}-n`} label={t("transfers.note")}>
        <Input id={`${id}-n`} name="note" maxLength={500} />
      </Field>
      <Button type="submit" loading={pending}>
        {t("transfers.send")}
      </Button>
    </form>
  );
}

/** The department counts what arrived. Akshay Bhandar also picks the stock item it goes in as. */
export function ReceiveForm({
  id,
  sentQty,
  unit,
  unitLabel,
  items,
  suggestedItemId,
  categories,
}: {
  id: string;
  sentQty: number;
  /** Unit it was sent in (e.g. kg). */
  unit: string;
  unitLabel: string;
  /** Only for Akshay Bhandar: stock items to take it in as, with the unit each is kept in. */
  items?: (Option & { altName?: string; unit: string; unitLabel: string })[];
  suggestedItemId?: string | null;
  categories?: Option[];

}) {
  const t = useTranslations();
  const errorText = useErrorText();
  const [state, action, pending] = useActionState<ActionState, FormData>(receiveAction, { ok: false });
  const [itemId, setItemId] = useState(suggestedItemId ?? "");
  const [search, setSearch] = useState("");
  // Sent in kg but kept in nag (or similar): the app cannot convert, so the person says how much it is in stock.
  const chosen = items?.find((i) => i.value === itemId);
  const askStock = !!chosen && !canConvert(unit, chosen.unit);
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="id" value={id} />
      {state.message && (
        <Notice tone="alert">
          <p>{errorText(state.message)}</p>
        </Notice>
      )}
      {items && (
        <Field id={`rc-${id}-i`} label={t("transfers.stockItem")} hint={t("transfers.stockItemHint")}>
          <ItemSearchBox
            id={`rc-${id}-s`}
            value={search}
            onChange={(q) => {
              setSearch(q);
              const hits = items.filter((i) => matchesSearch(q, [i.label, i.altName]));
              if (q.trim() && hits.length === 1) setItemId(hits[0].value);
            }}
          />
          <Select id={`rc-${id}-i`} name="itemId" required value={itemId} onChange={(e) => setItemId(e.target.value)}>
            <option value="" disabled>
              {t("common.choose")}
            </option>
            {items.filter((i) => i.value === itemId || matchesSearch(search, [i.label, i.altName])).map((i) => (
              <option key={i.value} value={i.value}>
                {i.label}
              </option>
            ))}
            <option value="OTHER">{t("transfers.newItem")}</option>
          </Select>
        </Field>
      )}
      {items && itemId === "OTHER" && categories && (
        <Field id={`rc-${id}-c`} label={t("items.category")}>
          <Select id={`rc-${id}-c`} name="newItemCategory" defaultValue="OTHER">
            {categories.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </Select>
        </Field>
      )}
      <Field id={`rc-${id}-q`} label={`${t("transfers.receivedQty")} (${unitLabel})`} hint={t("transfers.receivedHint")}>
        <Input id={`rc-${id}-q`} name="receivedQty" type="number" inputMode="decimal" step="any" min="0" max={sentQty} defaultValue={sentQty} required />
      </Field>
      {askStock && (
        <Field id={`rc-${id}-s`} label={t("transfers.stockQty", { unit: chosen.unitLabel })} hint={t("transfers.stockQtyHint", { sent: unitLabel, kept: chosen.unitLabel })}>
          <Input id={`rc-${id}-s`} name="stockQty" type="number" inputMode="decimal" step="any" min="0" required />
        </Field>
      )}
      <Field id={`rc-${id}-n`} label={t("transfers.note")}>
        <Input id={`rc-${id}-n`} name="note" maxLength={500} />
      </Field>
      <Button type="submit" loading={pending}>
        {t("transfers.receive")}
      </Button>
    </form>
  );
}
