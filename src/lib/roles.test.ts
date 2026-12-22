import { test } from "node:test";
import assert from "node:assert/strict";
import { canOpen, canReceiveFor, isRole, recordsBhandar } from "./roles.ts";

test("Akshay Bhandar user opens only the kitchen store's pages", () => {
  for (const p of ["/", "/receive", "/registers/grain", "/registers/milk/new", "/registers/fruit/abc/edit", "/sahbhojan/x", "/cylinders", "/stock/statement", "/registers/purchase/1", "/transfers/abc", "/notifications", "/settings", "/api/notifications/popup"]) {
    assert.equal(canOpen("BHANDAR_USER", p), true, p);
  }
  for (const p of ["/incoming", "/incoming/x", "/transfers", "/registers/personal", "/registers/expenses", "/registers/grainx", "/gate", "/donations", "/admin/users", "/audit", "/items", "/receivex"]) {
    assert.equal(canOpen("BHANDAR_USER", p), false, p);
  }
});

test("other roles are not limited by the path list", () => {
  assert.equal(canOpen("STORE_USER", "/incoming"), true);
  assert.equal(canOpen("ADMIN", "/admin/users"), true);
});

test("Akshay Bhandar material is accepted only by its own user", () => {
  assert.equal(canReceiveFor("BHANDAR_USER", "AKSHAY_BHANDAR"), true);
  assert.equal(canReceiveFor("STORE_USER", "AKSHAY_BHANDAR"), false);
  assert.equal(canReceiveFor("ADMIN", "AKSHAY_BHANDAR"), false);
  assert.equal(canReceiveFor("STORE_USER", "SCHOOL"), true);
  assert.equal(canReceiveFor("BHANDAR_USER", "SCHOOL"), false);
});

test("roles", () => {
  assert.equal(isRole("BHANDAR_USER"), true);
  assert.equal(isRole("ROOT"), false);
  assert.equal(recordsBhandar("BHANDAR_USER"), true);
  assert.equal(recordsBhandar("ADMIN"), false);
});
