// Register definitions. Each paper register is configured here; one generic engine handles
// entry, approval, stock posting, listing, printing and export. Pure data so client and server share it.

import type { Role } from "./roles.ts";
export type { Role };

export const MODULE_KEYS = [
  "grain",
  "meals",
  "milk",
  "vegetables",
  "fruit",
  "personal",
  "cleaning",
  "utensils",
  "expenses",
  "purchase",
  "adjustment",
] as const;
export type ModuleKey = (typeof MODULE_KEYS)[number];

/**
 * How a register's lines move stock:
 * - sameday: bought and used the same day (IN + OUT of the same qty)               — vegetables, fruit
 * - out:     taken from stock (OUT consumption or distribution, see `outType`)     — grain, meals, personal items, cleaning
 * - kind:    each line picks a kind (purchase, issue, return, damage, ...)         — stock in, utensils, adjustment
 * - none:    no item lines                                                          — milk, expenses
 * Stock only comes in through the Stock in register (or a donation at the gate).
 */
export type LineMode = "sameday" | "out" | "kind" | "none";

export type FieldType = "text" | "textarea" | "number" | "select" | "date";
export type HeaderField = {
  name: string;
  type: FieldType;
  required?: boolean;
  options?: readonly string[];
  /** Only an admin can set it (e.g. medical officer verification). */
  adminOnly?: boolean;
  /** Translation namespace of a select's options. Default expenseCategories. */
  optionPrefix?: string;
};
export type LineExtra = "source" | "donorName" | "rate" | "acknowledged" | "note" | "expiryDate";

export type ModuleConfig = {
  key: ModuleKey;
  categories: readonly string[];
  lineMode: LineMode;
  kinds?: readonly string[];
  /** Ledger type for "out" lines: consumption (eaten/used up) or distribution (issued). Default distribution. */
  outType?: "consumption" | "distribution";
  /** Translation key for the single quantity input. Default entries.qty. */
  qtyLabel?: string;
  childCount: boolean;
  header: readonly HeaderField[];
  lineExtras: readonly LineExtra[];
  createRoles: readonly Role[];
  /** Shown on the home page as a register card. */
  listed: boolean;
};

export const CATEGORIES = [
  "GRAIN",
  "PULSES",
  "SPICES",
  "OIL",
  "DAIRY",
  "FUEL",
  "PROVISIONS",
  "VEGETABLE",
  "FRUIT",
  "PERSONAL",
  "CLEANING",
  "UTENSIL",
  "BEDDING",
  "STATIONERY",
  "OTHER",
] as const;
export const VEG_GROUPS = ["LEAFY", "FRUIT_VEG", "ROOTS", "MASALA"] as const;
// Nag (piece), kg and g are the units used most, so they come first.
export const UNITS = ["piece", "kg", "g", "l", "ml", "packet", "dozen", "bag", "set", "cylinder"] as const;
/** Units a quantity may be typed in for an item kept in a given unit (e.g. 250 g of an item kept in kg). */
export const UNIT_ALTERNATIVES: Record<string, Record<string, number>> = {
  kg: { kg: 1, g: 0.001 },
  g: { g: 1, kg: 1000 },
  l: { l: 1, ml: 0.001 },
  ml: { ml: 1, l: 1000 },
  // Fruit and eggs come by the dozen but are given out by the piece (nag), and the other way round.
  piece: { piece: 1, dozen: 12 },
  dozen: { dozen: 1, piece: 1 / 12 },
};
/** Whether a quantity in `from` units can be turned into `to` units without asking (kg and nag cannot). */
export const canConvert = (from: string, to: string) => from === to || !!UNIT_ALTERNATIVES[to]?.[from];
/** Converts a quantity typed in `entered` units to the item's own unit. Unknown pairs are left as they are. */
export function toItemUnit(qty: number, entered: string | null | undefined, itemUnit: string): number {
  const factor = entered ? UNIT_ALTERNATIVES[itemUnit]?.[entered] : undefined;
  return factor ? Math.round(qty * factor * 1e6) / 1e6 : qty;
}
/** Kinds of items the Stock room keeps (what its personal items, cleaning and utensils registers give out), plus Other. */
export const STOCK_ROOM_CATEGORIES = ["PERSONAL", "CLEANING", "UTENSIL", "BEDDING", "STATIONERY", "OTHER"] as const;
/** Kinds of items Akshay Bhandar (the kitchen store) keeps: food and gas. */
export const BHANDAR_CATEGORIES = ["GRAIN", "PULSES", "SPICES", "OIL", "DAIRY", "FUEL", "PROVISIONS", "VEGETABLE", "FRUIT"] as const;
/**
 * The item kinds a department keeps in stock, so each department sees only its own stock; null = all (the admin
 * and the store user).
 */
