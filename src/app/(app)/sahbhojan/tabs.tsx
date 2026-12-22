import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { cn } from "@/lib/utils";
import { requireUser } from "@/lib/auth";

/** Sahbhojan bookings and the older donation receipts live under one menu item. */
export async function SahbhojanTabs({ active }: { active: "bookings" | "receipts" }) {
  // Donation receipts are not part of the Akshay Bhandar user's work, so they get no tabs.
  if ((await requireUser()).role === "BHANDAR_USER") return null;
  const t = await getTranslations("sahbhojan.tabs");
  const tab = (key: "bookings" | "receipts", href: string) => (
    <Link
      href={href}
      aria-current={active === key ? "page" : undefined}
      className={cn(
        "rounded-md px-4 py-2 font-medium",
        active === key ? "bg-primary-700 text-white" : "border border-primary-200 bg-white text-primary-800 hover:bg-primary-50",
      )}
    >
      {t(key)}
    </Link>
  );
  return (
    <nav className="flex flex-wrap gap-2">
      {tab("bookings", "/sahbhojan")}
      {tab("receipts", "/donations")}
    </nav>
  );
}
