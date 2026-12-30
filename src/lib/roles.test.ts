import { test } from "node:test";
import assert from "node:assert/strict";
import { canOpen, canReceiveFor, departmentOf, isRole, keepsStock, recordsBhandar } from "./roles.ts";

test("Akshay Bhandar user opens only the kitchen store's pages", () => {
  for (const p of ["/", "/receive", "/registers/grain", "/registers/milk/new", "/registers/fruit/abc/edit", "/sahbhojan/x", "/cylinders", "/stock/statement", "/registers/purchase/1", "/transfers/abc", "/notifications", "/settings", "/api/notifications/popup"]) {
    assert.equal(canOpen("BHANDAR_USER", p), true, p);
  }
  for (const p of ["/incoming", "/incoming/x", "/transfers", "/registers/personal", "/registers/expenses", "/registers/grainx", "/gate", "/donations", "/admin/users", "/audit", "/items", "/receivex"]) {
    assert.equal(canOpen("BHANDAR_USER", p), false, p);
  }
});

test("store user opens only the dashboard and the four central inventory pages", () => {
  for (const p of ["/", "/incoming", "/incoming/x", "/transfers", "/transfers/abc", "/purchases", "/purchases/new", "/purchases/1", "/reports", "/notifications", "/settings", "/api/notifications/popup"]) {
    assert.equal(canOpen("STORE_USER", p), true, p);
  }
  for (const p of ["/registers/grain", "/registers/personal", "/registers/purchase/1", "/stock", "/stock/statement", "/sahbhojan", "/cylinders", "/receive", "/gate", "/admin/users", "/items", "/purchasesx"]) {
    assert.equal(canOpen("STORE_USER", p), false, p);
  }
});

test("admin does not see the Akshay Bhandar or Stock room registers, but sees all stock", () => {
  for (const p of ["/", "/incoming", "/transfers/abc", "/purchases", "/reports", "/registers/adjustment", "/items", "/admin/users", "/audit", "/registers/grainx", "/stock", "/stock/statement", "/stock/abc"]) {
    assert.equal(canOpen("ADMIN", p), true, p);
  }
  for (const p of ["/registers/grain", "/registers/meals/new", "/registers/milk", "/registers/vegetables/1", "/registers/fruit", "/sahbhojan", "/sahbhojan/x", "/donations", "/cylinders/new", "/receive", "/registers/personal", "/registers/cleaning/1", "/registers/utensils", "/registers/purchase/1"]) {
    assert.equal(canOpen("ADMIN", p), false, p);
  }
});

test("Stock room user keeps its registers, Stock in, its stock and the material sent to it", () => {
  for (const p of ["/", "/receive", "/registers/personal", "/registers/cleaning/new", "/registers/utensils/1/edit", "/registers/purchase", "/registers/purchase/new", "/stock", "/stock/abc", "/stock/statement", "/transfers/abc", "/notifications", "/settings", "/api/notifications/popup"]) {
    assert.equal(canOpen("STOCK_ROOM_USER", p), true, p);
  }
  for (const p of ["/incoming", "/transfers", "/purchases", "/reports", "/registers/grain", "/registers/expenses", "/registers/adjustment", "/sahbhojan", "/cylinders", "/admin/users", "/items"]) {
    assert.equal(canOpen("STOCK_ROOM_USER", p), false, p);
  }
});

test("Swagat Kaksha and office users see only what is sent to them", () => {
  for (const role of ["SWAGAT_USER", "OFFICE_USER"] as const) {
    for (const p of ["/", "/receive", "/transfers/abc", "/notifications", "/settings"]) assert.equal(canOpen(role, p), true, `${role} ${p}`);
    for (const p of ["/incoming", "/transfers", "/stock", "/registers/personal", "/registers/grain", "/purchases", "/reports"]) assert.equal(canOpen(role, p), false, `${role} ${p}`);
  }
});

test("the Expenses register is closed to everyone", () => {
  for (const role of ["ADMIN", "STORE_USER", "BHANDAR_USER", "STOCK_ROOM_USER", "SWAGAT_USER", "OFFICE_USER"] as const) {
    for (const p of ["/registers/expenses", "/registers/expenses/new", "/registers/expenses/abc"]) assert.equal(canOpen(role, p), false, `${role} ${p}`);
  }
  assert.equal(canOpen("ADMIN", "/registers/expensesx"), true);
});

test("material is accepted only by the department's own user", () => {
  assert.equal(canReceiveFor("BHANDAR_USER", "AKSHAY_BHANDAR"), true);
  assert.equal(canReceiveFor("STORE_USER", "AKSHAY_BHANDAR"), false);
  assert.equal(canReceiveFor("ADMIN", "AKSHAY_BHANDAR"), false);
  assert.equal(canReceiveFor("STOCK_ROOM_USER", "STOCK_ROOM"), true);
  assert.equal(canReceiveFor("STORE_USER", "STOCK_ROOM"), false);
  assert.equal(canReceiveFor("SWAGAT_USER", "SWAGAT_KAKSHA"), true);
  assert.equal(canReceiveFor("OFFICE_USER", "PHP_OFFICE"), true);
  assert.equal(canReceiveFor("OFFICE_USER", "STOCK_ROOM"), false);
  assert.equal(canReceiveFor("STORE_USER", "SCHOOL"), true);
  assert.equal(canReceiveFor("BHANDAR_USER", "SCHOOL"), false);
});

test("roles", () => {
  assert.equal(isRole("BHANDAR_USER"), true);
  assert.equal(isRole("STOCK_ROOM_USER"), true);
  assert.equal(isRole("ROOT"), false);
  assert.equal(recordsBhandar("BHANDAR_USER"), true);
  assert.equal(recordsBhandar("STORE_USER"), false);
  assert.equal(recordsBhandar("ADMIN"), false);
  assert.equal(departmentOf("STOCK_ROOM_USER"), "STOCK_ROOM");
  assert.equal(departmentOf("BHANDAR_USER"), "AKSHAY_BHANDAR");
  assert.equal(departmentOf("STORE_USER"), null);
  assert.equal(keepsStock("STOCK_ROOM"), true);
  assert.equal(keepsStock("SWAGAT_KAKSHA"), false);
});
