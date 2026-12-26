"use client";

import { useTranslations } from "next-intl";
import { Input } from "./ui/form";

/**
 * Search box above an item drop-down: type or speak (mic) part of the name in Marathi or English and the list
 * shows only matching items; one match is chosen straight away. Not sent with the form.
 */
export function ItemSearchBox({ id, value, onChange }: { id: string; value: string; onChange: (q: string) => void }) {
  const t = useTranslations();
  return (
    <div className="mb-2">
      <label htmlFor={id} className="sr-only">
        {t("search.item")}
      </label>
      <Input id={id} type="search" value={value} placeholder={t("search.item")} autoComplete="off" onChange={(e) => onChange(e.target.value)} enterKeyHint="search" onKeyDown={(e) => e.key === "Enter" && e.preventDefault()} />
    </div>
  );
}
