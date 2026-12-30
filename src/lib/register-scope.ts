import "server-only";
import type { Prisma } from "@prisma/client";
import type { TenantDb } from "./tenant";
import { departmentCategories, type ModuleKey } from "./modules";
import { departmentOf, type Role } from "./roles";

/**
 * Extra filter on a register's entries for this user. Akshay Bhandar and the Stock room share the Stock in register,
 * so each sees only the stock-ins of its own kinds of items.
 */
export async function registerScope(db: TenantDb, module: ModuleKey, role: Role): Promise<Prisma.EntryWhereInput> {
  const allowed = departmentCategories(departmentOf(role));
  if (module !== "purchase" || !allowed) return {};
  const items = await db.item.findMany({ where: { category: { in: [...allowed] }, deletedAt: undefined }, select: { id: true } });
  return { lines: { some: { itemId: { in: items.map((i) => i.id) } } } };
}