export function departmentCategories(department: string | null): readonly string[] | null {
  if (department === "STOCK_ROOM") return STOCK_ROOM_CATEGORIES;
  if (department === "AKSHAY_BHANDAR") return BHANDAR_CATEGORIES;
  return null;
}
/** Category for a new stock item when none valid was chosen: Other, or Provisions for Akshay Bhandar. */
export const fallbackCategory = (department: string | null) => (department === "AKSHAY_BHANDAR" ? "PROVISIONS" : "OTHER");
/** Value of the "Other" choice in drop-downs; the typed text is sent alongside. */
export const OTHER = "OTHER";
/**
 * Milk is a stock item: the milk register (and milk accepted from the gate) adds to it, and milk used is recorded in
 * the grain & provisions register, which takes it out of stock.
 */
export const MILK_ITEM_CODE = "MILK";
export const EXPENSE_CATEGORIES = ["SERVICE", "PURCHASE", "MAINTENANCE", "UTILITY", "MEDICAL", "OTHER"] as const;
/** The four meals of the day; each is its own Meal Register entry with the items used for it. */
export const MEALS = ["breakfast", "lunch", "snack", "dinner"] as const;
/** Food the kitchen cooks with (what a meal can take from stock). */
const FOOD = ["GRAIN", "PULSES", "SPICES", "OIL", "DAIRY", "PROVISIONS", "VEGETABLE", "FRUIT"] as const;

const PROVISIONS = ["GRAIN", "PULSES", "SPICES", "OIL", "DAIRY", "FUEL", "PROVISIONS"] as const;
// The admin views (stock adjustments are the admin's own). Each department records in its own registers.
const STORE: readonly Role[] = ["STORE_USER"];
// Akshay Bhandar's registers: its own user records them.
const BHANDAR: readonly Role[] = ["BHANDAR_USER"];
// Stock room, maintenance, Matruvan & clothes: personal items given out, cleaning material and utensils used.
const STOCK_ROOM: readonly Role[] = ["STOCK_ROOM_USER"];

