// Adds sample records to every register so the app is easy to understand and demonstrate:
// at least 15 entries per register over the last ~3 weeks, plus sample gate visits and donations.
// Stock balances stay consistent (all quantities go through the normal stock ledger). Sample text is written as
// "मराठी / English" and the app shows the reader's half. The ids of all sample records are kept in the
// demo_records collection, and `--remove` deletes exactly those records again.
//
// Run:    node scripts/demo-data.mts                  (add)
//         node scripts/demo-data.mts --add-missing    (add only sample groups not there yet: sahbhojan, milk, gas)
//         node scripts/demo-data.mts --remove         (remove all sample records)
import { randomUUID } from "node:crypto";
import { PrismaClient, type Prisma } from "@prisma/client";
import { linesToMovements, type Line } from "../src/lib/stock.ts";
import type { ModuleKey } from "../src/lib/modules.ts";
import { addDays, followUpDateFor, type FollowUpChoice } from "../src/lib/sahbhojan-rules.ts";

try {
  process.loadEnvFile();
} catch {
  // .env is optional when variables come from the environment.
}

const prisma = new PrismaClient();

const client = await prisma.client.findUniqueOrThrow({ where: { code: "PALAWI" } });
const institution = await prisma.institution.findFirstOrThrow({ where: { clientId: client.id, code: "PHP-PANDHARPUR" } });
const base = { clientId: client.id, institutionId: institution.id };

// The ids of every sample record live in a separate "demo_records" collection (one document per collection),
// so the records themselves carry no visible marker and removal deletes exactly those ids, nothing else.
const REGISTRY = "demo_records";
async function registry(): Promise<Record<string, string[]>> {
  const r = (await prisma.$runCommandRaw({ find: REGISTRY, filter: {} })) as unknown as { cursor: { firstBatch: { _id: string; ids: string[] }[] } };
  return Object.fromEntries(r.cursor.firstBatch.map((d) => [d._id, d.ids]));
}

if (process.argv.includes("--remove")) {
  const reg = await registry();
  const ids = (name: string) => reg[name] ?? [];
  const m = await prisma.stockMovement.deleteMany({ where: { entryId: { in: ids("entries") } } });
  const a = await prisma.auditLog.deleteMany({ where: { id: { in: ids("audit_logs") } } });
  const d = await prisma.donation.deleteMany({ where: { id: { in: ids("donations") } } });
  const sb = await prisma.sahbhojan.deleteMany({ where: { id: { in: ids("sahbhojan") } } });
  const v = await prisma.visit.deleteMany({ where: { id: { in: ids("visits") } } });
  const vr = await prisma.visitor.deleteMany({ where: { id: { in: ids("visitors") } } });
  const e = await prisma.entry.deleteMany({ where: { id: { in: [...ids("entries"), ...ids("milk_entries")] } } });
  const gf = await prisma.gasFill.deleteMany({ where: { id: { in: ids("gas_fills") } } });
  const gc = await prisma.gasCylinder.deleteMany({ where: { id: { in: ids("gas_cylinders") } } });
  if (Object.keys(reg).length) await prisma.$runCommandRaw({ drop: REGISTRY });
  console.log(`Removed ${e.count} entries, ${m.count} stock movements, ${v.count} visits, ${vr.count} visitors, ${d.count} donations, ${sb.count} sahbhojan, ${gc.count} gas cylinders, ${gf.count} gas fills, ${a.count} audit rows.`);
  await prisma.$disconnect();
  process.exit(0);
}

