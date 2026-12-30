import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/auth";
import { tenantDb } from "@/lib/tenant";
import { formatDate, formatNumber, localText } from "@/lib/format";
import { getFormatPrefs } from "@/lib/i18n-helpers";
import { monthRange, validMonth } from "@/lib/ui-data";
import { unitLabel } from "@/lib/units";
import { canReceiveFor, departmentOf, keepsStock } from "@/lib/roles";
import { waitingWhere } from "@/lib/transfers";
import { Card, PageHeader } from "@/components/ui/card";
import { DataTable } from "@/components/ui/table";
import { MonthNav, monthLabel } from "@/components/month-nav";
import { Pager, pageParam, paging } from "@/components/pager";
import { TransferStatusBadge } from "@/components/transfer-badges";

const PAGE_SIZE = 25;

export async function generateMetadata() {
  const t = await getTranslations("receive");
  return { title: t("title") };
}

/**
 * A department's inward material (Akshay Bhandar, Stock room, Swagat Kaksha, PHP Office): what the central store sent it. Waiting items are accepted (or refused) here;
 * once dealt with they move to the month-wise history.
 */
export default async function ReceivePage({ searchParams }: { searchParams: Promise<{ show?: string; month?: string; page?: string }> }) {
  const session = await requireUser();
  const department = departmentOf(session.role);
  if (!department) notFound();
  const sp = await searchParams;
  const show = sp.show === "done" ? "done" : "waiting";
  const month = validMonth(sp.month);
  const t = await getTranslations();
  const { locale, numerals } = await getFormatPrefs();
  const db = tenantDb(session.clientId);
  const num = (n: number) => formatNumber(n, { numerals });
  const canAccept = canReceiveFor(session.role, department);
  const waitingMine = waitingWhere(department);

  const { start, end } = monthRange(month);
  const where =
    show === "waiting"
      ? waitingMine
      : { department, status: { not: "TRANSFERRED" }, receivedAt: { gte: start, lt: end } };
  const [total, waiting] = await Promise.all([db.transfer.count({ where }), db.transfer.count({ where: waitingMine })]);
  const pg = paging(total, pageParam(sp.page), PAGE_SIZE);
  const list = await db.transfer.findMany({
    where,
    orderBy: show === "waiting" ? { sentAt: "asc" } : { receivedAt: "desc" },
    skip: pg.skip,
    take: pg.take,
  });

  const rows = list.map((tr) => {
    const unit = unitLabel(t, tr.unit);
    const short = tr.receivedQty != null && tr.receivedQty < tr.sentQty;
    const common = [
      <Link key="d" href={`/transfers/${tr.id}`} className="whitespace-nowrap text-primary-700 underline-offset-2 hover:underline">
        {formatDate(tr.sentAt, { numerals })}
      </Link>,
      <Link key="m" href={`/transfers/${tr.id}`} className="font-medium text-primary-700 underline-offset-2 hover:underline">
        {tr.material}
      </Link>,
      <span key="s" className="whitespace-nowrap">{`${num(tr.sentQty)} ${unit}`}</span>,
      tr.sentByName,
    ];
    if (show === "waiting") {
      return {
        key: tr.id,
        cells: [
          ...common,
          tr.note ? localText(tr.note, locale) : "—",
          canAccept ? (
            <Link
              key="a"
              href={`/transfers/${tr.id}`}
              className="inline-flex min-h-11 items-center whitespace-nowrap rounded-xl bg-primary-600 px-4 font-medium text-white hover:bg-primary-700"
            >
              {t("receive.open")}
            </Link>
          ) : (
            <TransferStatusBadge key="st" status={tr.status} />
          ),
        ],
      };
    }
    return {
      key: tr.id,
      cells: [
        ...common,
        <span key="r" className={short ? "whitespace-nowrap font-semibold text-alert-700" : "whitespace-nowrap"}>
          {tr.receivedQty != null ? `${num(tr.receivedQty)} ${unit}` : "—"}
        </span>,
        tr.receivedAt ? formatDate(tr.receivedAt, { numerals }) : "—",
        <TransferStatusBadge key="st" status={tr.status} />,
      ],
    };
  });

  const tab = (key: "waiting" | "done", label: string) => (
    <Link
      href={key === "waiting" ? "/receive" : `/receive?show=done&month=${month}`}
      aria-current={key === show ? "true" : undefined}
      className={
        key === show
          ? "inline-flex min-h-11 items-center rounded-xl bg-primary-600 px-3 text-white"
          : "inline-flex min-h-11 items-center rounded-xl border border-primary-200 bg-white px-3 text-primary-800 hover:bg-primary-50"
      }
    >
      {label}
    </Link>
  );
  const base = show === "waiting" ? "/receive?" : `/receive?show=done&month=${month}&`;

  return (
    <div className="space-y-6">
      <PageHeader title={t("receive.title")} intro={t(keepsStock(department) ? "receive.intro" : "receive.introNoStock", { department: t(`departments.${department}`) })} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label={t("receive.title")} className="flex flex-wrap gap-2">
          {tab("waiting", `${t("receive.waiting")} (${num(waiting)})`)}
          {tab("done", t("receive.done"))}
        </nav>
        {show === "done" && <MonthNav base="/receive" month={month} label={monthLabel(month, numerals)} extra="&show=done" />}
      </div>
      <Card className="p-0 sm:p-0">
        <DataTable
          columns={
            show === "waiting"
              ? [t("transfers.sentOn"), t("incoming.material"), t("transfers.sentQty"), t("transfers.sentBy"), t("transfers.note"), t("common.actions")]
              : [t("transfers.sentOn"), t("incoming.material"), t("transfers.sentQty"), t("transfers.sentBy"), t("transfers.receivedQty"), t("transfers.receivedOn"), t("transfers.statusLabel")]
          }
          rows={rows}
          empty={show === "waiting" ? t("receive.emptyWaiting") : t("receive.emptyDone")}
        />
      </Card>
      <Pager page={pg.current} pages={pg.pages} total={total} numerals={numerals} href={(n) => `${base}page=${n}`} />
    </div>
  );
}
