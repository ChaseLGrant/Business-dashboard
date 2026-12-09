// Scheduled refresh for configured connectors (Vercel Cron → GET with Authorization: Bearer CRON_SECRET).
// Unconfigured connectors are skipped and stay "Not connected"; failures are recorded, never shown as live.
import { db, withBusiness } from "@/lib/db";
import { CONNECTORS, connectorConfigured } from "@/lib/connectors";
import { addDays, todayLocal } from "@/lib/time";

export const maxDuration = 300;

export async function GET(req: Request) {
  if (!process.env.CRON_SECRET || req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) return new Response("unauthorized", { status: 401 });
  const businessId = process.env.LIVE_BUSINESS_ID;
  if (!businessId) return new Response("LIVE_BUSINESS_ID not set", { status: 503 });
  const today = todayLocal();
  const days = Number(new URL(req.url).searchParams.get("days") ?? 7);
  const range = { start: addDays(today, -days), end: today };
  const results: Record<string, string> = {};
  for (const c of CONNECTORS) {
    if (!c.run) continue;
    if (!connectorConfigured(c)) { results[c.source] = "awaiting setup"; continue; }
    try {
      await withBusiness(db(), "00000000-0000-0000-0000-000000000000", businessId, (tx) => c.run!(tx, businessId, range, today));
      results[c.source] = "ok";
    } catch (e) {
      const msg = String(e instanceof Error ? e.message : e).slice(0, 500);
      await withBusiness(db(), "00000000-0000-0000-0000-000000000000", businessId, (tx) => tx`update source_connections set status = 'error', last_attempt_at = now(), last_error = ${msg} where source = ${c.source}`);
      results[c.source] = "error: " + msg;
    }
  }
  return Response.json({ range, results });
}