// Sample sahbhojan bookings around today: last year's meals whose yearly follow-up call is due now, upcoming meals,
// one meal not yet marked served, one cancelled, and one donor who was called and booked again.
async function addSahbhojan(): Promise<string[]> {
  const store = await prisma.user.findFirstOrThrow({ where: { clientId: client.id, role: "STORE_USER", active: true }, orderBy: { createdAt: "asc" } });
  const today = new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
  const asDate = (d: string) => new Date(`${d}T00:00:00Z`);
  type S = [name: string, offset: number, reason: string, meal: string, status: string, followUp: FollowUpChoice, outcome?: "BOOKED" | "DECLINED", note?: string];
  // offset: days from today (negative = past)
  const SAMPLES: S[] = [
    ["श्री. सुरेश पाटील", -353, "BIRTHDAY", "DINNER", "SERVED", "YEAR"],
    ["सौ. मीना कुलकर्णी", -348, "MEMORIAL", "DINNER", "SERVED", "YEAR"],
    ["श्री. अमोल देशमुख", -345, "WEDDING_ANNIVERSARY", "DINNER", "SERVED", "YEAR"],
    ["श्री. राजेंद्र शिंदे", -325, "BIRTHDAY", "LUNCH", "SERVED", "YEAR"],
    ["रोटरी क्लब, पंढरपूर", -395, "FESTIVAL", "DINNER", "SERVED", "YEAR", "DECLINED"],
    ["सौ. कविता जोशी", -368, "BIRTHDAY", "DINNER", "SERVED", "YEAR", "BOOKED"],
    ["सौ. कविता जोशी", 3, "BIRTHDAY", "DINNER", "SCHEDULED", "YEAR"],
    ["श्री. प्रकाश मोरे", 0, "BIRTHDAY", "DINNER", "SCHEDULED", "YEAR"],
    ["सौ. अंजली पवार", 2, "WEDDING_ANNIVERSARY", "LUNCH", "SCHEDULED", "YEAR"],
    ["लायन्स क्लब, सोलापूर", 5, "FESTIVAL", "DINNER", "SCHEDULED", "SIX_MONTHS"],
    ["श्री. संदीप गायकवाड", 14, "MEMORIAL", "DINNER", "SCHEDULED", "YEAR"],
    ["सौ. शुभांगी माने", 21, "BIRTHDAY", "BREAKFAST", "SCHEDULED", "YEAR"],
    ["श्री. विजय काळे", -2, "BIRTHDAY", "DINNER", "SCHEDULED", "YEAR"],
    ["श्री. नितीन जाधव", -6, "OTHER", "DINNER", "CANCELLED", "NONE", undefined, "घरगुती अडचण, पुढच्या महिन्यात देणार / Family reason, will give next month"],
    ["सौ. पूजा शिंदे", -20, "BIRTHDAY", "DINNER", "SERVED", "SIX_MONTHS"],
    ["श्री. महेश कुलकर्णी", -85, "OTHER", "LUNCH", "SERVED", "THREE_MONTHS"],
    ["श्री. आनंद पाटील", -45, "MEMORIAL", "DINNER", "SERVED", "NONE"],
  ];
  const ids = SAMPLES.map(() => randomUUID());
  const rows: Prisma.SahbhojanCreateManyInput[] = SAMPLES.map(([donorName, offset, reason, meal, status, followUp, outcome, note], i) => {
    const date = addDays(today, offset);
    const call = status === "CANCELLED" ? null : followUpDateFor(date, followUp);
    const booked = outcome === "BOOKED";
    return {
      id: ids[i],
      ...base,
      donorName,
      mobile: `98220${String(10001 + i).slice(-5)}`,
      reason,
      date: asDate(date),
      meal,
      status,
      notes: note ?? null,
      followUpDate: call ? asDate(call) : null,
      followUpStatus: call ? (outcome ?? "DUE") : null,
      followedUpAt: outcome ? asDate(addDays(today, -10)) : null,
      // The booked-again donor's next meal is the sample right after it.
      nextId: booked ? ids[i + 1] : null,
      previousId: i > 0 && SAMPLES[i - 1][6] === "BOOKED" ? ids[i - 1] : null,
      createdById: store.id,
      createdByName: store.name,
      createdAt: asDate(addDays(today, Math.min(offset, 0) - 7)),
    };
  });
  await prisma.sahbhojan.createMany({ data: rows });
  return ids;
}

// Sample milk register: one approved order a day for the last three weeks. (Approved only: a deployment still on
// older code lists pending entries of every register and would not know this one.)
async function addMilk(): Promise<string[]> {
  const [store, admin] = await Promise.all([
    prisma.user.findFirstOrThrow({ where: { clientId: client.id, role: "STORE_USER", active: true }, orderBy: { createdAt: "asc" } }),
    prisma.user.findFirstOrThrow({ where: { clientId: client.id, role: "ADMIN", active: true }, orderBy: { createdAt: "asc" } }),
  ]);
  const today = new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
  const rows: Prisma.EntryCreateManyInput[] = [];
  for (let back = 20; back >= 0; back--) {
    const date = new Date(`${addDays(today, -back)}T00:00:00Z`);
    const qty = 10 + ((back * 7) % 5); // 10–14 litres
    const approved = true;
    rows.push({
      id: randomUUID(),
      ...base,
      module: "milk",
      date,
      status: approved ? "APPROVED" : "PENDING",
      fields: { milkQty: qty, milkRate: 56, milkAmount: qty * 56, dairyName: "गोकुळ डेअरी / Gokul Dairy" },
      lines: [],
      createdById: store.id,
      createdByName: store.name,
      createdAt: new Date(date.getTime() + 2 * 3600000),
      ...(approved ? { approvedById: admin.id, approvedByName: admin.name, approvedAt: new Date(date.getTime() + 10 * 3600000) } : {}),
    });
  }
  await prisma.entry.createMany({ data: rows });
  return rows.map((r) => r.id!);
}

