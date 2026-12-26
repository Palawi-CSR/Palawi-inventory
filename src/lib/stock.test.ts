import { test } from "node:test";
import assert from "node:assert/strict";
import { changeShortages, computeBalances, daysOfStock, findShortages, isWholeQty, linesToMovements, stockStatus } from "./stock.ts";
import { canConvert, toItemUnit } from "./modules.ts";

test("grain register only consumes: OUT consumption, never IN", () => {
  assert.deepEqual(linesToMovements("grain", [{ itemId: "rice", inQty: 25, outQty: 4.5 }]), [
    { itemId: "rice", qty: 4.5, direction: "OUT", type: "consumption" },
  ]);
  assert.deepEqual(linesToMovements("grain", [{ itemId: "rice", inQty: 0, outQty: 0 }]), []);
});

test("vegetables/fruit: bought and used the same day nets to zero; donated fruit is a donation", () => {
  const m = linesToMovements("fruit", [{ itemId: "banana", outQty: 3, source: "donated" }]);
  assert.deepEqual(m, [
    { itemId: "banana", qty: 3, direction: "IN", type: "donation" },
    { itemId: "banana", qty: 3, direction: "OUT", type: "consumption" },
  ]);
  assert.equal(linesToMovements("vegetables", [{ itemId: "onion", outQty: 2 }])[0].type, "purchase");
});

test("personal items and cleaning issue from stock", () => {
  assert.deepEqual(linesToMovements("cleaning", [{ itemId: "phenyl", outQty: 2 }]), [
    { itemId: "phenyl", qty: 2, direction: "OUT", type: "distribution" },
  ]);
});

test("kind registers map each kind to a direction and ledger type", () => {
  const m = linesToMovements("utensils", [
    { itemId: "plate", kind: "issue", outQty: 30 },
    { itemId: "plate", kind: "return", inQty: 2 },
    { itemId: "glass", kind: "damage", outQty: 1 },
    { itemId: "glass", kind: "loss", outQty: 1 },
  ]);
  assert.deepEqual(
    m.map((x) => `${x.itemId}:${x.direction}:${x.type}:${x.qty}`),
    ["plate:OUT:distribution:30", "plate:IN:return:2", "glass:OUT:damage:1", "glass:OUT:loss:1"],
  );
  assert.equal(linesToMovements("adjustment", [{ itemId: "x", kind: "adjust_out", outQty: 1 }])[0].type, "adjustment");
  assert.equal(linesToMovements("purchase", [{ itemId: "x", kind: "opening", inQty: 10 }])[0].type, "opening");
});

test("milk and expenses never move stock through lines; lines without an item are ignored", () => {
  assert.deepEqual(linesToMovements("expenses", [{ itemId: "x", inQty: 1 }]), []);
  assert.deepEqual(linesToMovements("grain", [{ itemId: "", inQty: 1 }]), []);
});

test("balance counts approved rows only; pending shown separately; rejected ignored", () => {
  const b = computeBalances([
    { itemId: "rice", qty: 50, direction: "IN", status: "APPROVED" },
    { itemId: "rice", qty: 4.2, direction: "OUT", status: "APPROVED" },
    { itemId: "rice", qty: 0.1, direction: "OUT", status: "APPROVED" },
    { itemId: "rice", qty: 10, direction: "IN", status: "PENDING" },
    { itemId: "rice", qty: 3, direction: "OUT", status: "PENDING" },
    { itemId: "rice", qty: 99, direction: "IN", status: "REJECTED" },
  ]);
  assert.deepEqual(b.get("rice"), { approved: 45.7, pendingIn: 10, pendingOut: 3 });
});

test("shortages: cannot consume more than available, same-entry IN counts", () => {
  const avail = (id: string) => ({ rice: 5, dal: 0 })[id] ?? 0;
  assert.deepEqual(
    findShortages(
      [
        { itemId: "rice", qty: 6, direction: "OUT", type: "consumption" },
        { itemId: "dal", qty: 2, direction: "IN", type: "purchase" },
        { itemId: "dal", qty: 2, direction: "OUT", type: "consumption" },
      ],
      avail,
    ),
    [{ itemId: "rice", need: 6, available: 5 }],
  );
});

