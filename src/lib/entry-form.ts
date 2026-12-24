// Parses and validates a submitted register entry against its register config. Pure (tested).
import { IN_KINDS, MODULES, OTHER, UNITS, type ModuleKey, type Role } from "./modules.ts";

export const SOURCES = ["purchased", "donated", "other"] as const;

export type LineInput = {
  itemId: string;
  inQty: number | null;
  outQty: number | null;
  kind: string | null;
  source: string | null;
  donorName: string | null;
  rate: number | null;
  amount: number | null;
  expiryDate: string | null;
  acknowledged: boolean | null;
  note: string | null;
  /** Unit the quantity was typed in (g for an item kept in kg); converted to the item's unit before saving. */
  enteredUnit?: string | null;
  /** "Other" item: a name typed by the user; the item is found or added to the item list when saving. */
  newItemName?: string | null;
  newItemUnit?: string | null;
};

export type EntryInput = {
  date: string;
  childCount: number | null;
  fields: Record<string, string | number | null>;
  lines: LineInput[];
  remarks: string | null;
};

export type ParseOutcome = { ok: true; data: EntryInput } | { ok: false; errors: Record<string, string> };

const s = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const num = (v: unknown): number | null | "bad" => {
  const t = s(v);
  if (!t) return null;
  const n = Number(t.replace(/,/g, ""));
  return Number.isFinite(n) ? n : "bad";
};