// Sample gas cylinders numbered 1–6 at different stages: full in store (one short-filled), on the main stove,
// on low flame, empty, and one never filled; with two months of history.
async function addGas(): Promise<{ cylinders: string[]; fills: string[] }> {
  const store = await prisma.user.findFirstOrThrow({ where: { clientId: client.id, role: "STORE_USER", active: true }, orderBy: { createdAt: "asc" } });
  const today = new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
  const at = (offset: number | null) => (offset === null ? null : new Date(`${addDays(today, offset)}T00:00:00Z`));
  // [tag, capacity, empty weight, fills: [filled, gas, started, mainEnd, left at main end, ended]] (offsets in days, negative = past)
  type F = [number, number, number | null, number | null, number | null, number | null];
  const CYL: [string, number, number, F[]][] = [
    ["1", 14.2, 15.8, [[-70, 14.2, -68, -48, 0.9, -45], [-40, 14.2, -22, -3, 1.2, null]]],
    ["2", 14.2, 16.1, [[-60, 14.1, -45, -24, 0.1, -24], [-20, 14.2, -2, null, null, null]]],
    ["3", 14.2, 15.5, [[-50, 14.2, -24, -6, 0.8, -3]]],
    ["4", 14.2, 15.9, [[-12, 13.4, null, null, null, null]]],
    ["5", 14.2, 16.0, [[-35, 14.2, -34, -14, 0.6, -10], [-8, 14.2, null, null, null, null]]],
    ["6", 19, 18.4, []],
  ];
  const cylinders: Prisma.GasCylinderCreateManyInput[] = [];
  const fills: Prisma.GasFillCreateManyInput[] = [];
  for (const [tag, capacityKg, emptyWeight, list] of CYL) {
    const cid = randomUUID();
    cylinders.push({ id: cid, ...base, tag, capacityKg, emptyWeight, createdById: store.id, createdByName: store.name, createdAt: at(-75)! });
    for (const [filled, gas, started, mainEnd, left, ended] of list) {
      const status = ended !== null ? "EMPTY" : mainEnd !== null ? "LOW_FLAME" : started !== null ? "IN_USE" : "FULL";
      const mainEndWeight = left !== null ? Math.round((emptyWeight + left) * 100) / 100 : null;
      fills.push({
        id: randomUUID(),
        ...base,
        cylinderId: cid,
        filledOn: at(filled)!,
        emptyWeight,
        fullWeight: Math.round((emptyWeight + gas) * 100) / 100,
        supplier: "भारत गॅस एजन्सी / Bharat Gas agency",
        amount: 905,
        startedOn: at(started),
        mainEndOn: at(mainEnd),
        mainEndWeight,
        endedOn: at(ended),
        endWeight: ended !== null ? (ended === mainEnd ? mainEndWeight : emptyWeight) : null,
        status,
        createdById: store.id,
        createdByName: store.name,
        createdAt: at(filled)!,
      });
    }
  }
  await prisma.gasCylinder.createMany({ data: cylinders });
  await prisma.gasFill.createMany({ data: fills });
  return { cylinders: cylinders.map((c) => c.id!), fills: fills.map((f) => f.id!) };
}

if (process.argv.includes("--add-missing")) {
  const reg = await registry();
  const done: string[] = [];
  if (!reg.sahbhojan) {
    const ids = await addSahbhojan();
    await prisma.$runCommandRaw({ insert: REGISTRY, documents: [{ _id: "sahbhojan", ids }] });
    done.push(`${ids.length} sahbhojan bookings`);
  }
  if (!reg.milk_entries) {
    const ids = await addMilk();
    await prisma.$runCommandRaw({ insert: REGISTRY, documents: [{ _id: "milk_entries", ids }] });
    done.push(`${ids.length} milk entries`);
  }
  if (!reg.gas_cylinders) {
    const g = await addGas();
    await prisma.$runCommandRaw({ insert: REGISTRY, documents: [{ _id: "gas_cylinders", ids: g.cylinders }, { _id: "gas_fills", ids: g.fills }] });
    done.push(`${g.cylinders.length} gas cylinders with ${g.fills.length} fills`);
  }
  console.log(done.length ? `Added ${done.join(", ")}.` : "All sample groups already exist.");
  await prisma.$disconnect();
  process.exit(0);
}

if (Object.keys(await registry()).length) {
  console.log("Sample records already exist. Run with --remove first to recreate them.");
  await prisma.$disconnect();
  process.exit(0);
}
const admin = await prisma.user.findFirstOrThrow({ where: { clientId: client.id, role: "ADMIN", active: true }, orderBy: { createdAt: "asc" } });
const store = await prisma.user.findFirstOrThrow({ where: { clientId: client.id, role: "STORE_USER", active: true }, orderBy: { createdAt: "asc" } });
const items = await prisma.item.findMany({ where: { clientId: client.id, active: true } });
const byCode = new Map(items.map((i) => [i.code, i]));
const id = (code: string) => {
  const i = byCode.get(code);
  if (!i) throw new Error(`Item ${code} not found`);
  return i.id;
};

// Days are counted back from today in India.
const todayIST = new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
const day = (back: number) => new Date(new Date(`${todayIST}T00:00:00Z`).getTime() - back * 86400000);
const at = (back: number, hour: number) => new Date(day(back).getTime() + (hour - 5.5) * 3600000);
const pick = <T,>(list: readonly T[], i: number) => list[i % list.length];

const entries: Prisma.EntryCreateManyInput[] = [];
const moves: Prisma.StockMovementCreateManyInput[] = [];
const audits: Prisma.AuditLogCreateManyInput[] = [];
const balance = new Map<string, number>();

type DemoLine = Line & { rate?: number | null; amount?: number | null; donorName?: string | null; acknowledged?: boolean | null; note?: string | null; expiryDate?: Date | null };

