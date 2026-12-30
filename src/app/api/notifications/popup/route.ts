import { NextResponse, type NextRequest } from "next/server";
import { getTranslations } from "next-intl/server";
import { getSession } from "@/lib/auth";
import { tenantDb } from "@/lib/tenant";
import { formatNumber } from "@/lib/format";
import { getFormatPrefs } from "@/lib/i18n-helpers";
import { unitLabel } from "@/lib/units";
import { notificationWhere } from "@/lib/transfers";
import { departmentOf } from "@/lib/roles";

// Pop-up for a department user: material the store has sent to their department that they have not seen yet.

export type PopupItem = { id: string; href: string; text: string };

const ID = /^[A-Za-z0-9_-]{1,40}$/;
const transferIdOf = (link: string | null) => link?.match(/^\/transfers\/([A-Za-z0-9_-]{1,40})$/)?.[1] ?? null;

export async function GET() {
  const session = await getSession();
  if (!session || !departmentOf(session.role)) return NextResponse.json({ items: [] });
  const db = tenantDb(session.clientId);
  const unseen = await db.notification.findMany({
    where: { ...notificationWhere(session), NOT: { readBy: { has: session.userId } } },
    orderBy: { createdAt: "asc" },
    take: 20,
  });
  // Only what is still waiting: something already accepted from another screen does not pop up.
  const ids = unseen.map((n) => transferIdOf(n.link)).filter((v): v is string => !!v);
  const waiting = ids.length
    ? await db.transfer.findMany({ where: { id: { in: ids }, status: "TRANSFERRED" }, select: { id: true, material: true, sentQty: true, unit: true, sentByName: true } })
    : [];
  const byId = new Map(waiting.map((w) => [w.id, w]));
  const t = await getTranslations();
  const { numerals } = await getFormatPrefs();
  const items: PopupItem[] = [];
  for (const n of unseen) {
    const tr = byId.get(transferIdOf(n.link) ?? "");
    if (!tr) continue;
    items.push({
      id: n.id,
      href: `/transfers/${tr.id}`,
      text: t("receive.popupLine", { material: tr.material, qty: formatNumber(tr.sentQty, { numerals }), unit: unitLabel(t, tr.unit), by: tr.sentByName }),
    });
  }
  return NextResponse.json({ items }, { headers: { "Cache-Control": "no-store" } });
}

/** Marks pop-up notifications as seen by this user. */
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ ok: false }, { status: 401 });
  // Only from this app's own pages.
  const origin = req.headers.get("origin");
  if (origin && origin !== req.nextUrl.origin) return NextResponse.json({ ok: false }, { status: 403 });
  const body = (await req.json().catch(() => null)) as { ids?: unknown } | null;
  const ids = Array.isArray(body?.ids) ? body.ids.filter((v): v is string => typeof v === "string" && ID.test(v)).slice(0, 50) : [];
  if (ids.length) {
    await tenantDb(session.clientId).notification.updateMany({
      where: { ...notificationWhere(session), id: { in: ids }, NOT: { readBy: { has: session.userId } } },
      data: { readBy: { push: session.userId } },
    });
  }
  return NextResponse.json({ ok: true });
}
