import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { formatNumber, type NumeralStyle } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Page from a ?page= value: 1 or more. */
export function pageParam(v: string | undefined): number {
  const n = Number(v);
  return Number.isInteger(n) && n > 1 ? n : 1;
}

/** Skip/take for a page, plus the page count. A page past the end shows the last page. */
export function paging(total: number, page: number, size: number) {
  const pages = Math.max(1, Math.ceil(total / size));
  const current = Math.min(page, pages);
  return { pages, current, skip: (current - 1) * size, take: size };
}

/** Page numbers to show: first, last, and two either side of the current one, with gaps as null. */
function pageWindow(current: number, pages: number): (number | null)[] {
  const out: (number | null)[] = [];
  for (let p = 1; p <= pages; p++) {
    if (p === 1 || p === pages || Math.abs(p - current) <= 2) out.push(p);
    else if (out[out.length - 1] !== null) out.push(null);
  }
  return out;
}

/**
 * Previous / numbered / next page links. `href(page)` builds each link (keep the month and filters in it).
 * Renders nothing when everything fits on one page.
 */
export async function Pager({ page, pages, total, href, numerals }: { page: number; pages: number; total: number; href: (page: number) => string; numerals: NumeralStyle }) {
  if (pages <= 1) return null;
  const t = await getTranslations("common");
  const n = (v: number) => formatNumber(v, { numerals });
  const box = "flex min-w-11 h-11 items-center justify-center rounded-xl border px-2";
  return (
    <nav aria-label={t("pages")} className="flex flex-wrap items-center gap-1 print:hidden">
      {page > 1 ? (
        <Link href={href(page - 1)} className={cn(box, "border-primary-200 bg-white text-primary-800 hover:bg-primary-50")} aria-label={t("previousPage")}>
          <ChevronLeft size={18} aria-hidden />
        </Link>
      ) : (
        <span className={cn(box, "border-primary-100 text-ink-muted/50")} aria-hidden>
          <ChevronLeft size={18} />
        </span>
      )}
      {pageWindow(page, pages).map((p, i) =>
        p === null ? (
          <span key={`gap-${i}`} className="px-1 text-ink-muted" aria-hidden>
            …
          </span>
        ) : (
          <Link
            key={p}
            href={href(p)}
            aria-current={p === page ? "page" : undefined}
            className={cn(box, p === page ? "border-primary-700 bg-primary-700 font-semibold text-white" : "border-primary-200 bg-white text-primary-800 hover:bg-primary-50")}
          >
            {n(p)}
          </Link>
        ),
      )}
      {page < pages ? (
        <Link href={href(page + 1)} className={cn(box, "border-primary-200 bg-white text-primary-800 hover:bg-primary-50")} aria-label={t("nextPage")}>
          <ChevronRight size={18} aria-hidden />
        </Link>
      ) : (
        <span className={cn(box, "border-primary-100 text-ink-muted/50")} aria-hidden>
          <ChevronRight size={18} />
        </span>
      )}
      <span className="ml-2 text-sm text-ink-muted">{t("pageOf", { page: n(page), pages: n(pages), total: n(total) })}</span>
    </nav>
  );
}
