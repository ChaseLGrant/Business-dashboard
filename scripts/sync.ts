// CLI refresh / backfill: npm run sync -- [source|all] [fromDate] [toDate]
// Runs only connectors whose credentials are set in the server environment. Safe to re-run: every write is an idempotent upsert.
import { makeDb, withBusiness } from "../lib/db";
import { CONNECTORS, connectorConfigured } from "../lib/connectors";
import { addDays, todayLocal } from "../lib/time";

async function main() {
  const [which = "all", from, to] = process.argv.slice(2);
  const businessId = process.env.LIVE_BUSINESS_ID;
  if (!businessId) throw new Error("Set LIVE_BUSINESS_ID (printed by npm run user:create)");
  const sql = makeDb(process.env.DATABASE_ADMIN_URL ?? process.env.DATABASE_URL!);
  const today = todayLocal();
  const range = { start: from ?? addDays(today, -7), end: to ?? today };
  for (const c of CONNECTORS) {
    if (!c.run || (which !== "all" && which !== c.source)) continue;
    if (!connectorConfigured(c)) { console.log(`${c.source}: awaiting setup (needs ${c.env.join(", ")})`); continue; }
    try {
      const r = await withBusiness(sql, "00000000-0000-0000-0000-000000000000", businessId, (tx) => c.run!(tx, businessId, range, today));
      console.log(`${c.source}: ok`, JSON.stringify(r));
    } catch (e) {
      console.error(`${c.source}: FAILED`, e instanceof Error ? e.message : e);
      await withBusiness(sql, "00000000-0000-0000-0000-000000000000", businessId, (tx) => tx`update source_connections set status = 'error', last_attempt_at = now(), last_error = ${String(e).slice(0, 500)} where source = ${c.source}`);
      process.exitCode = 1;
    }
  }
  await sql.end();
}
main().catch((e) => { console.error(e); process.exit(1); });
