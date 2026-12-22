import "server-only";
import { Prisma } from "@prisma/client";
import type { TenantDb } from "./tenant";
import { MILK_ITEM_CODE } from "./modules";
import { normalizeUnit } from "./transfer-rules";

const MILK_NAMES = new Set(["milk", "दूध", "dudh", "doodh", "dudh (milk)"]);
/** Whether a material name (as typed at the gate) means milk. */
export const isMilkName = (name: string) => MILK_NAMES.has(name.trim().toLowerCase());

/**
 * The milk stock item (litres), made when first needed. An item called "milk" in litres that was added earlier
 * (for example when gate milk was accepted as a new item) becomes the milk item, so its stock is kept.
 */
export async function milkItemId(db: TenantDb, clientId: string): Promise<string> {
  const byCode = await db.item.findFirst({ where: { code: MILK_ITEM_CODE }, select: { id: true, active: true } });
  if (byCode) {
    if (!byCode.active) await db.item.update({ where: { id: byCode.id }, data: { active: true } });
    return byCode.id;
  }
  // Its unit may have been saved as typed at the gate ("litre").
  const active = await db.item.findMany({ where: { active: true }, select: { id: true, nameEn: true, nameMr: true, unit: true } });
  const named = active.find((i) => normalizeUnit(i.unit) === "l" && (isMilkName(i.nameEn) || isMilkName(i.nameMr)));
  try {
    if (named) {
      await db.item.update({ where: { id: named.id }, data: { code: MILK_ITEM_CODE, category: "DAIRY", unit: "l" } });
      return named.id;
    }
    const item = await db.item.create({ data: { clientId, code: MILK_ITEM_CODE, nameMr: "दूध", nameEn: "Milk", category: "DAIRY", unit: "l" } });
    return item.id;
  } catch (e) {
    // Two saves at the same moment: the other one made it.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      return (await db.item.findFirstOrThrow({ where: { code: MILK_ITEM_CODE }, select: { id: true } })).id;
    }
    throw e;
  }
}
