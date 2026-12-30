// Pure rules for incoming gate stock and department transfers. No imports, so they can be unit tested directly.

// Codes are kept as first saved, so old transfers and the department applications keep working: SCHOOL is shown as
// Dnyanmandir (ज्ञानमंदिर) and SRP as Navneet (नवनीत).
export const DEPARTMENTS = [
  "AKSHAY_BHANDAR",
  "SCHOOL",
  "MEDTRACK",
  "SRP",
  "STOCK_ROOM",
  "SWAGAT_KAKSHA",
  "PHP_OFFICE",
  "OTHER",
] as const;
export type Department = (typeof DEPARTMENTS)[number];
export const isDepartment = (v: unknown): v is Department => typeof v === "string" && (DEPARTMENTS as readonly string[]).includes(v);

/**
 * Departments recorded as received on the spot by the store user when nobody can confirm it: OTHER always, and the
 * Stock room, Swagat Kaksha and PHP Office while the client has no active login for them (once it has, that user
 * accepts or refuses what is sent, like Akshay Bhandar).
 */
export const RECORD_DEPARTMENTS = ["STOCK_ROOM", "SWAGAT_KAKSHA", "PHP_OFFICE", "OTHER"] as const;
export const isRecordDepartment = (d: string) => (RECORD_DEPARTMENTS as readonly string[]).includes(d);
/** "Other" needs the department's name typed in. Returns the cleaned name, or null when it is missing or not needed. */
export function otherDepartmentName(department: string, typed: string | null | undefined): string | null {
  if (department !== "OTHER") return null;
  const s = String(typed ?? "").trim().replace(/\s+/g, " ").slice(0, 80);
  return s || null;
}