/** One register entry with its stock movements. Approved unless `pending`. Refuses to let stock go negative. */
function add(module: ModuleKey, back: number, opts: { lines?: DemoLine[]; fields?: Record<string, unknown>; childCount?: number; remarks?: string; pending?: boolean; byAdmin?: boolean }) {
  const entryId = randomUUID();
  const status = opts.pending ? "PENDING" : "APPROVED";
  const author = opts.byAdmin ? admin : store;
  const created = at(back, 10 + (entries.length % 8));
  const lines = (opts.lines ?? []).map((l) => ({
    itemId: l.itemId ?? null,
    inQty: l.inQty ?? null,
    outQty: l.outQty ?? null,
    kind: l.kind ?? null,
    source: l.source ?? null,
    donorName: l.donorName ?? null,
    rate: l.rate ?? null,
    amount: l.rate != null ? Math.round(l.rate * (l.inQty ?? l.outQty ?? 0) * 100) / 100 : null,
    expiryDate: l.expiryDate ?? null,
    acknowledged: l.acknowledged ?? null,
    note: l.note ?? null,
  }));
  for (const m of linesToMovements(module, lines)) {
    const next = (balance.get(m.itemId) ?? 0) + (m.direction === "IN" ? m.qty : -m.qty);
    if (next < -1e-9) throw new Error(`Sample data would make ${m.itemId} negative in ${module} (${back} days ago)`);
    balance.set(m.itemId, next);
    moves.push({ ...base, itemId: m.itemId, qty: m.qty, direction: m.direction, type: m.type, module, entryId, date: day(back), status, createdAt: created });
  }
  entries.push({
    id: entryId,
    ...base,
    module,
    date: day(back),
    status,
    childCount: opts.childCount ?? null,
    fields: (opts.fields ?? {}) as Prisma.InputJsonValue,
    lines,
    remarks: opts.remarks ?? "नमुना नोंद / Sample record",
    createdById: author.id,
    createdByName: author.name,
    ...(status === "APPROVED" ? { approvedById: admin.id, approvedByName: admin.name, approvedAt: at(back, 19) } : {}),
    createdAt: created,
  });
  audits.push({ id: randomUUID(), clientId: client.id, institutionId: institution.id, userId: author.id, action: "create", entity: "Entry", entityId: entryId, newValue: { module }, createdAt: created });
  if (status === "APPROVED") audits.push({ id: randomUUID(), clientId: client.id, institutionId: institution.id, userId: admin.id, action: "approve", entity: "Entry", entityId: entryId, createdAt: at(back, 19) });
}

const children = (back: number) => 28 + ((back * 7) % 6); // 28–33 children present

// ---- Stock in: opening stock, then purchases and donations ----------------------------------
const OPENING: Record<string, number> = {
  WHEAT: 80, WHEAT_FLOUR: 80, JOWAR: 50, JOWAR_FLOUR: 40, RICE: 100, RAVA: 15, POHA: 15,
  TUR_DAL: 30, MOONG_DAL: 15, CHANA_DAL: 15, MASOOR_DAL: 10, MATKI: 10, MOONG: 10, CHANA: 10, GROUNDNUT: 12,
  SUGAR: 40, JAGGERY: 15, SALT: 15, OIL: 45, JEERA: 3, MOHRI: 3, TURMERIC: 3, CHILLI_POWDER: 4, GODA_MASALA: 3,
  MILK: 0, GAS: 4,
  SHIRT: 60, SHORTS: 60, PANT: 50, VEST: 60, TOWEL: 50, FROCK: 30, SLIPPERS: 60, SHOES: 40, SOCKS: 80,
  BATH_SOAP: 120, TOOTHPASTE: 60, TOOTHBRUSH: 60, HAIR_OIL: 40, COMB: 40,
  PHENYL: 20, TOILET_CLEANER: 12, BLEACH: 15, DETERGENT: 30, DISHWASH: 40, BROOM: 15, MOP: 8, BUCKET: 10,
  PLATE: 80, BOWL: 80, GLASS: 80, CONTAINER: 30, BOX: 15, MATTRESS: 40, SATRANJI: 30, BEDSHEET: 80, BLANKET: 60, PILLOW: 45,
  PENCIL: 150, PEN: 150, NOTEBOOK: 200, ERASER: 80, SHARPENER: 80, SCHOOL_BAG: 40,
};
add("purchase", 21, {
  fields: { supplier: "प्रारंभिक साठा मोजणी / Opening stock count" },
  lines: Object.entries(OPENING).filter(([, q]) => q > 0).map(([code, q]) => ({ itemId: id(code), kind: "opening", inQty: q })),
  remarks: "महिन्याच्या सुरुवातीचा साठा / Opening stock",
});
const SUPPLIERS = ["विठ्ठल किराणा स्टोअर्स, पंढरपूर", "श्री गजानन ट्रेडर्स", "पंढरपूर कृषी उत्पन्न बाजार", "महालक्ष्मी सुपर मार्केट", "स्वामी समर्थ एजन्सी"];
const DONORS = ["श्री. सुरेश पाटील", "सौ. मीना कुलकर्णी", "रोटरी क्लब, पंढरपूर", "श्री. अमोल देशमुख", "लायन्स क्लब, सोलापूर", "श्री. राजेंद्र शिंदे"];
const PURCHASES: { back: number; lines: [string, number, number?][]; donation?: boolean }[] = [
  { back: 20, lines: [["RICE", 50, 42], ["TUR_DAL", 10, 125]] },
  { back: 19, lines: [["OIL", 15, 145], ["SUGAR", 20, 44]] },
  { back: 18, lines: [["WHEAT_FLOUR", 25], ["RICE", 25]], donation: true },
  { back: 17, lines: [["GAS", 2, 905]] },
  { back: 16, lines: [["MOONG_DAL", 10, 118], ["CHANA_DAL", 10, 92], ["GROUNDNUT", 5, 130]] },
  { back: 15, lines: [["BATH_SOAP", 48, 28], ["TOOTHPASTE", 24, 55]] },
  { back: 14, lines: [["JOWAR", 25], ["WHEAT", 25]], donation: true },
  { back: 12, lines: [["PHENYL", 10, 85], ["DETERGENT", 10, 95], ["DISHWASH", 20, 12]] },
  { back: 11, lines: [["NOTEBOOK", 100], ["PEN", 60], ["PENCIL", 60]], donation: true },
  { back: 10, lines: [["WHEAT_FLOUR", 30, 38], ["JOWAR_FLOUR", 15, 40]] },
  { back: 9, lines: [["TURMERIC", 1, 240], ["CHILLI_POWDER", 2, 280], ["GODA_MASALA", 1, 320], ["JEERA", 1, 360]] },
  { back: 8, lines: [["SLIPPERS", 30], ["TOWEL", 20]], donation: true },
  { back: 6, lines: [["RICE", 40, 44], ["SUGAR", 15, 44], ["SALT", 10, 22]] },
  { back: 5, lines: [["GAS", 2, 905], ["OIL", 10, 145]] },
  { back: 3, lines: [["BLANKET", 20], ["BEDSHEET", 20]], donation: true },
  { back: 1, lines: [["TUR_DAL", 15, 128], ["POHA", 10, 56], ["RAVA", 10, 48]] },
  { back: 0, lines: [["OIL", 15], ["RICE", 25]], donation: true },
];
PURCHASES.forEach((p, i) => {
  const donor = pick(DONORS, i);
  add("purchase", p.back, {
    fields: p.donation ? {} : { supplier: pick(SUPPLIERS, i), billNo: `B-${2400 + i * 7}` },
    lines: p.lines.map(([code, qty, rate]) => ({
      itemId: id(code),
      kind: p.donation ? "donation" : "purchase",
      inQty: qty,
      rate: p.donation ? null : rate ?? null,
      donorName: p.donation ? donor : null,
      expiryDate: ["OIL", "TUR_DAL", "MOONG_DAL", "POHA", "RAVA"].includes(code) ? day(p.back - 120) : null,
    })),
    remarks: p.donation ? `देणगी — ${donor} / Donated goods` : "खरेदी बिलाप्रमाणे / As per purchase bill",
    pending: p.back <= 1,
  });
});

