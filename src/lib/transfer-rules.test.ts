import { test } from "node:test";
import assert from "node:assert/strict";
import { allocationState, defaultFirstMonth, DEPARTMENTS, gateLines, gateMonthPattern, isDepartment, isRecordDepartment, isReportPeriod, medtrackUnit, normalizeUnit, otherDepartmentName, parseGateDate, periodMonths, purchaseLineProblem, receivedStatus, remaining, unitRate } from "./transfer-rules.ts";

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
test("departments: old codes kept, new ones added, record-only ones without a login", () => {
  assert.deepEqual([...DEPARTMENTS], ["AKSHAY_BHANDAR", "SCHOOL", "MEDTRACK", "SRP", "STOCK_ROOM", "SWAGAT_KAKSHA", "PHP_OFFICE", "OTHER"]);
  assert.ok(isRecordDepartment("STOCK_ROOM") && isRecordDepartment("SWAGAT_KAKSHA") && isRecordDepartment("PHP_OFFICE") && isRecordDepartment("OTHER"));
  assert.ok(!isRecordDepartment("AKSHAY_BHANDAR") && !isRecordDepartment("SRP") && !isRecordDepartment("MEDTRACK") && !isRecordDepartment("SCHOOL"));
  assert.ok(isDepartment("PHP_OFFICE") && !isDepartment("KITCHEN"));
});

test("other department needs its name typed", () => {
  assert.equal(otherDepartmentName("OTHER", "  Garden   team "), "Garden team");
  assert.equal(otherDepartmentName("OTHER", "   "), null);
  assert.equal(otherDepartmentName("OTHER", null), null);
  assert.equal(otherDepartmentName("SRP", "ignored"), null);
});

test("report periods: month, six months, year (across the year end)", () => {
  assert.deepEqual(periodMonths("2026-04", "month"), ["2026-04"]);
  assert.deepEqual(periodMonths("2026-10", "half"), ["2026-10", "2026-11", "2026-12", "2027-01", "2027-02", "2027-03"]);
  const year = periodMonths("2026-04", "year");
  assert.equal(year.length, 12);
  assert.equal(year[0], "2026-04");
  assert.equal(year[11], "2027-03");
  assert.equal(defaultFirstMonth("month", "2026-12-24"), "2026-12");
  assert.equal(defaultFirstMonth("half", "2026-12-24"), "2026-10");
  assert.equal(defaultFirstMonth("half", "2027-02-01"), "2026-10");
  assert.equal(defaultFirstMonth("half", "2026-05-01"), "2026-04");
  assert.equal(defaultFirstMonth("year", "2026-12-24"), "2026-04");
  assert.equal(defaultFirstMonth("year", "2027-03-31"), "2026-04");
  assert.ok(isReportPeriod("half") && !isReportPeriod("week"));
});

test("purchase lines are checked", () => {
  const whole = new Set(["piece", "packet"]);
  assert.equal(purchaseLineProblem({ material: "Rice", qty: 25, unit: "kg", amount: 1050 }, whole), null);
  assert.equal(purchaseLineProblem({ material: " ", qty: 25, unit: "kg", amount: 1050 }, whole), "purchases.materialRequired");
  assert.equal(purchaseLineProblem({ material: "Rice", qty: 0, unit: "kg", amount: 1050 }, whole), "transfers.qtyRequired");
  assert.equal(purchaseLineProblem({ material: "Rice", qty: NaN, unit: "kg", amount: 1050 }, whole), "transfers.qtyRequired");
  assert.equal(purchaseLineProblem({ material: "Soap", qty: 2.5, unit: "piece", amount: 75 }, whole), "entries.wholeNumber");
  assert.equal(purchaseLineProblem({ material: "Rice", qty: 1, unit: "kg", amount: 0 }, whole), "purchases.amountRequired");
  assert.equal(purchaseLineProblem({ material: "Rice", qty: 1, unit: "kg", amount: 2e9 }, whole), "purchases.tooLarge");
  assert.equal(unitRate(1050, 25), 42);
  assert.equal(unitRate(100, 3), 33.33);
  assert.equal(unitRate(50, 0), 0);
});