test("status and days of stock", () => {
  assert.equal(stockStatus(0, 5), "out");
  assert.equal(stockStatus(5, 5), "low");
  assert.equal(stockStatus(6, 5), "ok");
  assert.equal(stockStatus(6, null), "ok");
  assert.equal(daysOfStock(30, 60, 30), 15);
  assert.equal(daysOfStock(30, 0, 30), null);
});

test("quantities typed in g or ml are converted to the item's kg or litre", () => {
  assert.equal(toItemUnit(250, "g", "kg"), 0.25);
  assert.equal(toItemUnit(1.5, "kg", "g"), 1500);
  assert.equal(toItemUnit(500, "ml", "l"), 0.5);
  assert.equal(toItemUnit(3, "piece", "kg"), 3);
  assert.equal(toItemUnit(3, null, "kg"), 3);
});

test("vegetables/fruit use stock first (e.g. from the gate); only the rest counts as bought that day", () => {
  const stock = (id: string) => ({ banana: 10, tomato: 0 })[id] ?? 0;
  assert.deepEqual(linesToMovements("fruit", [{ itemId: "banana", outQty: 4, source: "purchased" }], stock), [
    { itemId: "banana", qty: 4, direction: "OUT", type: "consumption" },
  ]);
  assert.deepEqual(linesToMovements("fruit", [{ itemId: "banana", outQty: 15, source: "donated" }], stock), [
    { itemId: "banana", qty: 5, direction: "IN", type: "donation" },
    { itemId: "banana", qty: 15, direction: "OUT", type: "consumption" },
  ]);
  assert.deepEqual(
    linesToMovements("vegetables", [{ itemId: "tomato", outQty: 2 }], stock).map((m) => `${m.direction}:${m.qty}`),
    ["IN:2", "OUT:2"],
  );
  // Negative stock never counts as "from stock".
  assert.equal(linesToMovements("fruit", [{ itemId: "x", outQty: 3 }], () => -5)[0].qty, 3);
});

test("change check: new entries, edits and deletes may not take stock below zero", () => {
  const out = (itemId: string, qty: number) => ({ itemId, qty, direction: "OUT" as const, type: "consumption" });
  const inn = (itemId: string, qty: number) => ({ itemId, qty, direction: "IN" as const, type: "purchase" });
  // New consumption of 6 with 5 in stock.
  assert.deepEqual(changeShortages([], [out("rice", 6)], () => 5), [{ itemId: "rice", need: 6, available: 5 }]);
  assert.deepEqual(changeShortages([], [out("rice", 5)], () => 5), []);
  // Milk: 22 l ordered, 20 l already used; deleting the order would leave -20.
  assert.deepEqual(changeShortages([inn("milk", 22)], [], () => -20), [{ itemId: "milk", need: 0, available: -20 }]);
  // Lowering it to 20 l is fine, to 10 l is not.
  assert.deepEqual(changeShortages([inn("milk", 22)], [inn("milk", 20)], () => -20), []);
  assert.equal(changeShortages([inn("milk", 22)], [inn("milk", 10)], () => -20).length, 1);
  // Adding stock to an item that is already below zero is always allowed (it is a correction).
  assert.deepEqual(changeShortages([], [inn("dal", 1)], () => -3), []);
});

test("nag and dozen: whole numbers and conversion", () => {
  assert.equal(isWholeQty(2.5, "piece"), false);
  assert.equal(isWholeQty(3, "piece"), true);
  assert.equal(isWholeQty(2.5, "kg"), true);
  assert.equal(toItemUnit(2, "dozen", "piece"), 24);
  assert.equal(toItemUnit(6, "piece", "dozen"), 0.5);
  assert.equal(canConvert("dozen", "piece"), true);
  assert.equal(canConvert("kg", "piece"), false);
  assert.equal(canConvert("g", "kg"), true);
});