export const TRANSFER_STATUSES = ["PENDING", "TRANSFERRED", "RECEIVED", "PARTIALLY_RECEIVED", "REJECTED", "FAILED"] as const;
export type TransferStatus = (typeof TRANSFER_STATUSES)[number];
/** Transfers whose quantity is no longer taken from the gate line (it can be allocated again). */
export const RELEASED_STATUSES: readonly TransferStatus[] = ["REJECTED", "FAILED"];

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Gate Register dates look like "22-Dec-26" (also "22-Dec-2026", "2026-12-22"). Returns YYYY-MM-DD or null. */
export function parseGateDate(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const m = /^(\d{1,2})[-/ ]([A-Za-z]{3})[A-Za-z]*[-/ ](\d{2}|\d{4})$/.exec(s);
  if (!m) return null;
  const mon = MONTHS.findIndex((x) => x.toLowerCase() === m[2].toLowerCase());
  if (mon < 0) return null;
  const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  const day = Number(m[1]);
  if (day < 1 || day > 31) return null;
  return `${year}-${String(mon + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Pattern matching gate `date` strings of one YYYY-MM month in the "22-Dec-26" style the Gate Register saves. */
export function gateMonthPattern(month: string): string {
  const [y, m] = month.split("-");
  return `^\\d{1,2}-${MONTHS[Number(m) - 1]}-(${y.slice(2)}|${y})$`;
}

export type GateLineInput = { index: number; material: string; qty: number; unit: string; category: string | null };

// The Gate Register app saves units as typed ("litre", "Kg", "nos", "डझन"); this app uses short codes.
const UNIT_NAMES: Record<string, string> = {
  l: "l", lt: "l", ltr: "l", ltrs: "l", litre: "l", litres: "l", liter: "l", liters: "l", "लिटर": "l", "लि": "l",
  ml: "ml", millilitre: "ml", milliliter: "ml",
  kg: "kg", kgs: "kg", kilo: "kg", kilos: "kg", kilogram: "kg", kilograms: "kg", "किलो": "kg", "कि": "kg",
  g: "g", gm: "g", gms: "g", gram: "g", grams: "g", "ग्रॅम": "g",
  piece: "piece", pieces: "piece", pc: "piece", pcs: "piece", nos: "piece", no: "piece", nag: "piece", "नग": "piece",
  dozen: "dozen", dozens: "dozen", dz: "dozen", doz: "dozen", "डझन": "dozen",
  packet: "packet", packets: "packet", pkt: "packet", "पाकीट": "packet", "पॅकेट": "packet",
  bag: "bag", bags: "bag", "पोते": "bag", "बॅग": "bag",
  set: "set", sets: "set", cylinder: "cylinder", cylinders: "cylinder",
};
/** A unit as typed at the gate turned into this app's unit code; unknown units are kept as typed. */
export function normalizeUnit(unit: string | null | undefined): string {
  const u = String(unit ?? "").trim();
  if (!u) return "piece";
  return UNIT_NAMES[u.toLowerCase().replace(/\.$/, "")] ?? u;
}

// MedTrack (Sanjivani) only takes counted medical units, from its own fixed list.
const MEDTRACK_UNITS: Record<string, string> = {
  tablet: "Tablets", tablets: "Tablets", tab: "Tablets", tabs: "Tablets", "गोळी": "Tablets", "गोळ्या": "Tablets",
  capsule: "Capsules", capsules: "Capsules", cap: "Capsules", caps: "Capsules", "कॅप्सूल": "Capsules",
  bottle: "Bottles", bottles: "Bottles", "बाटली": "Bottles", "बाटल्या": "Bottles",
  strip: "Strips", strips: "Strips", "स्ट्रिप": "Strips", "पट्टी": "Strips",
  ml: "Syrup (ml)", syrup: "Syrup (ml)", "सिरप": "Syrup (ml)",
  injection: "Injections", injections: "Injections", inj: "Injections", "इंजेक्शन": "Injections",
  sachet: "Sachets", sachets: "Sachets", "सॅशे": "Sachets",
  tube: "Tubes", tubes: "Tubes", "ट्यूब": "Tubes",
  drop: "Drops", drops: "Drops", "ड्रॉप्स": "Drops",
  inhaler: "Inhalers", inhalers: "Inhalers",
  piece: "Units", unit: "Units", units: "Units", packet: "Units", set: "Units", box: "Units", boxes: "Units",
};
/** The MedTrack unit for this app's (or the gate's) unit; null when MedTrack cannot take it (kg, litre, dozen…). */
export function medtrackUnit(unit: string): string | null {
  return MEDTRACK_UNITS[normalizeUnit(unit).toLowerCase().replace(/\.$/, "")] ?? null;
}

/** The usable material lines of a gate document's `donations` array (bad or empty rows are skipped, index kept). */
export function gateLines(donations: unknown): GateLineInput[] {
  if (!Array.isArray(donations)) return [];
  const out: GateLineInput[] = [];
  donations.forEach((d, index) => {
    if (!d || typeof d !== "object") return;
    const r = d as Record<string, unknown>;
    const material = String(r.material ?? r.name ?? "").trim();
    const qty = Number(r.quantity ?? r.qty);
    if (!material || !Number.isFinite(qty) || qty <= 0) return;
    const category = typeof r.category === "string" && r.category.trim() ? r.category.trim() : null;
    out.push({ index, material, qty, unit: normalizeUnit(r.unit as string | undefined), category });
  });
  return out;
}

const EPS = 1e-9;

// Report periods: a month, six months or a year, counted from the chosen first month.
export const REPORT_PERIODS = { month: 1, half: 6, year: 12 } as const;
export type ReportPeriod = keyof typeof REPORT_PERIODS;
export const isReportPeriod = (v: unknown): v is ReportPeriod => typeof v === "string" && v in REPORT_PERIODS;
/** The YYYY-MM months of a period starting at `first` (e.g. 2026-04 + year = 2026-04 … 2027-03). */
export function periodMonths(first: string, period: ReportPeriod): string[] {
  const [y, m] = first.split("-").map(Number);
  return Array.from({ length: REPORT_PERIODS[period] }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 + i, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  });
}
/** Default first month: this month; for six months April or October; for a year April (the financial year). */
export function defaultFirstMonth(period: ReportPeriod, today: string): string {
  const [y, m] = today.split("-").map(Number);
  if (period === "month") return `${y}-${String(m).padStart(2, "0")}`;
  if (period === "half") return m >= 10 ? `${y}-10` : m >= 4 ? `${y}-04` : `${y - 1}-10`;
  return m >= 4 ? `${y}-04` : `${y - 1}-04`;
}

export type PurchaseLineInput = { material: string; qty: number; unit: string; amount: number };
/** Problems with one purchase line (translation keys), or null when it is fine. The total price paid for the line is typed, in rupees. */
export function purchaseLineProblem(l: PurchaseLineInput, wholeUnits: ReadonlySet<string>): string | null {
  if (!l.material.trim()) return "purchases.materialRequired";
  if (!Number.isFinite(l.qty) || l.qty <= 0) return "transfers.qtyRequired";
  if (wholeUnits.has(l.unit) && Math.abs(l.qty - Math.round(l.qty)) > EPS) return "entries.wholeNumber";
  if (!Number.isFinite(l.amount) || l.amount <= 0) return "purchases.amountRequired";
  if (l.amount > 1e9) return "purchases.tooLarge";
  return null;
}
/** Price per unit worked out from the total price (rupees, 2 decimals). */
export const unitRate = (amount: number, qty: number) => (qty > 0 ? Math.round((amount / qty) * 100) / 100 : 0);
export const rupees = (n: number) => Math.round(n * 100) / 100;

export type AllocationState = "NONE" | "PARTIAL" | "FULL";
export function allocationState(qty: number, allocated: number): AllocationState {
  if (allocated <= EPS) return "NONE";
  return allocated + EPS >= qty ? "FULL" : "PARTIAL";
}
export const remaining = (qty: number, allocated: number) => Math.max(0, Math.round((qty - allocated) * 1e6) / 1e6);

/** Status after a department counts what arrived. Null = not allowed (nothing, or more than was sent). */
export function receivedStatus(sent: number, received: number): "RECEIVED" | "PARTIALLY_RECEIVED" | null {
  if (!Number.isFinite(received) || received <= 0 || received > sent + EPS) return null;
  return received + EPS >= sent ? "RECEIVED" : "PARTIALLY_RECEIVED";
}
