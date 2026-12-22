"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { PackageOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { PopupItem } from "@/app/api/notifications/popup/route";

const POLL_MS = 20_000;

/**
 * Pops up on the Akshay Bhandar user's screen when the store sends material. Checks on load, every 20 seconds and
 * when the tab comes back into view. "Later" closes it; the material stays on the "to accept" page.
 */
export function TransferPopup({ labels }: { labels: { title: string; intro: string; open: string; openAll: string; later: string } }) {
  const router = useRouter();
  const [items, setItems] = useState<PopupItem[]>([]);
  const dialog = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(null);

  const check = useCallback(async () => {
    try {
      const res = await fetch("/api/notifications/popup", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { items: PopupItem[] };
      setItems((prev) => {
        if (!prev.length && data.items.length) opener.current = document.activeElement;
        return data.items;
      });
    } catch {
      // Offline for a moment: try again on the next check.
    }
  }, []);

  useEffect(() => {
    void check();
    const timer = setInterval(() => document.visibilityState === "visible" && void check(), POLL_MS);
    const onVisible = () => document.visibilityState === "visible" && void check();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [check]);

  const open = items.length > 0;
  useEffect(() => {
    if (open) dialog.current?.querySelector<HTMLElement>("[data-primary]")?.focus();
  }, [open]);

  const close = async (href?: string) => {
    const ids = items.map((i) => i.id);
    setItems([]);
    try {
      await fetch("/api/notifications/popup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids }) });
    } catch {
      // Not marked as seen: it will simply pop up again.
    }
    if (href) router.push(href);
    else (opener.current as HTMLElement | null)?.focus?.();
    router.refresh();
  };

  if (!open) return null;
  const target = items.length === 1 ? items[0].href : "/receive";
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center print:hidden">
      <div
        ref={dialog}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="transfer-popup-title"
        aria-describedby="transfer-popup-intro"
        className="w-full max-w-md space-y-4 rounded-card bg-white p-5 shadow-xl"
        onKeyDown={(e) => {
          if (e.key === "Escape") void close();
        }}
      >
        <div className="flex items-start gap-3">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-primary-100 text-primary-700">
            <PackageOpen size={22} aria-hidden />
          </span>
          <div className="min-w-0">
            <h2 id="transfer-popup-title" className="text-lg font-semibold text-primary-800">
              {labels.title}
            </h2>
            <p id="transfer-popup-intro" className="text-ink-muted">
              {labels.intro}
            </p>
          </div>
        </div>
        <ul className="max-h-64 space-y-2 overflow-y-auto">
          {items.map((i) => (
            <li key={i.id} className="rounded-xl border border-primary-100 bg-surface px-3 py-2 font-medium text-ink">
              {i.text}
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => void close()}>
            {labels.later}
          </Button>
          <Button type="button" data-primary onClick={() => void close(target)}>
            {items.length === 1 ? labels.open : labels.openAll}
          </Button>
        </div>
      </div>
    </div>
  );
}
