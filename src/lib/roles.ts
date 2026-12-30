// Roles and what each may open. Pure and edge-safe: the middleware, the server and the client all use it.

export const ROLES = ["STORE_USER", "BHANDAR_USER", "STOCK_ROOM_USER", "SWAGAT_USER", "OFFICE_USER", "ADMIN"] as const;
export type Role = (typeof ROLES)[number];

export const isRole = (v: unknown): v is Role => (ROLES as readonly unknown[]).includes(v);

/** Registers kept by Akshay Bhandar (the kitchen store). */
export const BHANDAR_MODULES = ["grain", "meals", "milk", "vegetables", "fruit"] as const;
/** Registers kept by the Stock room (stock room, maintenance, Matruvan & clothes): what they give out and use. */
export const STOCK_ROOM_MODULES = ["personal", "cleaning", "utensils"] as const;

/**
 * Departments with a login of their own, and that login's role. Material sent to them waits until their user
 * accepts or refuses it. (SRP, MedTrack and the School decide in their own applications.)
 */
export const DEPARTMENT_ROLES = {
  AKSHAY_BHANDAR: "BHANDAR_USER",
  STOCK_ROOM: "STOCK_ROOM_USER",
  SWAGAT_KAKSHA: "SWAGAT_USER",
  PHP_OFFICE: "OFFICE_USER",
} as const satisfies Record<string, Role>;
export type LoginDepartment = keyof typeof DEPARTMENT_ROLES;
export const LOGIN_DEPARTMENTS = Object.keys(DEPARTMENT_ROLES) as LoginDepartment[];

/** The department a department user works for (null for the store user and the admin). */
export function departmentOf(role: Role): LoginDepartment | null {
  return LOGIN_DEPARTMENTS.find((d) => DEPARTMENT_ROLES[d] === role) ?? null;
}

/** Departments whose accepted material goes into this app's stock (the others only confirm what arrived). */
export const STOCK_DEPARTMENTS = ["AKSHAY_BHANDAR", "STOCK_ROOM"] as const;
export const keepsStock = (department: string) => (STOCK_DEPARTMENTS as readonly string[]).includes(department);

/**
 * The Akshay Bhandar user works only in the kitchen store: its registers, Sahbhojan, gas cylinders, the material
 * sent to it, and stock. Every other page is closed to them.
 */
const BHANDAR_PATHS = [
  "/",
  ...BHANDAR_MODULES.map((m) => `/registers/${m}`),
  "/registers/purchase",
  "/sahbhojan",
  "/cylinders",
  "/receive",
  "/stock",
  "/notifications",
  "/settings",
  "/api/notifications",
];

/** Every department user: their dashboard, the material sent to them, notifications and their own settings. */
const DEPARTMENT_PATHS = ["/", "/receive", "/notifications", "/settings", "/api/notifications"];

/**
 * The Stock room (maintenance) user also keeps its registers (what is given out and used), Stock in (what comes in),
 * and its stock balances and monthly statement.
 */
const STOCK_ROOM_PAGES = [...STOCK_ROOM_MODULES.map((m) => `/registers/${m}`), "/registers/purchase", "/stock"];
const STOCK_ROOM_PATHS = [...DEPARTMENT_PATHS, ...STOCK_ROOM_PAGES];

/**
 * The store user works the central inventory only: the dashboard and its four pages (incoming material, internal
 * transfers, purchases, reports), plus notifications and their own settings.
 */
const STORE_PATHS = ["/", "/incoming", "/transfers", "/purchases", "/reports", "/notifications", "/settings", "/api/notifications"];

/**
 * Pages the admin does not see: Akshay Bhandar's and the Stock room's registers (each department runs its own), and
 * accepting material. The admin does see all the stock (balances, item ledgers, monthly statement) of every department.
 */
const ADMIN_HIDDEN_PATHS = [
  ...BHANDAR_MODULES.map((m) => `/registers/${m}`),
  "/sahbhojan",
  "/donations",
  "/cylinders",
  "/receive",
  ...STOCK_ROOM_PAGES.filter((p) => p !== "/stock"),
];

const under = (pathname: string, paths: readonly string[]) =>
  paths.some((p) => (p === "/" ? pathname === "/" : pathname === p || pathname.startsWith(`${p}/`)));

/** Registers taken out of use (2026-12-30: Expenses). Their saved entries stay in the database, but no one opens them. */
const REMOVED_PATHS = ["/registers/expenses"];

/** Whether a role may open a page. Pages also check what each role may do on them. */
export function canOpen(role: Role, pathname: string): boolean {
  if (under(pathname, REMOVED_PATHS)) return false;
  if (role === "ADMIN") return !under(pathname, ADMIN_HIDDEN_PATHS);
  if (role === "STORE_USER") return under(pathname, STORE_PATHS);
  // A department user opens a single transfer to accept it; the page itself checks it was sent to their department.
  if (pathname.startsWith("/transfers/")) return true;
  if (role === "BHANDAR_USER") return under(pathname, BHANDAR_PATHS);
  if (role === "STOCK_ROOM_USER") return under(pathname, STOCK_ROOM_PATHS);
  return under(pathname, DEPARTMENT_PATHS);
}

/**
 * Who accepts material sent to a department: the department's own user when it has a login, the store user for the
 * others (SRP, MedTrack and the School then decide in their own applications).
 */
export function canReceiveFor(role: Role, department: string): boolean {
  const own = DEPARTMENT_ROLES[department as LoginDepartment];
  return own ? role === own : role === "STORE_USER";
}

/**
 * Who works the central inventory: records purchases and sends incoming material (gate donations, purchases) to
 * departments. The store user and the admin both do (departments without a login are kept here by either).
 */
export const handlesInventory = (role: Role) => role === "STORE_USER" || role === "ADMIN";

/** Who records in the Akshay Bhandar registers, Sahbhojan and gas cylinders: its own user. */
export const recordsBhandar = (role: Role) => role === "BHANDAR_USER";
