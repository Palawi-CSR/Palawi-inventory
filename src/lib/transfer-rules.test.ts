import { test } from "node:test";
import assert from "node:assert/strict";
import { allocationState, gateLines, gateMonthPattern, medtrackUnit, normalizeUnit, parseGateDate, receivedStatus, remaining } from "./transfer-rules.ts";

test("reads Gate Register dates", () => {
  assert.equal(parseGateDate("22-Dec-26"), "2026-12-22");
  assert.equal(parseGateDate("3-Jan-2027"), "2027-01-03");
  assert.equal(parseGateDate("2026-12-19T05:57:29Z"), "2026-12-19");
  assert.equal(parseGateDate("32-Dec-26"), null);
  assert.equal(parseGateDate("22-Foo-26"), null);
  assert.equal(parseGateDate(undefined), null);
});

test("month pattern matches only that month", () => {
  const re = new RegExp(gateMonthPattern("2026-12"));
  assert.ok(re.test("22-Dec-26"));
  assert.ok(re.test("1-Dec-2026"));
  assert.ok(!re.test("22-Dec-25"));
  assert.ok(!re.test("22-Nov-26"));
});

test("material lines keep their position and skip bad rows", () => {
  const lines = gateLines([{ material: "Rice", quantity: 30, unit: "kg" }, { material: "", quantity: 2 }, { material: "Soap", quantity: "4" }, { material: "Oil", quantity: 0, unit: "l" }, null]);
  assert.deepEqual(lines, [
    { index: 0, material: "Rice", qty: 30, unit: "kg", category: null },
    { index: 2, material: "Soap", qty: 4, unit: "piece", category: null },
  ]);
  assert.deepEqual(gateLines(undefined), []);
});

test("allocation and receipt states", () => {
  assert.equal(allocationState(30, 0), "NONE");
  assert.equal(allocationState(30, 10), "PARTIAL");
  assert.equal(allocationState(30, 30), "FULL");
  assert.equal(remaining(30, 12.5), 17.5);
  assert.equal(remaining(30, 31), 0);
  assert.equal(receivedStatus(20, 20), "RECEIVED");
  assert.equal(receivedStatus(20, 18), "PARTIALLY_RECEIVED");
  assert.equal(receivedStatus(20, 21), null);
  assert.equal(receivedStatus(20, 0), null);
});

test("gate units are turned into this app's unit codes", () => {
  assert.equal(normalizeUnit("litre"), "l");
  assert.equal(normalizeUnit("Kg"), "kg");
  assert.equal(normalizeUnit("nos"), "piece");
  assert.equal(normalizeUnit("डझन"), "dozen");
  assert.equal(normalizeUnit(""), "piece");
  assert.equal(normalizeUnit("जुडी"), "जुडी");
  assert.deepEqual(gateLines([{ material: "milk", quantity: 20, unit: "litre" }])[0].unit, "l");
});
test("maps units to MedTrack's list", () => {
  assert.equal(medtrackUnit("Tablets"), "Tablets");
  assert.equal(medtrackUnit("strip"), "Strips");
  assert.equal(medtrackUnit("नग"), "Units");
  assert.equal(medtrackUnit("nos"), "Units");
  assert.equal(medtrackUnit("ml"), "Syrup (ml)");
  assert.equal(medtrackUnit("बाटली"), "Bottles");
  assert.equal(medtrackUnit("kg"), null);
  assert.equal(medtrackUnit("litre"), null);
  assert.equal(medtrackUnit("dozen"), null);
});