// ---- Grain & provisions register: daily consumption for the whole home -----------------------
for (let back = 18; back >= 0; back--) {
  const lines: DemoLine[] = [
    { itemId: id("RICE"), outQty: 3.5 },
    { itemId: id(back % 2 ? "WHEAT_FLOUR" : "JOWAR_FLOUR"), outQty: 4 },
    { itemId: id(back % 3 ? "TUR_DAL" : "MOONG_DAL"), outQty: 1.2 },
    { itemId: id("OIL"), outQty: 0.9 },
    { itemId: id("SUGAR"), outQty: 0.8 },
    { itemId: id("SALT"), outQty: 0.25 },
  ];
  if (back % 4 === 0) lines.push({ itemId: id("POHA"), outQty: 1.5 });
  if (back % 5 === 0) lines.push({ itemId: id("TURMERIC"), outQty: 0.1 }, { itemId: id("CHILLI_POWDER"), outQty: 0.15 });
  if (back % 6 === 0) lines.push({ itemId: id("GAS"), outQty: 1 });
  add("grain", back, { childCount: children(back), lines, remarks: "दैनंदिन वापर / Daily use", pending: back <= 1 });
}

// ---- Meals register: menus only ---------------------------------------------------------------
const BREAKFAST = ["पोहे, चहा / Poha, tea", "उपमा, दूध / Upma, milk", "शिरा, दूध / Sheera, milk", "इडली-चटणी / Idli-chutney", "थालीपीठ, दूध / Thalipeeth, milk"];
const LUNCH = ["पोळी, वरण-भात, बटाटा भाजी / Chapati, dal-rice, potato", "भाकरी, पिठले, भात / Bhakri, pithla, rice", "पोळी, मटकी उसळ, भात / Chapati, matki usal, rice", "पोळी, पालक डाळ, भात / Chapati, palak dal, rice", "मसाले भात, कढी / Masale bhat, kadhi"];
const SNACK = ["केळी / Banana", "शेंगदाणा लाडू / Groundnut laddoo", "चिवडा / Chivda", "फळे / Fruit", "बिस्किटे, दूध / Biscuits, milk"];
const DINNER = ["भाकरी, वांगी भाजी, वरण / Bhakri, brinjal, dal", "पोळी, कोबी भाजी, भात / Chapati, cabbage, rice", "खिचडी, कढी / Khichdi, kadhi", "पोळी, भेंडी भाजी, वरण-भात / Chapati, bhindi, dal-rice", "भाकरी, मेथी भाजी, आमटी / Bhakri, methi, amti"];
for (let back = 18; back >= 0; back--) {
  add("meals", back, {
    childCount: children(back),
    fields: { breakfast: pick(BREAKFAST, back), lunch: pick(LUNCH, back + 1), snack: pick(SNACK, back + 2), dinner: pick(DINNER, back + 3) },
    remarks: "आजचा आहार / Today's menu",
    pending: back <= 1,
  });
}

