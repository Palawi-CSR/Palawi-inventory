// Builds the database connection string from the environment. Server-side only: the credentials never reach the browser.
// MONGODB_URI is the cluster (shared with the Gate Register, MedTrack, SRP ... apps) and MONGODB_DB the inventory
// database on it. DATABASE_URL, if set, is used as it is (older setups).

/** Puts a database name into a MongoDB connection string, keeping its user, host and options. */
export function withDatabase(uri: string, db: string): string {
  const m = /^(mongodb(?:\+srv)?:\/\/[^/?]+)(\/[^?]*)?(\?.*)?$/.exec(uri.trim());
  if (!m) throw new Error("MONGODB_URI is not a MongoDB connection string");
  return `${m[1]}/${encodeURIComponent(db)}${m[3] ?? ""}`;
}

export function inventoryDatabaseUrl(env: Record<string, string | undefined> = process.env): string {
  if (env.DATABASE_URL) return env.DATABASE_URL;
  if (!env.MONGODB_URI || !env.MONGODB_DB) throw new Error("Set MONGODB_URI and MONGODB_DB (see .env.example)");
  return withDatabase(env.MONGODB_URI, env.MONGODB_DB);
}
