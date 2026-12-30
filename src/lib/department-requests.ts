import "server-only";
import { Int32, MongoClient, ObjectId, type Collection, type Document } from "mongodb";
import { medtrackUnit } from "./transfer-rules";

// Material sent to SRP, MedTrack (Sanjivani) or the School becomes a request in that application's own database
// (same cluster). The application shows it, its user approves or rejects it there, and adds it to its own module.
// This app reads the decision back and marks the transfer received or rejected.
//
//   SRP       srp.rawmaterials                      Palawi request shape (below)
//   MedTrack  Palawi-CSR.medical_stock_requests     MedTrack's own shape (its collection has a strict schema)
//   School    Palawi-CSR.school_stock_requests      Palawi request shape
//
// Palawi request shape (one per transfer, keyed by palawiTransferId):
//   status        "PENDING" until the application sets "APPROVED" or "REJECTED"; "WITHDRAWN" when the store takes it back
//   itemName, quantity, unit (kg | l | piece | ...), unitLabel (किलो | लिटर | नग ...)
//   donorName (who gave it, or who bought it), from ("दाता / Donor: name"), gateDate, sentBy, sentAt, note,
//   department, source: "palawi-inventory". The gate registration number is not sent (client's wish, 2026-12-30).
//   set by the application when deciding: approvedQty (empty = all), decidedBy, decidedAt, rejectReason
//
// MedTrack shape (keyed by requestId = the transfer id):
//   requestId, itemName, quantity (whole number), unit (Tablets | Strips | Bottles | ... | Units), status "PENDING",
//   sentBy, sentAt, notes, batchNumber/expiryDate/manufacturer/medicineId/addedQuantity/decided* null.
//   MedTrack sets "ACCEPTED" (addedQuantity = how many it took in) or "REJECTED" (rejectReason). A request the store
//   takes back while still pending is deleted (MedTrack has no withdrawn status).

export const REQUEST_DEPARTMENTS = ["SRP", "MEDTRACK", "SCHOOL"] as const;
export type RequestDepartment = (typeof REQUEST_DEPARTMENTS)[number];
export const isRequestDepartment = (d: string): d is RequestDepartment => (REQUEST_DEPARTMENTS as readonly string[]).includes(d);

type Shape = "palawi" | "medtrack";
export type RequestLocation = { db: string; collection: string; shape: Shape };

/** Where new requests for a department go. */
export function requestTarget(d: RequestDepartment): RequestLocation {
  return {
    SRP: { db: process.env.SRP_DB || "srp", collection: "rawmaterials", shape: "palawi" as const },
    MEDTRACK: { db: process.env.MEDTRACK_DB || "Palawi-CSR", collection: "medical_stock_requests", shape: "medtrack" as const },
    SCHOOL: { db: process.env.SCHOOL_DB || "Palawi-CSR", collection: "school_stock_requests", shape: "palawi" as const },
  }[d];
}

/** Where an already-sent request is: requests sent before a target changed stay where they went (Palawi shape). */
export type SentTransfer = { id: string; externalDb: string | null; externalCollection: string | null };
function locate(d: RequestDepartment, t: SentTransfer): RequestLocation {
  const target = requestTarget(d);
  if (!t.externalDb || !t.externalCollection) return target;
  if (t.externalDb === target.db && t.externalCollection === target.collection) return target;
  return { db: t.externalDb, collection: t.externalCollection, shape: "palawi" };
}
const keyField = (l: RequestLocation) => (l.shape === "medtrack" ? "requestId" : "palawiTransferId");

/** Why MedTrack cannot take this quantity/unit (null = fine). Checked before anything is sent. */
export function medtrackProblem(d: string, qty: number, unit: string): "transfers.medtrackUnit" | "transfers.medtrackWhole" | null {
  if (d !== "MEDTRACK" || requestTarget("MEDTRACK").shape !== "medtrack") return null;
  if (!medtrackUnit(unit)) return "transfers.medtrackUnit";
  if (!Number.isInteger(qty) || qty < 1) return "transfers.medtrackWhole";
  return null;
}

