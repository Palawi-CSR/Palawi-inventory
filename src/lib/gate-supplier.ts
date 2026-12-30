import "server-only";
import type { TenantDb } from "./tenant";
import { gateDonors } from "./gate-source";

type EntryLike = { id: string; fields: unknown };

/** Stock-ins taken in from the gate used to save "Gate PLW-000059" as the supplier; the number is not shown any more. */
const OLD_GATE_SUPPLIER = /^Gate\s+\S+/;

/**
 * Who gave the material, for Stock in entries taken in from the gate whose saved supplier is still the gate
 * registration number: entry id → donor name ("Gate" when the donor cannot be read). Other entries are left out.
 */
export async function gateSupplierNames(db: TenantDb, entries: EntryLike[]): Promise<Map<string, string>> {
  const old = entries
    .map((e) => ({ id: e.id, f: (e.fields ?? {}) as { supplier?: unknown; transferId?: unknown } }))
    .filter((e) => typeof e.f.supplier === "string" && OLD_GATE_SUPPLIER.test(e.f.supplier) && typeof e.f.transferId === "string");
  if (!old.length) return new Map();
  const transfers = await db.transfer.findMany({ where: { id: { in: old.map((e) => e.f.transferId as string) } }, select: { id: true, gateEntryId: true } });
  const gateOf = new Map(transfers.map((t) => [t.id, t.gateEntryId]));
  const donors = await gateDonors(transfers.map((t) => t.gateEntryId).filter((v): v is string => !!v)).catch(() => new Map<string, string>());
  return new Map(
    old.map((e) => {
      const gateId = gateOf.get(e.f.transferId as string);
      return [e.id, (gateId && donors.get(gateId)) || "Gate"];
    }),
  );
}