export const MODULES: Record<ModuleKey, ModuleConfig> = {
  grain: {
    key: "grain",
    categories: PROVISIONS,
    lineMode: "out",
    outType: "consumption",
    qtyLabel: "entries.outQty",
    childCount: true,
    header: [],
    lineExtras: [],
    createRoles: BHANDAR,
    listed: true,
  },
  // One entry per meal: which meal, what was cooked, and the items used for it (taken out of stock).
  // Entries saved before this (one per day with four menus, no items) are still shown as they were.
  meals: {
    key: "meals",
    categories: FOOD,
    lineMode: "out",
    outType: "consumption",
    qtyLabel: "entries.usedQty",
    childCount: true,
    header: [
      { name: "meal", type: "select", options: MEALS, required: true, optionPrefix: "entries.fields" },
      { name: "menu", type: "textarea", required: true },
    ],
    lineExtras: [],
    createRoles: BHANDAR,
    listed: true,
  },
  milk: {
    key: "milk",
    categories: [],
    lineMode: "none",
    childCount: false,
    // Quantity only: the register shows date, litres ordered and who entered it.
    header: [{ name: "milkQty", type: "number", required: true }],
    lineExtras: [],
    createRoles: BHANDAR,
    listed: true,
  },
  vegetables: {
    key: "vegetables",
    categories: ["VEGETABLE"],
    lineMode: "sameday",
    childCount: true,
    header: [],
    lineExtras: [],
    createRoles: BHANDAR,
    listed: true,
  },
  fruit: {
    key: "fruit",
    categories: ["FRUIT"],
    lineMode: "sameday",
    childCount: true,
    header: [],
    lineExtras: ["source", "donorName"],
    createRoles: BHANDAR,
    listed: true,
  },
  personal: {
    key: "personal",
    categories: ["PERSONAL"],
    lineMode: "out",
    childCount: true,
    header: [],
    lineExtras: ["acknowledged", "note"],
    createRoles: STOCK_ROOM,
    listed: true,
  },
  cleaning: {
    key: "cleaning",
    categories: ["CLEANING"],
    lineMode: "out",
    childCount: false,
    header: [
      { name: "workerName", type: "text", required: true },
      { name: "medicalOfficerName", type: "text", adminOnly: true },
      { name: "medicalOfficerDate", type: "date", adminOnly: true },
    ],
    lineExtras: ["note"],
    createRoles: STOCK_ROOM,
    listed: true,
  },
  utensils: {
    key: "utensils",
    categories: ["UTENSIL", "BEDDING", "STATIONERY"],
    lineMode: "kind",
    kinds: ["issue", "return", "damage", "loss"],
    childCount: false,
    header: [{ name: "issuedTo", type: "text" }],
    lineExtras: ["note"],
    createRoles: STOCK_ROOM,
    listed: true,
  },
  expenses: {
    key: "expenses",
    categories: [],
    lineMode: "none",
    childCount: false,
    header: [
      { name: "description", type: "text", required: true },
      { name: "category", type: "select", options: EXPENSE_CATEGORIES, required: true },
      { name: "perHeadRate", type: "number" },
      { name: "headcount", type: "number" },
      { name: "total", type: "number", required: true },
      { name: "paidBy", type: "text" },
      { name: "billNo", type: "text" },
    ],
    lineExtras: [],
    createRoles: STORE,
    listed: true,
  },
  purchase: {
    key: "purchase",
    categories: CATEGORIES,
    lineMode: "kind",
    kinds: ["purchase", "donation", "opening"],
    childCount: false,
    header: [
      { name: "supplier", type: "text" },
      { name: "billNo", type: "text" },
    ],
    lineExtras: ["rate", "donorName", "expiryDate"],
    createRoles: STOCK_ROOM,
    listed: true,
  },
  adjustment: {
    key: "adjustment",
    categories: CATEGORIES,
    lineMode: "kind",
    kinds: ["adjust_in", "adjust_out"],
    childCount: false,
    header: [{ name: "reason", type: "text", required: true }],
    lineExtras: ["note"],
    createRoles: ["ADMIN"],
    listed: true,
  },
};

/**
 * The item kinds a register offers to this user. The Stock room records in Stock in too, but only for its own kinds
 * of items (personal, cleaning, utensils, bedding, stationery, other), never food.
 */
export function registerCategories(module: ModuleKey, role: Role): readonly string[] {
  const cats = MODULES[module].categories as readonly string[];
  return role === "STOCK_ROOM_USER" ? cats.filter((c) => (STOCK_ROOM_CATEGORIES as readonly string[]).includes(c)) : cats;
}

export function isModuleKey(v: string): v is ModuleKey {
  return (MODULE_KEYS as readonly string[]).includes(v);
}

/** Kinds that add to stock; all others remove. */
export const IN_KINDS = new Set(["purchase", "donation", "opening", "return", "adjust_in"]);

/** Ledger movement type for a line kind. */
export function kindToType(kind: string): string {
  if (kind === "issue") return "distribution";
  if (kind === "adjust_in" || kind === "adjust_out") return "adjustment";
  return kind;
}
