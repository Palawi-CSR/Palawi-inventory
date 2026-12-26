import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Search, X } from "lucide-react";
import { buttonVariants } from "./ui/button";
import { Input } from "./ui/form";

/**
 * Search box for a list page (works without JavaScript: it reloads the page with ?q=). Has the mic for voice
 * typing; other filters on the page (e.g. category) are kept through `keep`.
 */
export async function SearchForm({ action, q, label, keep = {} }: { action: string; q: string; label?: string; keep?: Record<string, string | undefined> }) {
  const t = await getTranslations();
  const text = label ?? t("search.item");
  return (
    <form action={action} className="flex w-full max-w-md items-center gap-2 print:hidden" role="search">
      {Object.entries(keep).map(([k, v]) => (v ? <input key={k} type="hidden" name={k} value={v} /> : null))}
      <label htmlFor="q" className="sr-only">
        {text}
      </label>
      <Input id="q" name="q" type="search" defaultValue={q} placeholder={text} autoComplete="off" enterKeyHint="search" maxLength={100} />
      <button type="submit" className={buttonVariants({ variant: "outline" })} aria-label={t("search.go")} title={t("search.go")}>
        <Search size={18} aria-hidden />
      </button>
      {q && (
        <Link href={`${action}?${new URLSearchParams(Object.entries(keep).filter((e): e is [string, string] => !!e[1]))}`} className={buttonVariants({ variant: "ghost" })} aria-label={t("search.clear")} title={t("search.clear")}>
          <X size={18} aria-hidden />
        </Link>
      )}
    </form>
  );
}
