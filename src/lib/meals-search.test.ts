import { test } from "node:test";
import assert from "node:assert/strict";
import { mealParts, mealsRecorded, oldMenuText } from "./meals.ts";
import { matchesSearch, normalizeSearch } from "./search.ts";
import { linesToMovements } from "./stock.ts";
import { parseEntry } from "./entry-form.ts";

test("meal entries: new ones are one meal, old ones had four menus", () => {
  assert.deepEqual(mealParts({ meal: "lunch", menu: "पोळी, भाजी" }), [{ meal: "lunch", menu: "पोळी, भाजी" }]);
  assert.deepEqual(mealParts({ breakfast: "पोहे", lunch: "", dinner: "खिचडी" }), [
    { meal: "breakfast", menu: "पोहे" },
    { meal: "dinner", menu: "खिचडी" },
  ]);
  assert.deepEqual(mealParts(null), []);
  assert.deepEqual([...mealsRecorded([{ fields: { meal: "lunch", menu: "x" } }, { fields: { breakfast: "y", snack: "z" } }])].sort(), ["breakfast", "lunch", "snack"]);
  assert.equal(oldMenuText({ breakfast: "पोहे", dinner: "खिचडी" }), "पोहे · खिचडी");
  assert.equal(oldMenuText({ meal: "lunch", menu: "भात" }), "भात");
});

test("a meal takes the items used out of stock", () => {
  assert.deepEqual(linesToMovements("meals", [{ itemId: "rice", outQty: 5, inQty: null }]), [{ itemId: "rice", qty: 5, direction: "OUT", type: "consumption" }]);
});

test("a meal needs which meal, the menu and at least one item", () => {
  const today = "2026-12-24";
  const ok = parseEntry("meals", { date: today, childCount: "30", fields: { meal: "lunch", menu: "पोळी भाजी" }, lines: { 0: { itemId: "rice", qty: "5" } } }, "BHANDAR_USER", today);
  assert.equal(ok.ok, true);
  if (ok.ok) assert.equal(ok.data.lines[0].outQty, 5);
  const noMeal = parseEntry("meals", { date: today, childCount: "30", fields: { menu: "x" }, lines: { 0: { itemId: "rice", qty: "5" } } }, "BHANDAR_USER", today);
  assert.equal(!noMeal.ok && noMeal.errors["fields.meal"], "required");
  const badMeal = parseEntry("meals", { date: today, childCount: "30", fields: { meal: "brunch", menu: "x" }, lines: { 0: { itemId: "rice", qty: "5" } } }, "BHANDAR_USER", today);
  assert.equal(!badMeal.ok && badMeal.errors["fields.meal"], "invalid");
  const noItems = parseEntry("meals", { date: today, childCount: "30", fields: { meal: "lunch", menu: "x" } }, "BHANDAR_USER", today);
  assert.equal(!noItems.ok && noItems.errors.lines, "entries.lineRequired");
});

test("item search matches Marathi or English names, ignoring case and voice punctuation", () => {
  assert.equal(normalizeSearch("  Tur  Dal. "), "tur dal");
  assert.ok(matchesSearch("कोबी", ["कोबी", "Cabbage"]));
  assert.ok(matchesSearch("cabbage.", ["कोबी", "Cabbage"]));
  assert.ok(matchesSearch("dal tur", ["तूर डाळ", "Tur dal"]));
  assert.ok(!matchesSearch("rice", ["कोबी", "Cabbage"]));
  assert.ok(matchesSearch("", ["anything"]));
});