/** The department applications show units in Marathi, as on their paper registers. */
const UNIT_MR: Record<string, string> = {
  piece: "नग",
  kg: "किलो",
  g: "ग्रॅम",
  l: "लिटर",
  ml: "मिली",
  dozen: "डझन",
  packet: "पाकीट",
  bag: "पोते",
  set: "सेट",
  cylinder: "सिलेंडर",
};

const globalForRequests = globalThis as unknown as { requestClient?: Promise<MongoClient>; indexed?: Set<string> };
async function collection(l: RequestLocation): Promise<Collection<Document>> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is not set");
  globalForRequests.requestClient ??= new MongoClient(uri, { appName: "palawi-inventory" }).connect();
  const col = (await globalForRequests.requestClient).db(l.db).collection(l.collection);
  // Collections in the Palawi shape are made by the first request: one request per transfer, quick lookups by status.
  // MedTrack's collection is MedTrack's own (it already has its indexes), so it is left alone.
  globalForRequests.indexed ??= new Set();
  const key = `${l.db}.${l.collection}`;
  if (l.shape === "palawi" && !globalForRequests.indexed.has(key)) {
    try {
      await col.createIndex(
        { palawiTransferId: 1 },
        { unique: true, name: "palawiTransferId_unique", partialFilterExpression: { palawiTransferId: { $type: "string" } } },
      );
      await col.createIndex({ status: 1, createdAt: -1 }, { name: "status_createdAt" });
    } catch (e) {
      // An index made earlier with other options must not stop requests; lookups still go by palawiTransferId.
      console.error(`Could not set up indexes on ${key}`, e);
    }
    globalForRequests.indexed.add(key);
  }
  return col;
}

export type RequestTransfer = {
  id: string;
  department: RequestDepartment;
  material: string;
  qty: number;
  unit: string;
  /** Who gave it at the gate, or who bought it (a purchase). The gate registration number is not sent. */
  donorName: string | null;
  bought: boolean;
  gateDate: Date;
  note: string | null;
  sentByName: string;
  sentAt: Date;
};

export type RequestRef = { db: string; collection: string; id: string };

/** "Donor: name" (or "Bought by: name") for the other application to show; Marathi first, as their registers are. */
export function fromText(t: Pick<RequestTransfer, "donorName" | "bought">): string {
  if (!t.donorName) return "Palawi inventory";
  return t.bought ? `खरेदी / Bought by: ${t.donorName}` : `दाता / Donor: ${t.donorName}`;
}

function medtrackDoc(t: RequestTransfer, now: Date) {
  const unit = medtrackUnit(t.unit);
  if (!unit || !Number.isInteger(t.qty) || t.qty < 1) throw new Error(`MedTrack cannot take ${t.qty} ${t.unit}`);
  const notes = [fromText(t), t.note].filter(Boolean).join(" · ").slice(0, 300);
  return {
    requestId: t.id,
    itemName: t.material.trim().slice(0, 200),
    quantity: new Int32(t.qty),
    unit,
    status: "PENDING",
    sentBy: t.sentByName.slice(0, 120),
    sentAt: t.sentAt,
    batchNumber: null,
    expiryDate: null,
    manufacturer: null,
    notes,
    decidedAt: null,
    decidedBy: null,
    rejectReason: null,
    medicineId: null,
    addedQuantity: null,
    source: "palawi-inventory",
    donorName: t.donorName,
    createdAt: now,
  };
}

function palawiDoc(t: RequestTransfer, now: Date) {
  return {
    palawiTransferId: t.id,
    source: "palawi-inventory",
    department: t.department,
    status: "PENDING",
    itemName: t.material,
    quantity: t.qty,
    unit: t.unit,
    unitLabel: UNIT_MR[t.unit] ?? t.unit,
    donorName: t.donorName,
    from: fromText(t),
    gateDate: t.gateDate,
    sentBy: t.sentByName,
    sentAt: t.sentAt,
    note: t.note,
    approvedQty: null,
    decidedBy: null,
    decidedAt: null,
    rejectReason: null,
    createdAt: now,
    updatedAt: now,
  };
}

