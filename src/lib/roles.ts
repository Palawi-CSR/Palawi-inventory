// Roles and what each may open. Pure and edge-safe: the middleware, the server and the client all use it.

export const ROLES = ["STORE_USER", "BHANDAR_USER", "ADMIN"] as const;
export type Role = (typeof ROLES)[number];

export const isRole = (v: unknown): v is Role => (ROLES as readonly unknown[]).includes(v);

/** Registers kept by Akshay Bhandar (the kitchen store). */
export const BHANDAR_MODULES = ["grain", "meals", "milk", "vegetables", "fruit"] as const;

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

/** Whether a role may open a page. Only the Akshay Bhandar user is limited here; pages check the rest themselves. */
export function canOpen(role: Role, pathname: string): boolean {
  if (role !== "BHANDAR_USER") return true;
  // A single transfer is opened to accept it; the page itself checks it was sent to Akshay Bhandar.
  if (pathname.startsWith("/transfers/")) return true;
  return BHANDAR_PATHS.some((p) => (p === "/" ? pathname === "/" : pathname === p || pathname.startsWith(`${p}/`)));
}

/** Who accepts material sent to a department: Akshay Bhandar's own user, the store user for the others (for now). */
export function canReceiveFor(role: Role, department: string): boolean {
  return department === "AKSHAY_BHANDAR" ? role === "BHANDAR_USER" : role === "STORE_USER";
}

/**
 * Who works the central inventory: records purchases and sends incoming material (gate donations, purchases) to
 * departments. The store user and the admin both do (departments without a login are kept here by either).
 */
export const handlesInventory = (role: Role) => role === "STORE_USER" || role === "ADMIN";

/** Who records in the Akshay Bhandar registers, Sahbhojan and gas cylinders. */
export const recordsBhandar = (role: Role) => role === "STORE_USER" || role === "BHANDAR_USER";
