import { test } from "node:test";
import assert from "node:assert/strict";
import { parseEntry } from "./entry-form.ts";

const today = "2026-10-31";

test("grain entry: consumption only; child count and a quantity per line are required", () => {
  const r = parseEntry("grain", { date: "2026-10-30", lines: { 0: { itemId: "rice", qty: "" } } }, "STORE_USER", today);
  assert.equal(r.ok, false);
  if (!r.ok) {
    assert.equal(r.errors.childCount, "required");
    assert.equal(r.errors["lines.0.qty"], "entries.qtyRequired");
  }
  // A "received" value sent by an old form is ignored: stock only comes in through Stock in.
  const ok = parseEntry("grain", { date: "2026-10-30", childCount: "30", lines: { 0: { itemId: "rice", qty: "4.5", inQty: "25" }, 1: { itemId: "", qty: "" } } }, "STORE_USER", today);
  assert.equal(ok.ok, true);
  if (ok.ok) assert.deepEqual([ok.data.lines.length, ok.data.lines[0].inQty, ok.data.lines[0].outQty, ok.data.childCount], [1, null, 4.5, 30]);
});

test("future dates and duplicate items are rejected", () => {
  const r = parseEntry("vegetables", { date: "2026-11-01", childCount: "30", lines: { 0: { itemId: "a", qty: "1" }, 1: { itemId: "a", qty: "2" } } }, "STORE_USER", today);
  assert.equal(r.ok, false);
  if (!r.ok) assert.deepEqual([r.errors.date, r.errors.lines], ["entries.futureDate", "entries.duplicateItem"]);
});

test("same-day registers put qty in both in and out; fruit defaults to purchased", () => {
  const r = parseEntry("fruit", { date: today, childCount: "28", lines: { 0: { itemId: "banana", qty: "3" } } }, "STORE_USER", today);
  assert.ok(r.ok);
  if (r.ok) assert.deepEqual([r.data.lines[0].inQty, r.data.lines[0].outQty, r.data.lines[0].source], [3, 3, "purchased"]);
});

test("kind registers route qty by kind and need a valid kind", () => {
  const r = parseEntry("utensils", { date: today, lines: { 0: { itemId: "plate", kind: "return", qty: "2" }, 1: { itemId: "cup", kind: "issue", qty: "5" } } }, "STORE_USER", today);
  assert.ok(r.ok);
  if (r.ok) assert.deepEqual(r.data.lines.map((l) => [l.inQty, l.outQty]), [[2, null], [null, 5]]);
  const bad = parseEntry("utensils", { date: today, lines: { 0: { itemId: "plate", kind: "purchase", qty: "2" } } }, "STORE_USER", today);
  assert.equal(bad.ok, false);
});

test("expenses: total is worked out from rate x headcount (haircut example)", () => {
  const r = parseEntry("expenses", { date: "2026-07-15", fields: { description: "Haircut", category: "SERVICE", perHeadRate: "100", headcount: "30" } }, "STORE_USER", today);
  assert.ok(r.ok);
  if (r.ok) assert.equal(r.data.fields.total, 3000);
});

test("meals need at least one menu; admin-only fields are ignored for store users", () => {
  assert.equal(parseEntry("meals", { date: today, childCount: "30", fields: {} }, "STORE_USER", today).ok, false);
  const c = parseEntry("cleaning", { date: today, fields: { workerName: "Roshan", medicalOfficerName: "Dr X" }, lines: { 0: { itemId: "phenyl", qty: "2" } } }, "STORE_USER", today);
  assert.ok(c.ok);
  if (c.ok) assert.equal(c.data.fields.medicalOfficerName, undefined);
});

test("milk register: ordered litres required; amount worked out from the rate", () => {
  const bad = parseEntry("milk", { date: "2026-10-30", fields: { milkQty: "0" } }, "STORE_USER", today);
  assert.equal(bad.ok, false);
  if (!bad.ok) assert.equal(bad.errors["fields.milkQty"], "entries.qtyRequired");
  // Quantity only: a price or dairy name sent anyway is not a milk field, so it is not stored.
  const ok = parseEntry("milk", { date: "2026-10-30", fields: { milkQty: "12", milkRate: "60", dairyName: "Gokul" } }, "STORE_USER", today);
  assert.equal(ok.ok, true);
  if (ok.ok) assert.deepEqual([ok.data.fields, ok.data.lines.length], [{ milkQty: 12 }, 0]);
});

test("'Other' item lines need a name and a unit; the typed unit of a quantity is kept for conversion", () => {
  const bad = parseEntry("vegetables", { date: "2026-10-30", childCount: "30", lines: { 0: { itemId: "OTHER", qty: "2" } } }, "STORE_USER", today);
  assert.equal(bad.ok, false);
  if (!bad.ok) assert.deepEqual([bad.errors["lines.0.newItemName"], bad.errors["lines.0.newItemUnit"]], ["required", "required"]);
  const ok = parseEntry(
    "vegetables",
    { date: "2026-10-30", childCount: "30", lines: { 0: { itemId: "OTHER", newItemName: "अळू", newItemUnit: "OTHER", newItemUnitOther: "जुडी", qty: "3" }, 1: { itemId: "palak", qty: "500", unit: "g" } } },
    "STORE_USER",
    today,
  );
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.deepEqual([ok.data.lines[0].itemId, ok.data.lines[0].newItemName, ok.data.lines[0].newItemUnit], ["", "अळू", "जुडी"]);
    assert.equal(ok.data.lines[1].enteredUnit, "g");
  }
});

test("fruit source can be 'other'", () => {
  const r = parseEntry("fruit", { date: "2026-10-30", childCount: "30", lines: { 0: { itemId: "banana", qty: "2", source: "other", donorName: "Farm" } } }, "STORE_USER", today);
  assert.equal(r.ok, true);
  if (r.ok) assert.equal(r.data.lines[0].source, "other");
});
