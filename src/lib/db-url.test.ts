import { test } from "node:test";
import assert from "node:assert/strict";
import { inventoryDatabaseUrl, withDatabase } from "./db-url.ts";

test("puts the database name into the cluster connection string", () => {
  assert.equal(withDatabase("mongodb+srv://u:p%40x@c.example.net/?retryWrites=true&appName=A", "Palawi-Inventory"), "mongodb+srv://u:p%40x@c.example.net/Palawi-Inventory?retryWrites=true&appName=A");
  assert.equal(withDatabase("mongodb+srv://u:p@c.example.net", "Palawi-Inventory"), "mongodb+srv://u:p@c.example.net/Palawi-Inventory");
  assert.equal(withDatabase("mongodb://u:p@h1:27017,h2:27017/old?replicaSet=rs", "x"), "mongodb://u:p@h1:27017,h2:27017/x?replicaSet=rs");
  assert.throws(() => withDatabase("postgres://x", "y"));
});

test("DATABASE_URL wins; otherwise both MONGODB_ variables are needed", () => {
  assert.equal(inventoryDatabaseUrl({ DATABASE_URL: "mongodb://a/b", MONGODB_URI: "mongodb://c", MONGODB_DB: "d" }), "mongodb://a/b");
  assert.equal(inventoryDatabaseUrl({ MONGODB_URI: "mongodb://c/", MONGODB_DB: "d" }), "mongodb://c/d");
  assert.throws(() => inventoryDatabaseUrl({ MONGODB_URI: "mongodb://c" }));
});