// ---- Vegetables and fruit: bought and used the same day ---------------------------------------
const VEG = ["PALAK", "METHI", "BRINJAL", "TOMATO", "CAULIFLOWER", "CABBAGE", "BHINDI", "DUDHI", "POTATO", "ONION", "CARROT", "GARLIC", "GINGER", "GREEN_CHILLI", "KOTHIMBIR"];
for (let back = 17; back >= 0; back--) {
  add("vegetables", back, {
    childCount: children(back),
    lines: [
      { itemId: id(pick(VEG, back)), outQty: 3 },
      { itemId: id(pick(VEG, back + 5)), outQty: 2.5 },
      { itemId: id("ONION"), outQty: 2 },
      { itemId: id(pick(["TOMATO", "POTATO"], back)), outQty: 2 },
      { itemId: id(pick(["KOTHIMBIR", "GREEN_CHILLI", "GINGER"], back)), outQty: 0.25 },
    ].filter((l, i, all) => all.findIndex((x) => x.itemId === l.itemId) === i),
    remarks: "भाजी मंडईतून खरेदी / Bought at the vegetable market",
    pending: back <= 1,
  });
}
const FRUIT = ["BANANA", "APPLE", "POMEGRANATE", "CHIKOO", "CUSTARD_APPLE", "GUAVA", "ORANGE"];
for (let back = 17; back >= 1; back--) {
  const donated = back % 3 === 0;
  const code = pick(FRUIT, back);
  add("fruit", back, {
    childCount: children(back),
    lines: [{ itemId: id(code), outQty: code === "BANANA" ? 4 : 5, source: donated ? "donated" : "purchased", donorName: donated ? pick(DONORS, back) : null }],
    remarks: donated ? "देणगीतून मिळालेली फळे / Donated fruit" : "मुलांसाठी फळे / Fruit for the children",
    pending: back <= 1,
  });
}

// ---- Monthly personal items: issued by item and quantity (no child records) -------------------
const PERSONAL: [string, number, string][] = [
  ["BATH_SOAP", 30, "महिन्याचा साबण / Monthly soap"], ["TOOTHPASTE", 15, "दोन मुलांना एक / One per two children"], ["TOOTHBRUSH", 30, "नवीन ब्रश / New brushes"],
  ["SHIRT", 10, "शाळेचा गणवेश / School uniform"], ["SHORTS", 10, "शाळेचा गणवेश / School uniform"], ["SLIPPERS", 12, "फाटलेल्या बदली / Replacing worn ones"],
  ["TOWEL", 10, ""], ["HAIR_OIL", 8, ""], ["COMB", 10, ""], ["SOCKS", 20, "शाळेसाठी / For school"], ["VEST", 15, ""],
  ["FROCK", 6, "मुलींसाठी / For girls"], ["SHOES", 8, "शाळेचे बूट / School shoes"], ["PANT", 8, ""], ["BATH_SOAP", 28, ""], ["TOOTHPASTE", 12, ""],
];
PERSONAL.forEach(([code, qty, note], i) => {
  const back = 15 - i;
  add("personal", back, {
    childCount: children(back),
    lines: [{ itemId: id(code), outQty: qty, acknowledged: back > 1, note: note || null }],
    remarks: "मुलांना वाटप / Issued to children",
    pending: back <= 1,
  });
});

// ---- Cleaning supplies: issued to a named worker ----------------------------------------------
const WORKERS = ["सुनीता जाधव", "रमेश पवार", "लता गायकवाड", "संगीता माने"];
const CLEAN: [string, number][][] = [
  [["PHENYL", 1], ["BROOM", 1]], [["TOILET_CLEANER", 1]], [["DETERGENT", 2], ["DISHWASH", 3]], [["BLEACH", 1]], [["PHENYL", 1], ["MOP", 1]],
  [["DISHWASH", 3]], [["DETERGENT", 2]], [["PHENYL", 1], ["TOILET_CLEANER", 0.5]], [["BUCKET", 1]], [["BLEACH", 0.5], ["BROOM", 1]],
  [["DISHWASH", 4]], [["DETERGENT", 2], ["PHENYL", 1]], [["TOILET_CLEANER", 1]], [["MOP", 1], ["BLEACH", 0.5]], [["PHENYL", 1.5]], [["DISHWASH", 3], ["DETERGENT", 1]],
];
CLEAN.forEach((lines, i) => {
  const back = 15 - i;
  const checked = back > 2 && i % 2 === 0;
  add("cleaning", back, {
    fields: { workerName: pick(WORKERS, i), ...(checked ? { medicalOfficerName: "डॉ. अनिल भोसले", medicalOfficerDate: day(back).toISOString().slice(0, 10) } : {}) },
    lines: lines.map(([code, q]) => ({ itemId: id(code), outQty: q })),
    remarks: "स्वच्छतेसाठी दिले / Issued for cleaning",
    pending: back <= 1,
  });
});

// ---- Utensils, bedding and stationery: issue, return, damage, loss ---------------------------
const UTENSILS: [string, string, number, string, string][] = [
  ["issue", "PLATE", 10, "स्वयंपाकघर / Kitchen", ""], ["issue", "BOWL", 10, "स्वयंपाकघर / Kitchen", ""], ["issue", "NOTEBOOK", 40, "शाळकरी मुले / School children", "सहामाही / Term start"],
  ["issue", "PEN", 30, "शाळकरी मुले / School children", ""], ["return", "PLATE", 4, "स्वयंपाकघर / Kitchen", "सहलीनंतर परत / Back after picnic"], ["damage", "GLASS", 3, "भोजन कक्ष / Dining hall", "फुटले / Broken"],
  ["issue", "BLANKET", 15, "मुलांची खोली १ / Dormitory 1", "हिवाळा / Winter"], ["issue", "BEDSHEET", 15, "मुलांची खोली १ / Dormitory 1", ""], ["issue", "MATTRESS", 4, "मुलांची खोली २ / Dormitory 2", ""],
  ["loss", "SCHOOL_BAG", 1, "शाळकरी मुले / School children", "हरवली / Lost"], ["issue", "PENCIL", 30, "अभ्यासिका / Study room", ""], ["issue", "ERASER", 20, "अभ्यासिका / Study room", ""],
  ["return", "BLANKET", 2, "मुलांची खोली २ / Dormitory 2", ""], ["issue", "CONTAINER", 5, "स्वयंपाकघर / Kitchen", ""], ["damage", "PLATE", 2, "स्वयंपाकघर / Kitchen", "वाकले / Bent"],
  ["issue", "PILLOW", 10, "मुलांची खोली २ / Dormitory 2", ""],
];
UTENSILS.forEach(([kind, code, qty, to, note], i) => {
  const back = 15 - i;
  const isIn = kind === "return";
  add("utensils", back, {
    fields: { issuedTo: to },
    lines: [{ itemId: id(code), kind, ...(isIn ? { inQty: qty } : { outQty: qty }), note: note || null }],
    remarks: "वस्तू नोंद / Item movement",
    pending: back <= 1,
  });
});

