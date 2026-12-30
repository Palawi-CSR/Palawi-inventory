import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/auth";
import { canOpen } from "@/lib/roles";
import { tenantDb } from "@/lib/tenant";
import { formatDate, formatDateTime, formatINR, formatNumber, localName, localText } from "@/lib/format";
import { getFormatPrefs } from "@/lib/i18n-helpers";
import { todayIST } from "@/lib/entry-form";
import { unitLabel } from "@/lib/units";
import { departmentLabel } from "@/lib/department-label";
import { defaultFirstMonth, DEPARTMENTS, isDepartment, isReportPeriod, REPORT_PERIODS, type ReportPeriod } from "@/lib/transfer-rules";
import { deptKey, donationRows, purchaseRows, reportRange, sentAmount } from "@/lib/reports";

const NOT_SENT = "NOT_SENT";
import { Card, PageHeader } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/form";
import { Button } from "@/components/ui/button";
import { PrintButton } from "@/components/print-button";
import { ScrollX } from "@/components/ui/scroll-x";
import { monthLabel } from "@/components/month-nav";

export async function generateMetadata() {
  const t = await getTranslations("reports");
  return { title: t("title") };
}

type Sp = { type?: string; period?: string; from?: string; department?: string };

/** Printable purchase and donation reports for a month, six months or a year, with a department-wise summary. */
export default async function ReportsPage({ searchParams }: { searchParams: Promise<Sp> }) {
  const session = await requireUser();
  // The store user and the admin see reports; the Akshay Bhandar user does not.
  if (session.role === "BHANDAR_USER") notFound();
  const sp = await searchParams;
  const type = sp.type === "donation" ? "donation" : "purchase";
  const period: ReportPeriod = isReportPeriod(sp.period) ? sp.period : "month";
  const today = todayIST();
  const from = /^\d{4}-(0[1-9]|1[0-2])$/.test(sp.from ?? "") ? sp.from! : defaultFirstMonth(period, today);
  const department = type === "purchase" && isDepartment(sp.department) ? sp.department : null;
  const t = await getTranslations();
  const { locale, numerals } = await getFormatPrefs();
  const db = tenantDb(session.clientId);
  const range = reportRange(from, period);
  const institution = session.institutionId ? await db.institution.findFirst({ where: { id: session.institutionId } }) : await db.institution.findFirst({});
  const num = (n: number) => formatNumber(n, { numerals });
  // A row links to its record only when this user may open it (the store user does not open the Stock in register).
  const openable = (link: string) => (canOpen(session.role, link) ? link : "");
  const inr = (n: number) => formatINR(n, { numerals });
  const mLabel = (m: string) => monthLabel(m, numerals);
  const periodText = range.months.length === 1 ? mLabel(range.months[0]) : `${mLabel(range.months[0])} – ${mLabel(range.months[range.months.length - 1])}`;
  const deptName = (key: string) => (key.startsWith("OTHER:") ? departmentLabel(t, "OTHER", key.slice(6) || null) : t(`departments.${key}`));
  // Departments in the fixed order, then "Other" names alphabetically.
  const order = (a: string, b: string) => {
    const ia = DEPARTMENTS.indexOf((a.startsWith("OTHER:") ? "OTHER" : a) as (typeof DEPARTMENTS)[number]);
    const ib = DEPARTMENTS.indexOf((b.startsWith("OTHER:") ? "OTHER" : b) as (typeof DEPARTMENTS)[number]);
    return ia - ib || a.localeCompare(b);
  };

  const title = type === "purchase" ? t("reports.purchaseTitle") : t("reports.donationTitle");
  const subtitle = [t(`reports.period.${period}`), periodText, department ? departmentLabel(t, department) : null].filter(Boolean).join(" · ");

  return (
    <div className="space-y-6">
      <div className="print:hidden">
        <PageHeader title={t("reports.title")} intro={t("reports.intro")} />
      </div>

      <Card className="print:hidden">
        <form method="get" className="flex flex-wrap items-end gap-3">
          <Field id="r-type" label={t("reports.type")}>
            <Select id="r-type" name="type" defaultValue={type}>
              <option value="purchase">{t("reports.purchaseTitle")}</option>
              <option value="donation">{t("reports.donationTitle")}</option>
            </Select>
          </Field>
          <Field id="r-period" label={t("reports.periodLabel")}>
            <Select id="r-period" name="period" defaultValue={period}>
              {(Object.keys(REPORT_PERIODS) as ReportPeriod[]).map((p) => (
                <option key={p} value={p}>
                  {t(`reports.period.${p}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="r-from" label={t("reports.from")} hint={t("reports.fromHint")}>
            <Input id="r-from" name="from" type="month" defaultValue={from} required />
          </Field>
          <Field id="r-dept" label={t("reports.departmentPurchase")}>
            <Select id="r-dept" name="department" defaultValue={department ?? ""}>
              <option value="">{t("reports.allDepartments")}</option>
              {DEPARTMENTS.map((d) => (
                <option key={d} value={d}>
                  {t(`departments.${d}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Button type="submit">{t("reports.show")}</Button>
          <PrintButton label={t("entries.print")} />
        </form>
      </Card>

      <article className="space-y-6 rounded-card border border-primary-100 bg-white p-4 print:border-0 print:p-0">
        <header className="text-center">
          <p className="text-xl font-bold text-ink">{institution ? localName(institution, locale) : t("app.name")}</p>
          <h1 className="text-lg font-semibold text-ink">{title}</h1>
          <p className="text-ink">{subtitle}</p>
        </header>
        {type === "purchase" ? await purchaseReport() : await donationReport()}
        <p className="text-right text-xs text-ink-muted">{t("reports.printedOn", { when: formatDateTime(new Date(), { numerals }), by: session.name })}</p>
      </article>
    </div>
  );

  async function purchaseReport() {
    const rows = await purchaseRows(session.clientId, range, locale);
    if (rows.length === 0) return <p className="text-center text-ink-muted">{t("reports.noPurchases")}</p>;
    // Each purchase line split by where it went; what is not sent yet is its own group.
    type Piece = { key: string; row: (typeof rows)[number]; qty: number; amount: number };
    const all: Piece[] = rows.flatMap((r) => {
      const out: Piece[] = r.sentTo.map((s) => ({ key: deptKey(s), row: r, qty: s.qty, amount: sentAmount(r, s.qty) }));
      const left = Math.round((r.qty - r.sentTo.reduce((s, x) => s + x.qty, 0)) * 1e6) / 1e6;
      if (left > 1e-9) out.push({ key: NOT_SENT, row: r, qty: left, amount: Math.round((r.amount - out.reduce((s, x) => s + x.amount, 0)) * 100) / 100 });
      return out;
    });
    const pieces = department ? all.filter((p) => (department === "OTHER" ? p.key.startsWith("OTHER:") : p.key === department)) : all;
    const bought = rows.reduce((s, r) => s + r.amount, 0);
    const keys = [...new Set(pieces.map((p) => p.key))].sort((a, b) => (a === NOT_SENT ? 1 : b === NOT_SENT ? -1 : order(a, b)));
    const many = range.months.length > 1;
    const sum = (ps: Piece[]) => ps.reduce((s, p) => s + p.amount, 0);
    const byMonth = (k: string | null, m: string) => sum(pieces.filter((p) => (k == null || p.key === k) && p.row.day.startsWith(m)));
    const name = (k: string) => (k === NOT_SENT ? t("reports.notSentYet") : deptName(k));
    return (
      <>
        <p className="text-ink">{t("reports.purchaseSummary", { amount: inr(bought), lines: num(rows.length) })}</p>
        {pieces.length === 0 ? (
          <p className="text-center text-ink-muted">{t("reports.nothingForDepartment")}</p>
        ) : (
          <>
            <section className="space-y-2">
              <h2 className="font-semibold text-ink">{t("reports.departmentWise")}</h2>
              <SheetTable
                columns={[t("reports.department"), ...(many ? range.months.map(mLabel) : []), t("purchases.total")]}
                rows={keys.map((k) => [name(k), ...(many ? range.months.map((m) => (byMonth(k, m) ? inr(byMonth(k, m)) : "—")) : []), inr(sum(pieces.filter((p) => p.key === k)))])}
                foot={[t("reports.grandTotal"), ...(many ? range.months.map((m) => (byMonth(null, m) ? inr(byMonth(null, m)) : "—")) : []), inr(sum(pieces))]}
              />
            </section>
            {keys.map((k) => {
              const mine = pieces.filter((p) => p.key === k);
              return (
                <section key={k} className="space-y-2 break-inside-avoid-page">
                  <h2 className="font-semibold text-ink">{name(k)}</h2>
                  <SheetTable
                    columns={[t("reports.date"), t("purchases.boughtBy"), t("reports.material"), t("reports.qty"), t("purchases.rate"), t("purchases.amount")]}
                    rows={mine.map((p) => [
                      formatDate(p.row.day, { numerals }),
                      p.row.source === "stockIn" ? `${p.row.boughtBy} (${t("reports.stockInRegister")})` : p.row.boughtBy,
                      p.row.material,
                      `${num(p.qty)} ${unitLabel(t, p.row.unit)}`,
                      p.row.rate != null ? inr(p.row.rate) : "—",
                      inr(p.amount),
                    ])}
                    links={mine.map((p) => openable(p.row.link))}
                    foot={[t("reports.subtotal"), "", "", "", "", inr(sum(mine))]}
                  />
                </section>
              );
            })}
          </>
        )}
      </>
    );
  }
  async function donationRowsOrError() {
    try {
      return { rows: await donationRows(session.clientId, range, locale), failed: false };
    } catch (e) {
      console.error("Donation report: the gate register could not be read", e);
      return { rows: [], failed: true };
    }
  }

  async function donationReport() {
    const { rows, failed } = await donationRowsOrError();
    if (failed) return <p className="text-center font-medium text-alert-700">{t("reports.gateUnavailable")}</p>;
    if (rows.length === 0) return <p className="text-center text-ink-muted">{t("reports.noDonations")}</p>;
    // What went to each department: material and unit totals.
    const sent = new Map<string, Map<string, { material: string; unit: string; qty: number }>>();
    let notSent = 0;
    for (const r of rows) {
      const given = r.sentTo.reduce((s, x) => s + x.qty, 0);
      if (given + 1e-9 < r.qty) notSent++;
      for (const s of r.sentTo) {
        const k = deptKey(s);
        if (!sent.has(k)) sent.set(k, new Map());
        const mk = `${r.material.trim().toLowerCase()}|${r.unit}`;
        const cur = sent.get(k)!.get(mk) ?? { material: r.material.trim(), unit: r.unit, qty: 0 };
        cur.qty += s.qty;
        sent.get(k)!.set(mk, cur);
      }
    }
    const keys = [...sent.keys()].sort(order);
    const donors = new Set(rows.map((r) => r.link)).size;
    return (
      <>
        <p className="text-ink">{t("reports.donationSummary", { donors: num(donors), lines: num(rows.length), notSent: num(notSent) })}</p>
        {keys.length > 0 && (
          <section className="space-y-2">
            <h2 className="font-semibold text-ink">{t("reports.sentToDepartments")}</h2>
            <SheetTable
              columns={[t("reports.department"), t("reports.material"), t("reports.qtySent")]}
              rows={keys.flatMap((k) =>
                [...sent.get(k)!.values()]
                  .sort((a, b) => a.material.localeCompare(b.material))
                  .map((v, i) => [i === 0 ? deptName(k) : "", v.material, `${num(Math.round(v.qty * 1000) / 1000)} ${unitLabel(t, v.unit)}`]),
              )}
            />
          </section>
        )}
        <section className="space-y-2">
          <h2 className="font-semibold text-ink">{t("reports.donationDetails")}</h2>
          <SheetTable
            columns={[t("reports.date"), t("incoming.gateRef"), t("incoming.donor"), t("reports.material"), t("reports.qty"), t("reports.sentTo")]}
            rows={rows.map((r) => [
              formatDate(r.day, { numerals }),
              r.ref ?? (r.source === "stockIn" ? t("reports.stockInRegister") : "—"),
              r.donor ? localText(r.donor, locale) : "—",
              r.material,
              `${num(r.qty)} ${unitLabel(t, r.unit)}`,
              r.sentTo.length ? r.sentTo.map((s) => `${deptName(deptKey(s))} ${num(s.qty)}`).join(", ") : t("reports.notSentYet"),
            ])}
            links={rows.map((r) => openable(r.link))}
          />
        </section>
      </>
    );
  }
}

/** Bordered register-style table that prints well; the first cell of a row links to the record on screen. */
function SheetTable({ columns, rows, foot, links }: { columns: string[]; rows: string[][]; foot?: string[]; links?: string[] }) {
  return (
    <ScrollX>
      <table className="w-full border-collapse text-sm print:text-xs">
        <thead>
          <tr>
            {columns.map((c, i) => (
              <th key={i} scope="col" className="whitespace-nowrap border border-ink px-2 py-1 text-left font-semibold print:whitespace-normal">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="break-inside-avoid">
              {r.map((cell, j) => (
                <td key={j} className="border border-ink px-2 py-1 align-top">
                  {j === 0 && links?.[i] ? (
                    <Link href={links[i]} className="whitespace-nowrap text-primary-700 underline-offset-2 hover:underline print:text-ink print:no-underline">
                      {cell}
                    </Link>
                  ) : (
                    cell
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {foot && (
          <tfoot>
            <tr>
              {foot.map((c, i) => (
                <td key={i} className="border border-ink px-2 py-1 font-bold">
                  {c}
                </td>
              ))}
            </tr>
          </tfoot>
        )}
      </table>
    </ScrollX>
  );
}
