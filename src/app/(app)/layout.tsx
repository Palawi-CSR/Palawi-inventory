import Image from "next/image";
import { after } from "next/server";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/auth";
import { tenantDb } from "@/lib/tenant";
import { prisma } from "@/lib/db";
import { localName } from "@/lib/format";
import { getFormatPrefs } from "@/lib/i18n-helpers";
import { LanguageSwitch } from "@/components/language-switch";
import { Nav, type NavItem } from "@/components/nav";
import { Bell } from "lucide-react";
import { bhandarWaitingWhere, notificationWhere, syncDepartmentDecisions, syncGateArrivals } from "@/lib/transfers";
import { TransferPopup } from "@/components/transfer-popup";
import { gateEnabled } from "@/lib/gate-source";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await requireUser();
  const t = await getTranslations();
  const { locale } = await getFormatPrefs();
  const db = tenantDb(session.clientId);

  const isBhandar = session.role === "BHANDAR_USER";
  const hasGate = await gateEnabled(session.clientId);
  if (hasGate && !isBhandar) {
    // New gate arrivals, and approvals / rejections made in the SRP / MedTrack / School applications: checked after
    // the page has been sent, so no page waits on the other databases (the next page shows what they found).
    const clientId = session.clientId;
    after(async () => {
      await Promise.all([syncGateArrivals(clientId), syncDepartmentDecisions(clientId)]);
    });
  }
  const [client, institution, unread, waiting] = await Promise.all([
    prisma.client.findUnique({ where: { id: session.clientId } }),
    session.institutionId ? db.institution.findFirst({ where: { id: session.institutionId } }) : null,
    // The bell counts unread notifications of the last 60 days (a count that does not grow with years of history).
    db.notification.count({ where: { ...notificationWhere(session), createdAt: { gte: new Date(Date.now() - 60 * 86400000) }, NOT: { readBy: { has: session.userId } } } }),
    isBhandar ? db.transfer.count({ where: bhandarWaitingWhere }) : 0,
  ]);

  const isAdmin = session.role === "ADMIN";
  const inventory = t("nav.inventory");
  const bhandar = t("nav.akshayBhandar");
  const reg = t("nav.registers");
  const stock = t("nav.stock");
  const admin = t("nav.administration");
  // The Akshay Bhandar user's menu: the kitchen store only.
  const bhandarItems: NavItem[] = [
    { href: "/", label: t("nav.dashboard"), icon: "home" },
    { href: "/receive", label: t("receive.title"), icon: "inbox", group: bhandar, badge: waiting },
    { href: "/registers/grain", label: t("modules.grain"), icon: "wheat", group: bhandar },
    { href: "/registers/meals", label: t("modules.meals"), icon: "meal", group: bhandar },
    { href: "/registers/milk", label: t("modules.milk"), icon: "milk", group: bhandar },
    { href: "/registers/vegetables", label: t("modules.vegetables"), icon: "carrot", group: bhandar },
    { href: "/registers/fruit", label: t("modules.fruit"), icon: "apple", group: bhandar },
    { href: "/sahbhojan", label: t("nav.sahbhojan"), icon: "handPlatter", group: bhandar },
    { href: "/cylinders", label: t("nav.cylinders"), icon: "flame", group: bhandar },
    { href: "/stock", label: t("stock.title"), icon: "boxes", group: stock },
    { href: "/registers/purchase", label: t("modules.purchase"), icon: "packagePlus", group: stock },
    { href: "/stock/statement", label: t("nav.statement"), icon: "calendar", group: stock },
    { href: "/settings", label: t("nav.settings"), icon: "settings" },
  ];
  const items: NavItem[] = isBhandar ? bhandarItems : [
    { href: "/", label: t("nav.dashboard"), icon: "home" },
    ...(hasGate
      ? ([
          { href: "/incoming", label: t("incoming.title"), icon: "inbox", group: inventory },
          { href: "/transfers", label: t("transfers.title"), icon: "truck", group: inventory },
        ] as NavItem[])
      : []),
    { href: "/purchases", label: t("purchases.title"), icon: "cart", group: inventory },
    { href: "/reports", label: t("reports.title"), icon: "report", group: inventory },
    // Akshay Bhandar (the kitchen store): everything about food.
    { href: "/registers/grain", label: t("modules.grain"), icon: "wheat", group: bhandar },
    { href: "/registers/meals", label: t("modules.meals"), icon: "meal", group: bhandar },
    { href: "/registers/milk", label: t("modules.milk"), icon: "milk", group: bhandar },
    { href: "/registers/vegetables", label: t("modules.vegetables"), icon: "carrot", group: bhandar },
    { href: "/registers/fruit", label: t("modules.fruit"), icon: "apple", group: bhandar },
    { href: "/sahbhojan", label: t("nav.sahbhojan"), icon: "handPlatter", group: bhandar },
    { href: "/cylinders", label: t("nav.cylinders"), icon: "flame", group: bhandar },
    { href: "/registers/personal", label: t("modules.personal"), icon: "shirt", group: reg },
    { href: "/registers/cleaning", label: t("modules.cleaning"), icon: "spray", group: reg },
    { href: "/registers/utensils", label: t("modules.utensils"), icon: "book", group: reg },
    { href: "/registers/expenses", label: t("modules.expenses"), icon: "rupee", group: reg },
    // Visits are recorded in the Gate Register app; this app's own gate pages stay for clients without it.
    ...(hasGate ? [] : ([{ href: "/gate", label: t("modules.gate"), icon: "door", group: reg }] as NavItem[])),
    { href: "/stock", label: t("stock.title"), icon: "boxes", group: stock },
    { href: "/registers/purchase", label: t("modules.purchase"), icon: "packagePlus", group: stock },
    { href: "/stock/statement", label: t("nav.statement"), icon: "calendar", group: stock },
    ...(isAdmin
      ? ([
          { href: "/registers/adjustment", label: t("modules.adjustment"), icon: "scale", group: admin },
          { href: "/items", label: t("nav.items"), icon: "list", group: admin },
          { href: "/imports", label: t("nav.imports"), icon: "upload", group: admin },
          { href: "/admin/institutions", label: t("nav.institutions"), icon: "building", group: t("nav.administration") },
          { href: "/admin/users", label: t("nav.users"), icon: "users", group: t("nav.administration") },
          { href: "/audit", label: t("nav.audit"), icon: "history", group: t("nav.administration") },
        ] as NavItem[])
      : []),
    { href: "/settings", label: t("nav.settings"), icon: "settings" },
  ];

  return (
    <div className="min-h-dvh">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded-lg focus:bg-white focus:px-3 focus:py-2">
        {t("common.skipToContent")}
      </a>
      <header className="sticky top-0 z-30 border-b border-primary-100 bg-white/95 backdrop-blur print:hidden">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-2">
          <Link href="/" className="shrink-0" aria-label={t("nav.home")}>
            <Image src="/palawi-logo.png" alt={`${t("app.name")} — ${t("app.tagline")}`} width={132} height={50} priority />
          </Link>
          <div className="min-w-0 flex-1 leading-tight">
            <p className="truncate text-sm font-semibold text-primary-800">{client ? localName(client, locale) : ""}</p>
            <p className="truncate text-xs text-ink-muted">{institution ? localName(institution, locale) : t("home.noInstitution")}</p>
          </div>
          <Link
            href="/notifications"
            className="relative flex size-11 shrink-0 items-center justify-center rounded-xl border border-primary-200 bg-white text-primary-800 hover:bg-primary-50"
            aria-label={unread ? t("notifications.unread", { count: unread }) : t("notifications.title")}
          >
            <Bell size={20} aria-hidden />
            {unread > 0 && (
              <span aria-hidden className="absolute -right-1 -top-1 min-w-5 rounded-full bg-primary-600 px-1 text-center text-xs font-semibold leading-5 text-white">
                {unread > 99 ? "99+" : unread}
              </span>
            )}
          </Link>
          <LanguageSwitch className="hidden sm:inline-flex" />
        </div>
      </header>
      <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-4 lg:flex-row lg:py-6 print:block print:max-w-none print:p-0">
        <Nav
          items={items}
          userName={session.name}
          roleLabel={t(`roles.${session.role}`)}
          menuLabel={t("common.menu")}
          logoutLabel={t("nav.logout")}
        />
        <main id="main" className="min-w-0 flex-1">
          {children}
        </main>
        {isBhandar && (
          <TransferPopup
            labels={{
              title: t("receive.popupTitle"),
              intro: t("receive.popupIntro"),
              open: t("receive.open"),
              openAll: t("receive.openAll"),
              later: t("receive.later"),
            }}
          />
        )}
      </div>
    </div>
  );
}