// ---- Expenses -----------------------------------------------------------------------------------
const EXPENSES: [string, string, number, number?, number?][] = [
  ["वीज बिल / Electricity bill", "UTILITY", 4860], ["पाणी टँकर / Water tanker", "UTILITY", 1200], ["डॉक्टर तपासणी / Doctor check-up", "MEDICAL", 1500],
  ["औषधे / Medicines", "MEDICAL", 2350], ["पिठाची गिरणी — दळण / Flour mill grinding", "SERVICE", 640, 4, 160], ["केस कापणे / Haircuts", "SERVICE", 1500, 50, 30],
  ["नळ दुरुस्ती / Plumbing repair", "MAINTENANCE", 950], ["रंगकाम साहित्य / Paint material", "MAINTENANCE", 3200], ["शाळा सहल बस / School trip bus", "OTHER", 4500],
  ["गॅस शेगडी दुरुस्ती / Gas stove repair", "MAINTENANCE", 450], ["इंटरनेट बिल / Internet bill", "UTILITY", 699], ["कपडे शिलाई / Tailoring", "SERVICE", 1800, 30, 60],
  ["प्रथमोपचार पेटी / First-aid kit", "MEDICAL", 780], ["झेरॉक्स / Photocopies", "OTHER", 320], ["फळे — स्थानिक बाजार / Fruit — local market", "PURCHASE", 1150], ["दिवाळी फराळ साहित्य / Diwali snacks material", "PURCHASE", 3600],
];
EXPENSES.forEach(([description, category, total, headcount, perHeadRate], i) => {
  const back = 15 - i;
  add("expenses", back, {
    fields: { description, category, total, ...(headcount ? { headcount, perHeadRate } : {}), paidBy: pick(["रोख / Cash", "UPI", "बँक / Bank"], i), billNo: `E-${510 + i}` },
    remarks: "खर्च नोंद / Expense",
    pending: back <= 1,
  });
});

// ---- Stock adjustments (admin only): month-end physical count corrections ---------------------
const ADJUST: [string, string, number, string][] = [
  ["adjust_out", "RICE", 1.5, "उंदरांमुळे नुकसान / Damaged by rats"], ["adjust_out", "SUGAR", 0.5, "मुंग्या लागल्या / Ant-infested"], ["adjust_in", "SALT", 1, "मोजणीत जास्त आढळले / Extra found in count"],
  ["adjust_out", "OIL", 0.5, "गळती / Leakage"], ["adjust_out", "WHEAT_FLOUR", 1, "ओलसर झाले / Got damp"], ["adjust_in", "DISHWASH", 2, "मोजणीत जास्त आढळले / Extra found in count"],
  ["adjust_out", "POHA", 0.5, "मुदत संपली / Expired"], ["adjust_out", "BATH_SOAP", 2, "मोजणीत कमी / Short in count"], ["adjust_in", "NOTEBOOK", 5, "जुना साठा सापडला / Old stock found"],
  ["adjust_out", "JOWAR", 1, "कीड लागली / Pest damage"], ["adjust_out", "GLASS", 2, "फुटलेले काढले / Broken removed"], ["adjust_in", "TOWEL", 2, "धुलाईतून परत / Back from laundry"],
  ["adjust_out", "MOONG_DAL", 0.5, "कीड लागली / Pest damage"], ["adjust_out", "DETERGENT", 0.5, "ओलसर झाले / Got damp"], ["adjust_in", "PEN", 4, "मोजणीत जास्त आढळले / Extra found in count"],
  ["adjust_out", "GROUNDNUT", 0.5, "खराब झाले / Spoiled"],
];
ADJUST.forEach(([kind, code, qty, reason], i) => {
  const back = 15 - i;
  add("adjustment", back, {
    fields: { reason },
    lines: [{ itemId: id(code), kind, ...(kind === "adjust_in" ? { inQty: qty } : { outQty: qty }) }],
    remarks: "प्रत्यक्ष मोजणीनुसार / As per physical count",
    pending: back <= 1,
    byAdmin: true,
  });
});

