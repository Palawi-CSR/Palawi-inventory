import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ArrowLeft } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { recordsBhandar } from "@/lib/roles";
import { tenantDb } from "@/lib/tenant";
import { formatNumber } from "@/lib/format";
import { getFormatPrefs } from "@/lib/i18n-helpers";
import { todayIST } from "@/lib/entry-form";
import { plainFill } from "@/lib/gas";
import { cylinderState, gasKg } from "@/lib/gas-rules";
import { Card, CardTitle, Notice, PageHeader } from "@/components/ui/card";
import { buttonVariants } from "@/components/ui/button";
import { Pager, pageParam, paging } from "@/components/pager";
import { CylinderForm } from "../cylinder-form";
import { saveCylinderAction } from "../actions";
import { CylinderCard, FillsTable } from "../cylinder-parts";

const PAGE_SIZE = 20;
const DONE = ["added", "updated", "filled", "start", "mainEnd", "finish", "undone"] as const;

export default async function CylinderPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ page?: string; done?: string; edit?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const session = await requireUser();
  const db = tenantDb(session.clientId);
  const c = await db.gasCylinder.findFirst({ where: { id } });
  if (!c) notFound();
  const t = await getTranslations();
  const { numerals } = await getFormatPrefs();
  const canAct = recordsBhandar(session.role);
  const total = await db.gasFill.count({ where: { cylinderId: id } });
  const pg = paging(total, pageParam(sp.page), PAGE_SIZE);
  const [fills, all] = await Promise.all([
    db.gasFill.findMany({ where: { cylinderId: id }, orderBy: [{ filledOn: "desc" }, { createdAt: "desc" }], skip: pg.skip, take: pg.take }),
    db.gasFill.findMany({ where: { cylinderId: id }, select: { emptyWeight: true, fullWeight: true }, orderBy: { filledOn: "desc" } }),
  ]);
  const latest = pg.current === 1 && fills[0] ? plainFill(fills[0]) : await db.gasFill.findFirst({ where: { cylinderId: id }, orderBy: [{ filledOn: "desc" }, { createdAt: "desc" }] }).then((f) => (f ? plainFill(f) : null));
  const done = DONE.find((d) => d === sp.done);
  const n = (v: number) => formatNumber(v, { numerals });
  const totalGas = Math.round(all.reduce((a, f) => a + gasKg(f), 0) * 1000) / 1000;

  return (
    <div className="space-y-6">
      <Link href="/cylinders" className={buttonVariants({ variant: "ghost", size: "sm" })}>
        <ArrowLeft size={16} aria-hidden />
        {t("gas.title")}
      </Link>
      <PageHeader title={t("gas.cylinderNo", { tag: c.tag })} intro={[c.serialNo && `${t("gas.serialNo")}: ${c.serialNo}`, c.capacityKg && t("gas.capacityKg", { kg: n(c.capacityKg) }), c.notes].filter(Boolean).join(" · ")} />
      {done && <Notice>{t(`gas.done.${done}`)}</Notice>}

      <CylinderCard cylinder={c} latest={latest} state={cylinderState(latest)} canAct={canAct} today={todayIST()} numerals={numerals} back={`/cylinders/${c.id}`} link={false} />

      <section className="space-y-3">
        <CardTitle>{t("gas.history")}</CardTitle>
        <p className="text-sm text-ink-muted">{t("gas.historyTotal", { fills: n(all.length), kg: t("gas.kg", { kg: n(totalGas) }) })}</p>
        <Card className="p-0 sm:p-0">
          <FillsTable fills={fills.map(plainFill)} tags={new Map()} numerals={numerals} showTag={false} />
        </Card>
        <Pager page={pg.current} pages={pg.pages} total={total} numerals={numerals} href={(p) => `/cylinders/${c.id}?page=${p}`} />
      </section>

      {canAct && (
        <details className="rounded-card border border-primary-100 bg-white p-4" open={sp.edit === "1"}>
          <summary className="cursor-pointer font-medium text-primary-800">{t("gas.edit")}</summary>
          <div className="mt-4">
            <CylinderForm
              action={saveCylinderAction.bind(null, c.id)}
              initial={{ tag: c.tag, serialNo: c.serialNo ?? "", capacityKg: c.capacityKg, emptyWeight: c.emptyWeight != null ? String(c.emptyWeight) : "", notes: c.notes ?? "" }}
            />
          </div>
        </details>
      )}
    </div>
  );
}