/** Puts the request into the department application's collection. Safe to call again for the same transfer. */
export async function postRequest(t: RequestTransfer): Promise<RequestRef> {
  const loc = requestTarget(t.department);
  const col = await collection(loc);
  const now = new Date();
  const doc = loc.shape === "medtrack" ? medtrackDoc(t, now) : palawiDoc(t, now);
  const r = await col.findOneAndUpdate(
    { [keyField(loc)]: t.id },
    { $setOnInsert: doc },
    { upsert: true, returnDocument: "after", projection: { _id: 1 } },
  );
  return { db: loc.db, collection: loc.collection, id: (r?._id as ObjectId).toHexString() };
}

/** Takes back a request nobody has decided yet (the store sent it by mistake). Returns false if it was already decided. */
export async function withdrawRequest(department: RequestDepartment, t: SentTransfer): Promise<boolean> {
  const loc = locate(department, t);
  const col = await collection(loc);
  const key = { [keyField(loc)]: t.id };
  if (loc.shape === "medtrack") {
    const r = await col.deleteOne({ ...key, status: "PENDING" });
    if (r.deletedCount === 1) return true;
    return !(await col.findOne(key, { projection: { _id: 1 } }));
  }
  const r = await col.updateOne({ ...key, status: "PENDING" }, { $set: { status: "WITHDRAWN", updatedAt: new Date() } });
  if (r.modifiedCount === 1) return true;
  const doc = await col.findOne(key, { projection: { status: 1 } });
  return !doc || doc.status === "WITHDRAWN";
}

export type Decision = {
  transferId: string;
  approved: boolean;
  approvedQty: number | null;
  decidedBy: string | null;
  decidedAt: Date | null;
  rejectReason: string | null;
};

const asDate = (v: unknown) => (v instanceof Date ? v : typeof v === "string" && !Number.isNaN(Date.parse(v)) ? new Date(v) : null);
const asNumber = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const APPROVED = ["APPROVED", "ACCEPTED"];

/** Decisions the applications have made on these transfers' requests (still-pending ones are left out). */
export async function readDecisions(department: RequestDepartment, transfers: SentTransfer[]): Promise<Decision[]> {
  const groups = new Map<string, { loc: RequestLocation; ids: string[] }>();
  for (const t of transfers) {
    const loc = locate(department, t);
    const k = `${loc.db}.${loc.collection}`;
    if (!groups.has(k)) groups.set(k, { loc, ids: [] });
    groups.get(k)!.ids.push(t.id);
  }
  const out: Decision[] = [];
  for (const { loc, ids } of groups.values()) {
    const col = await collection(loc);
    const field = keyField(loc);
    const statuses = [...APPROVED, "REJECTED"].flatMap((s) => [s, s.toLowerCase(), s[0] + s.slice(1).toLowerCase()]);
    const docs = await col
      .find({ [field]: { $in: ids }, status: { $in: statuses } })
      .project({ [field]: 1, status: 1, approvedQty: 1, addedQuantity: 1, decidedBy: 1, decidedAt: 1, rejectReason: 1, updatedAt: 1 })
      .toArray();
    for (const d of docs) {
      out.push({
        transferId: String(d[field]),
        approved: APPROVED.includes(String(d.status).toUpperCase()),
        approvedQty: asNumber(loc.shape === "medtrack" ? d.addedQuantity : d.approvedQty),
        decidedBy: typeof d.decidedBy === "string" && d.decidedBy.trim() ? d.decidedBy.trim() : null,
        decidedAt: asDate(d.decidedAt) ?? asDate(d.updatedAt),
        rejectReason: typeof d.rejectReason === "string" && d.rejectReason.trim() ? d.rejectReason.trim().slice(0, 500) : null,
      });
    }
  }
  return out;
}
