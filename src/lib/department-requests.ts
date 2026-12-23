import "server-only";
import { MongoClient, ObjectId, type Collection, type Document } from "mongodb";

// Material sent to SRP, MedTrack (Sanjivani) or the School becomes a request in that application's own database
// (same cluster, its own database). The application shows it, its user approves or rejects it there, and adds it to
// its own module. This app reads the decision back and marks the transfer received or rejected.
//
//   SRP       srp.rawmaterials
//   MedTrack  medtrack.medical_stock_requests
//   School    Palawi-CSR.school_stock_requests
//
// A request document (one per transfer, keyed by palawiTransferId):
//   status        "PENDING" until the application sets "APPROVED" or "REJECTED"
//   itemName, quantity, unit (kg | l | piece | ...), unitLabel (किलो | लिटर | नग ...)
//   gateRef, gateDate, sentBy, sentAt, note, department, source: "palawi-inventory"
//   set by the application when deciding:
//   approvedQty   how much actually arrived (empty = all of it; less = partly received)
//   decidedBy, decidedAt, rejectReason (needed when rejecting)

export const REQUEST_DEPARTMENTS = ["SRP", "MEDTRACK", "SCHOOL"] as const;
export type RequestDepartment = (typeof REQUEST_DEPARTMENTS)[number];
export const isRequestDepartment = (d: string): d is RequestDepartment => (REQUEST_DEPARTMENTS as readonly string[]).includes(d);

export function requestTarget(d: RequestDepartment) {
  return {
    SRP: { db: process.env.SRP_DB || "srp", collection: "rawmaterials" },
    MEDTRACK: { db: process.env.MEDTRACK_DB || "medtrack", collection: "medical_stock_requests" },
    SCHOOL: { db: process.env.SCHOOL_DB || "Palawi-CSR", collection: "school_stock_requests" },
  }[d];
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
async function collection(d: RequestDepartment): Promise<Collection<Document>> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is not set");
  globalForRequests.requestClient ??= new MongoClient(uri, { appName: "palawi-inventory" }).connect();
  const { db, collection: name } = requestTarget(d);
  const col = (await globalForRequests.requestClient).db(db).collection(name);
  // The collection is made by the first request; one request per transfer, and quick lookups by status.
  globalForRequests.indexed ??= new Set();
  const key = `${db}.${name}`;
  if (!globalForRequests.indexed.has(key)) {
    await col.createIndex({ palawiTransferId: 1 }, { unique: true, name: "palawiTransferId_unique" });
    await col.createIndex({ status: 1, createdAt: -1 }, { name: "status_createdAt" });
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
  gateRef: string | null;
  gateDate: Date;
  note: string | null;
  sentByName: string;
  sentAt: Date;
};

export type RequestRef = { db: string; collection: string; id: string };

/** Puts the request into the department application's collection. Safe to call again for the same transfer. */
export async function postRequest(t: RequestTransfer): Promise<RequestRef> {
  const col = await collection(t.department);
  const now = new Date();
  const r = await col.findOneAndUpdate(
    { palawiTransferId: t.id },
    {
      $setOnInsert: {
        palawiTransferId: t.id,
        source: "palawi-inventory",
        department: t.department,
        status: "PENDING",
        itemName: t.material,
        quantity: t.qty,
        unit: t.unit,
        unitLabel: UNIT_MR[t.unit] ?? t.unit,
        gateRef: t.gateRef,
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
      },
    },
    { upsert: true, returnDocument: "after", projection: { _id: 1 } },
  );
  const { db, collection: name } = requestTarget(t.department);
  return { db, collection: name, id: (r?._id as ObjectId).toHexString() };
}

/** Takes back a request nobody has decided yet (the store sent it by mistake). Returns false if it was already decided. */
export async function withdrawRequest(department: RequestDepartment, transferId: string): Promise<boolean> {
  const col = await collection(department);
  const r = await col.updateOne({ palawiTransferId: transferId, status: "PENDING" }, { $set: { status: "WITHDRAWN", updatedAt: new Date() } });
  if (r.modifiedCount === 1) return true;
  const doc = await col.findOne({ palawiTransferId: transferId }, { projection: { status: 1 } });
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

/** Decisions the application has made on the given transfers' requests (still-pending ones are left out). */
export async function readDecisions(department: RequestDepartment, transferIds: string[]): Promise<Decision[]> {
  if (!transferIds.length) return [];
  const col = await collection(department);
  const docs = await col
    .find({ palawiTransferId: { $in: transferIds }, status: { $in: ["APPROVED", "REJECTED", "approved", "rejected", "Approved", "Rejected"] } })
    .project({ palawiTransferId: 1, status: 1, approvedQty: 1, decidedBy: 1, decidedAt: 1, rejectReason: 1, updatedAt: 1 })
    .toArray();
  return docs.map((d) => ({
    transferId: String(d.palawiTransferId),
    approved: String(d.status).toUpperCase() === "APPROVED",
    approvedQty: asNumber(d.approvedQty),
    decidedBy: typeof d.decidedBy === "string" && d.decidedBy.trim() ? d.decidedBy.trim() : null,
    decidedAt: asDate(d.decidedAt) ?? asDate(d.updatedAt),
    rejectReason: typeof d.rejectReason === "string" && d.rejectReason.trim() ? d.rejectReason.trim().slice(0, 500) : null,
  }));
}
