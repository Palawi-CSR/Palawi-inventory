import "server-only";
import { MongoClient, ObjectId, type Collection, type Document } from "mongodb";
import { prisma } from "./db";
import { gateLines, gateMonthPattern, parseGateDate, type GateLineInput } from "./transfer-rules";

// Read-only access to the Gate Register app's visits (Palawi-CSR.gate_register on the shared cluster).
// Gate entries are never copied into this app's database: pages read them from there.

const globalForGate = globalThis as unknown as { gateClient?: Promise<MongoClient> };

function gateCollection(): Promise<Collection<Document>> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is not set");
  globalForGate.gateClient ??= new MongoClient(uri, { readPreference: "secondaryPreferred", appName: "palawi-inventory" }).connect();
  return globalForGate.gateClient.then((c) => c.db(process.env.GATE_DB || "Palawi-CSR").collection("gate_register"));
}

/** The gate database belongs to one organisation (Palawi); other clients of this app never see it. */
const clientCodes = new Map<string, string | null>();
export async function gateEnabled(clientId: string): Promise<boolean> {
  if (!clientCodes.has(clientId)) {
    const c = await prisma.client.findUnique({ where: { id: clientId }, select: { code: true } });
    clientCodes.set(clientId, c?.code ?? null);
  }
  return clientCodes.get(clientId) === (process.env.GATE_CLIENT_CODE || "PALAWI");
}

export type GateEntry = {
  id: string;
  ref: string | null;
  /** YYYY-MM-DD; the day the entry was saved when the gate date cannot be read. */
  day: string;
  donorName: string;
  purpose: string | null;
  remark: string | null;
  createdAt: Date;
  lines: GateLineInput[];
};

const HAS_MATERIALS = { "donations.0": { $exists: true } };
const PROJECTION = { registrationId: 1, date: 1, visitorName: 1, remarks: 1, extraRemark: 1, donations: 1 };

function toEntry(d: Document): GateEntry {
  const id = (d._id as ObjectId).toHexString();
  const createdAt = (d._id as ObjectId).getTimestamp();
  return {
    id,
    ref: typeof d.registrationId === "string" ? d.registrationId : null,
    day: parseGateDate(d.date) ?? createdAt.toISOString().slice(0, 10),
    donorName: String(d.visitorName ?? "").trim(),
    purpose: typeof d.remarks === "string" ? d.remarks : null,
    remark: typeof d.extraRemark === "string" && d.extraRemark.trim() ? d.extraRemark.trim() : null,
    createdAt,
    lines: gateLines(d.donations),
  };
}

/**
 * Gate entries with materials whose gate date falls in a YYYY-MM month, newest first.
 * The gate date is text, so it cannot use an index; instead only entries saved from a month before that month
 * onwards are read (by `_id`, which is indexed and holds the time saved). An entry is saved on or after the day of
 * the visit (or entered late), never weeks before it, so none is missed, and the register is not read in full.
 */
export async function gateEntriesForMonth(month: string): Promise<GateEntry[]> {
  const col = await gateCollection();
  const [y, m] = month.split("-").map(Number);
  const savedFrom = ObjectId.createFromTime(Math.floor(Date.UTC(y, m - 1, 1) / 1000) - 31 * 86400);
  const docs = await col
    .find({ _id: { $gte: savedFrom }, ...HAS_MATERIALS, date: { $regex: gateMonthPattern(month), $options: "i" } }, { projection: PROJECTION })
    .sort({ _id: -1 })
    .limit(1000)
    .toArray();
  return docs.map(toEntry).filter((e) => e.lines.length > 0);
}

export async function gateEntry(id: string): Promise<GateEntry | null> {
  if (!ObjectId.isValid(id)) return null;
  const col = await gateCollection();
  const d = await col.findOne({ _id: new ObjectId(id) }, { projection: PROJECTION });
  return d ? toEntry(d) : null;
}

/** Who gave each of the given gate entries (one read for a whole page of transfers): id → donor name. */
export async function gateDonors(ids: string[]): Promise<Map<string, string>> {
  const valid = [...new Set(ids)].filter((id) => ObjectId.isValid(id));
  if (!valid.length) return new Map();
  const col = await gateCollection();
  const docs = await col.find({ _id: { $in: valid.map((id) => new ObjectId(id)) } }, { projection: { visitorName: 1 } }).toArray();
  return new Map(docs.map((d) => [(d._id as ObjectId).toHexString(), String(d.visitorName ?? "").trim()]));
}

/** Gate entries with materials saved after the given entry (all recent ones when none), oldest first. */
export async function gateEntriesAfter(lastId: string | null, limit = 50): Promise<GateEntry[]> {
  const col = await gateCollection();
  const docs =
    lastId && ObjectId.isValid(lastId)
      ? await col.find({ ...HAS_MATERIALS, _id: { $gt: new ObjectId(lastId) } }, { projection: PROJECTION }).sort({ _id: 1 }).limit(limit).toArray()
      : // First run: only the last 30 days' entries (by `_id`), so the whole register is not read.
        (await col.find({ _id: { $gte: ObjectId.createFromTime(Math.floor(Date.now() / 1000) - 30 * 86400) }, ...HAS_MATERIALS }, { projection: PROJECTION }).sort({ _id: -1 }).limit(limit).toArray()).reverse();
  return docs.map(toEntry).filter((e) => e.lines.length > 0);
}
