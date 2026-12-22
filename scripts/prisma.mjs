// Runs the Prisma CLI against the inventory database built from MONGODB_URI + MONGODB_DB (see src/lib/db-url.ts),
// so the connection string is never written into a file. Usage: node scripts/prisma.mjs db push
import { spawnSync } from "node:child_process";

try {
  process.loadEnvFile();
} catch {
  // Variables may come from the environment instead.
}
const { inventoryDatabaseUrl } = await import("../src/lib/db-url.ts");
const env = { ...process.env, DATABASE_URL: inventoryDatabaseUrl() };
const r = spawnSync(process.execPath, ["node_modules/prisma/build/index.js", ...process.argv.slice(2)], { stdio: "inherit", env });
process.exit(r.status ?? 1);