/** `raw` is the nested object from formToObject(); `today` is YYYY-MM-DD in India time. */
export function parseEntry(module: ModuleKey, raw: Record<string, unknown>, role: Role, today: string): ParseOutcome {
  const cfg = MODULES[module];
  const errors: Record<string, string> = {};

  const date = s(raw.date);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) errors.date = "required";
  else if (date > today) errors.date = "entries.futureDate";

  let childCount: number | null = null;
  if (cfg.childCount) {
    const c = num(raw.childCount);
    if (c === null) errors.childCount = "required";
    else if (c === "bad" || !Number.isInteger(c) || c < 0 || c > 1000) errors.childCount = "invalid";
    else childCount = c;
  }

  const fieldsRaw = (raw.fields ?? {}) as Record<string, unknown>;
  const fields: Record<string, string | number | null> = {};
  for (const f of cfg.header) {
    if (f.adminOnly && role !== "ADMIN") continue;
    const key = `fields.${f.name}`;
    if (f.type === "number") {
      const n = num(fieldsRaw[f.name]);
      if (n === "bad" || (typeof n === "number" && n < 0)) errors[key] = "invalid";
      else fields[f.name] = n;
    } else {
      const v = s(fieldsRaw[f.name]);
      if (f.type === "select" && v && !f.options?.includes(v)) errors[key] = "invalid";
      else if (f.type === "date" && v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) errors[key] = "invalid";
      else if (v.length > 2000) errors[key] = "tooLong:2000";
      else fields[f.name] = v || null;
    }
    if (f.required && (fields[f.name] === null || fields[f.name] === undefined) && !errors[key]) {
      // Expenses: total can be worked out from rate x headcount.
      if (!(module === "expenses" && f.name === "total")) errors[key] = "required";
    }
  }
  if (module === "expenses" && !errors["fields.total"]) {
    const rate = fields.perHeadRate, count = fields.headcount;
    if (fields.total == null && typeof rate === "number" && typeof count === "number") fields.total = rate * count;
    if (fields.total == null) errors["fields.total"] = "required";
  }
  if (module === "meals" && !cfg.header.some((f) => fields[f.name])) errors["fields.breakfast"] = "entries.mealRequired";
  // Milk is quantity only (no price): the register just tracks litres ordered per day.
  if (module === "milk" && !errors["fields.milkQty"] && !(typeof fields.milkQty === "number" && fields.milkQty > 0)) {
    errors["fields.milkQty"] = "entries.qtyRequired";
  }

  const lines: LineInput[] = [];
  if (cfg.lineMode !== "none") {
    const rawLines = raw.lines && typeof raw.lines === "object" ? Object.entries(raw.lines as Record<string, Record<string, unknown>>) : [];
    rawLines.sort((a, b) => Number(a[0]) - Number(b[0]));
    for (const [idx, l] of rawLines) {
      const p = `lines.${idx}`;
      const isNew = s(l.itemId) === OTHER;
      const itemId = isNew ? "" : s(l.itemId);
      const newItemName = isNew ? s(l.newItemName).slice(0, 100) : "";
      const newItemUnit = isNew ? s(l.newItemUnit) === OTHER ? s(l.newItemUnitOther).slice(0, 20) : s(l.newItemUnit) : "";
      const inQ = num(l.inQty), outQ = num(l.outQty), qty = num(l.qty), amount = num(l.amount);
      const empty = !itemId && !isNew && inQ === null && outQ === null && qty === null;
      if (empty) continue;
      if (!itemId && !isNew) errors[`${p}.itemId`] = "required";
      if (isNew && !newItemName) errors[`${p}.newItemName`] = "required";
      if (isNew && !newItemUnit) errors[`${p}.newItemUnit`] = "required";
      else if (isNew && !(UNITS as readonly string[]).includes(newItemUnit) && s(l.newItemUnit) !== OTHER) errors[`${p}.newItemUnit`] = "invalid";
      for (const [k, v] of [["inQty", inQ], ["outQty", outQ], ["qty", qty], ["amount", amount]] as const) {
        if (v === "bad" || (typeof v === "number" && v < 0)) errors[`${p}.${k}`] = "invalid";
      }
      const kind = s(l.kind) || null;
      if (cfg.lineMode === "kind" && (!kind || !cfg.kinds?.includes(kind))) errors[`${p}.kind`] = "required";
      const source = s(l.source) || null;
      if (source && !(SOURCES as readonly string[]).includes(source)) errors[`${p}.source`] = "invalid";

      // Normalise to inQty/outQty according to the line mode; a single "qty" input is used where there is one number.
      let inQty = typeof inQ === "number" ? inQ : null;
      let outQty = typeof outQ === "number" ? outQ : null;
      const q = typeof qty === "number" ? qty : null;
      if (cfg.lineMode === "sameday") {
        inQty = q;
        outQty = q;
      }
      if (cfg.lineMode === "out") {
        // Registers that only take from stock never add to it (stock comes in through Stock in).
        inQty = null;
        outQty = q ?? outQty;
      }
      if (cfg.lineMode === "kind") {
        const isIn = kind ? IN_KINDS.has(kind) : false;
        inQty = isIn ? q : null;
        outQty = isIn ? null : q;
      }
      if (!(inQty && inQty > 0) && !(outQty && outQty > 0) && !Object.keys(errors).some((k) => k.startsWith(`${p}.`))) {
        errors[`${p}.qty`] = "entries.qtyRequired";
      }
      // The total price paid for the line is typed; the rate per unit is worked out from it.
      const paid = typeof amount === "number" && amount > 0 ? Math.round(amount * 100) / 100 : null;
      const lineQty = inQty ?? outQty ?? 0;
      const r = paid !== null && lineQty > 0 ? Math.round((paid / lineQty) * 100) / 100 : null;
      lines.push({
        itemId,
        inQty,
        outQty,
        kind,
        source: cfg.lineExtras.includes("source") ? source ?? "purchased" : null,
        donorName: s(l.donorName) || null,
        rate: r,
        amount: r !== null ? paid : null,
        expiryDate: /^\d{4}-\d{2}-\d{2}$/.test(s(l.expiryDate)) ? s(l.expiryDate) : null,
        acknowledged: cfg.lineExtras.includes("acknowledged") ? l.acknowledged === "on" || l.acknowledged === "true" : null,
        note: s(l.note).slice(0, 500) || null,
        enteredUnit: s(l.unit) || null,
        newItemName: newItemName || null,
        newItemUnit: newItemUnit || null,
      });
    }
    if (lines.length === 0 && !Object.keys(errors).some((k) => k.startsWith("lines."))) errors.lines = "entries.lineRequired";
    const ids = lines.map((l) => l.itemId || (l.newItemName ? `new:${l.newItemName.toLowerCase()}` : "")).filter(Boolean);
    if (cfg.lineMode !== "kind" && new Set(ids).size !== ids.length) errors.lines = "entries.duplicateItem";
  }

  const remarks = s(raw.remarks).slice(0, 2000) || null;
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, data: { date, childCount, fields, lines, remarks } };
}

/** Today's date (YYYY-MM-DD) in India. */
export function todayIST(now = new Date()): string {
  return now.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}
