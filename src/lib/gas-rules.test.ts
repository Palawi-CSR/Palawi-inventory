import { test } from "node:test";
import assert from "node:assert/strict";
import {
  afterMainEnd,
  checkFillWeights,
  checkMainEndWeight,
  cylinderState,
  daysLasted,
  gasKg,
  leftoverKg,
  monthSummary,
  nextStep,
  shortBy,
  stageDays,
  storeStatus,
  type FillLike,
} from "./gas-rules.ts";

const fill = (p: Partial<FillLike>): FillLike => ({
  filledOn: "2026-12-01",
  emptyWeight: 15.8,
  fullWeight: 30,
  startedOn: null,
  mainEndOn: null,
  mainEndWeight: null,
  endedOn: null,
  status: "FULL",
  ...p,
});

test("gas in a fill is full minus empty weight; leftover is what remains above empty at the main-stove stop", () => {
  const f = fill({ mainEndWeight: 16.9 });
  assert.equal(gasKg(f), 14.2);
  assert.equal(leftoverKg(f), 1.1);
  assert.equal(leftoverKg(fill({ mainEndWeight: 15.6 })), 0);
  assert.equal(leftoverKg(fill({})), null);
});

test("after the main stove: low flame only if more than a scale error is left", () => {
  assert.equal(afterMainEnd(16.9, 15.8), "LOW_FLAME");
  assert.equal(afterMainEnd(15.9, 15.8), "EMPTY");
  assert.equal(afterMainEnd(15.5, 15.8), "EMPTY");
});

test("short fills against capacity", () => {
  assert.equal(shortBy(fill({ fullWeight: 29 }), 14.2), 1);
  assert.equal(shortBy(fill({ fullWeight: 29.9 }), 14.2), null);
  assert.equal(shortBy(fill({}), null), null);
});

test("days lasted and per stage", () => {
  const f = fill({ startedOn: "2026-12-02", mainEndOn: "2026-12-20", endedOn: "2026-12-24" });
  assert.equal(daysLasted(f), 22);
  assert.deepEqual(stageDays(f), { main: 18, lowFlame: 4 });
  assert.equal(daysLasted(fill({ startedOn: "2026-12-02", endedOn: "2026-12-02" })), 1);
  assert.equal(daysLasted(fill({ startedOn: "2026-12-02" })), null);
});

test("weight checks", () => {
  assert.deepEqual(checkFillWeights(15.8, 30), {});
  assert.deepEqual(checkFillWeights(15.8, 15), { fullWeight: "gas.fullNotHeavier" });
  assert.deepEqual(checkFillWeights(0, 30), { emptyWeight: "invalid" });
  assert.equal(checkMainEndWeight(17, fill({})), null);
  assert.equal(checkMainEndWeight(31, fill({})), "gas.heavierThanFull");
  assert.equal(checkMainEndWeight(14, fill({})), "gas.lighterThanEmpty");
});

test("cylinder state, next step and the no-spare alert", () => {
  assert.equal(cylinderState(null), "EMPTY");
  assert.equal(cylinderState({ status: "LOW_FLAME" }), "LOW_FLAME");
  assert.equal(nextStep("EMPTY"), "fill");
  assert.equal(nextStep("FULL"), "start");
  assert.equal(nextStep("IN_USE"), "mainEnd");
  assert.equal(nextStep("LOW_FLAME"), "finish");
  assert.equal(storeStatus(["IN_USE", "EMPTY", "LOW_FLAME"]).noSpare, true);
  assert.equal(storeStatus(["IN_USE", "FULL"]).noSpare, false);
  assert.equal(storeStatus([]).noSpare, false);
  assert.equal(storeStatus(["FULL", "FULL", "EMPTY"]).count.FULL, 2);
});

test("month summary counts refills by fill date and emptied cylinders by end date", () => {
  const fills = [
    fill({ filledOn: "2026-11-25", startedOn: "2026-11-28", mainEndOn: "2026-12-15", mainEndWeight: 16.8, endedOn: "2026-12-18", status: "EMPTY", amount: 905 }),
    fill({ filledOn: "2026-12-03", fullWeight: 29.5, amount: 905 }),
    fill({ filledOn: "2026-12-10", startedOn: "2026-12-15", status: "IN_USE", amount: 905 }),
  ];
  const s = monthSummary(fills, "2026-12");
  assert.equal(s.refills, 2);
  assert.equal(s.gasFilled, 27.9);
  assert.equal(s.amount, 1810);
  assert.equal(s.emptied, 1);
  assert.equal(s.gasUsed, 14.2);
  assert.equal(s.lowFlameKg, 1);
  assert.equal(s.avgDays, 20);
});
