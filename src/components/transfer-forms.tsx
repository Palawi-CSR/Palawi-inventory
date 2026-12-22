"use client";

import { useActionState, useState } from "react";
import { useTranslations } from "next-intl";
import type { ActionState } from "@/lib/validation";
import { allocateAction, receiveAction } from "@/app/(app)/transfers/actions";
import { Button } from "./ui/button";
import { Notice } from "./ui/card";
import { Field, Input, Select } from "./ui/form";
import { useErrorText } from "./use-error-text";

type Option = { value: string; label: string };

/** Send some or all of a gate material line to a department. */
export function AllocateForm({
  gateEntryId,
  lineIndex,
  remaining,
  unitLabel,
  departments,
}: {
  gateEntryId: string;
  lineIndex: number;
  remaining: number;
  unitLabel: string;
  departments: Option[];
}) {
  const t = useTranslations();
  const errorText = useErrorText();
  const [state, action, pending] = useActionState<ActionState, FormData>(allocateAction, { ok: false });
  const id = `al-${gateEntryId}-${lineIndex}`;
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="gateEntryId" value={gateEntryId} />
      <input type="hidden" name="lineIndex" value={lineIndex} />
      {state.message && (
        <Notice tone="alert">
          <p>{errorText(state.message)}</p>
        </Notice>
      )}
      <div className="grid gap-3 sm:grid-cols-[1fr_10rem]">
        <Field id={`${id}-d`} label={t("transfers.department")}>
          <Select id={`${id}-d`} name="department" required defaultValue="">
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
  unitLabel,
  items,
  suggestedItemId,
  categories,
}: {
  id: string;
  sentQty: number;
  unitLabel: string;
  /** Only for Akshay Bhandar: stock items to take it in as. */
  items?: Option[];
  suggestedItemId?: string | null;
  categories?: Option[];
}) {
  const t = useTranslations();
  const errorText = useErrorText();
  const [state, action, pending] = useActionState<ActionState, FormData>(receiveAction, { ok: false });
  const [itemId, setItemId] = useState(suggestedItemId ?? "");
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
          <Select id={`rc-${id}-i`} name="itemId" required value={itemId} onChange={(e) => setItemId(e.target.value)}>
            <option value="" disabled>
              {t("common.choose")}
            </option>
            {items.map((i) => (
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
      <Field id={`rc-${id}-n`} label={t("transfers.note")}>
        <Input id={`rc-${id}-n`} name="note" maxLength={500} />
      </Field>
      <Button type="submit" loading={pending}>
        {t("transfers.receive")}
      </Button>
    </form>
  );
}