// ---- Gate register: visits, some with donations ------------------------------------------------
const VISITORS: [string, string, string, string, string?, number?][] = [
  ["अजय कदम", "9822011101", "पंढरपूर", "VISIT"], ["सौ. स्वाती जोशी", "9822011102", "सोलापूर", "BIRTHDAY"], ["के.बी.पी. महाविद्यालय विद्यार्थी", "9822011103", "पंढरपूर", "SCHOOL_COLLEGE"],
  ["श्री. सुरेश पाटील", "9822011104", "पंढरपूर", "DONATION", "CASH", 5000], ["सौ. मीना कुलकर्णी", "9822011105", "पुणे", "DONATION", "CLOTH"], ["महेश गवळी", "9822011106", "करकंब", "MAINTENANCE"],
  ["रोटरी क्लब, पंढरपूर", "9822011107", "पंढरपूर", "FOOD_MEAL", "MEAL"], ["प्रिया देशपांडे", "9822011108", "सांगोला", "VISIT"], ["श्री. अमोल देशमुख", "9822011109", "मंगळवेढा", "DONATION", "CASH", 2100],
  ["विनायक माळी", "9822011110", "पंढरपूर", "RELATIVE"], ["लायन्स क्लब, सोलापूर", "9822011111", "सोलापूर", "DONATION", "FOOD_GRAIN"], ["सौ. अर्चना शिंदे", "9822011112", "बार्शी", "BIRTHDAY"],
  ["राहुल बोचरे", "9822011113", "करकंब", "VISIT"], ["श्री. राजेंद्र शिंदे", "9822011114", "पंढरपूर", "DONATION", "CASH", 1100], ["स्नेहा पवार", "9822011115", "अकलूज", "ACCOMPANY"],
  ["दत्तात्रय लोंढे", "9822011116", "पंढरपूर", "VISIT"],
];
const counterName = (d: Date) => {
  const y = d.getUTCMonth() >= 3 ? d.getUTCFullYear() : d.getUTCFullYear() - 1;
  return { fy: `${y}-${String((y + 1) % 100).padStart(2, "0")}`, name: `receipt:${y}-${String((y + 1) % 100).padStart(2, "0")}` };
};
const visitIds: string[] = [];
const visitorIds: string[] = [];
const donationIds: string[] = [];
for (const [i, [name, mobile, address, purpose, donationType, amount]] of VISITORS.entries()) {
  const back = 16 - i;
  const pending = back <= 1;
  const visitor = await prisma.visitor.create({
    data: { ...base, key: `demo:${mobile}`, name, mobile, address, visitCount: 1, firstVisitAt: day(back), lastVisitAt: day(back) },
  });
  const visit = await prisma.visit.create({
    data: {
      ...base,
      visitorId: visitor.id,
      date: day(back),
      serialNo: 1,
      time: `${String(10 + (i % 7)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`,
      visitorName: name,
      mobile,
      address,
      purpose,
      purposeRaw: purpose,
      extraRemark: "नमुना भेट / Sample visit",
      flags: [],
      status: pending ? "PENDING" : "APPROVED",
      createdById: store.id,
      ...(pending ? {} : { approvedById: admin.id, approvedAt: at(back, 19) }),
      createdAt: at(back, 11),
    },
  });
  visitorIds.push(visitor.id);
  visitIds.push(visit.id);
  if (donationType) {
    let receiptNo: string | null = null;
    if (!pending) {
      const c = counterName(day(back));
      const n = await prisma.counter.upsert({
        where: { clientId_name: { clientId: client.id, name: c.name } },
        create: { clientId: client.id, name: c.name, value: 1 },
        update: { value: { increment: 1 } },
      });
      receiptNo = `${client.code}/${c.fy}/${String(n.value).padStart(4, "0")}`;
    }
    const description =
      donationType === "CASH" ? "रोख देणगी / Cash donation" : donationType === "CLOTH" ? "मुलांचे कपडे २ पिशव्या / Children's clothes, 2 bags" : donationType === "MEAL" ? "मुलांना एक वेळचे जेवण / One meal for the children" : "गहू व तांदूळ / Wheat and rice";
    const donation = await prisma.donation.create({
      data: {
        ...base,
        visitId: visit.id,
        date: day(back),
        donorName: name,
        donorMobile: mobile,
        donorAddress: address,
        type: donationType,
        description,
        amount: amount ?? null,
        receiptNo,
        status: pending ? "PENDING" : "APPROVED",
        createdById: store.id,
        createdAt: at(back, 11),
      },
    });
    donationIds.push(donation.id);
  }
}

await prisma.entry.createMany({ data: entries });
await prisma.stockMovement.createMany({ data: moves });
await prisma.auditLog.createMany({ data: audits });
const sahbhojanIds = await addSahbhojan();
const milkIds = await addMilk();
const gas = await addGas();
await prisma.$runCommandRaw({
  insert: REGISTRY,
  documents: [
    { _id: "entries", ids: entries.map((e) => e.id!) },
    { _id: "audit_logs", ids: audits.map((a) => a.id!) },
    { _id: "visits", ids: visitIds },
    { _id: "visitors", ids: visitorIds },
    { _id: "donations", ids: donationIds },
    { _id: "sahbhojan", ids: sahbhojanIds },
    { _id: "milk_entries", ids: milkIds },
    { _id: "gas_cylinders", ids: gas.cylinders },
    { _id: "gas_fills", ids: gas.fills },
  ],
});

const perModule = new Map<string, number>();
for (const e of entries) perModule.set(e.module, (perModule.get(e.module) ?? 0) + 1);
console.log(`Added ${entries.length} register entries (${[...perModule].map(([m, n]) => `${m} ${n}`).join(", ")}), ${moves.length} stock movements, ${visitIds.length} visits, ${donationIds.length} donations, ${sahbhojanIds.length} sahbhojan bookings, ${milkIds.length} milk entries, ${gas.cylinders.length} gas cylinders.`);
await prisma.$disconnect();
