// Writes an in-memory Dataset (demo or test) into a freshly created business.
import type { Tx } from "../db";
import type { Dataset } from "../types";
import { createBusiness } from "../business";

const snake = (k: string) => k.replace(/[A-Z]/g, (c) => "_" + c.toLowerCase());

async function insert(tx: Tx, table: string, rows: Record<string, unknown>[], b: string, importId: string | null, drop: string[] = []) {
  if (!rows.length) return;
  for (let i = 0; i < rows.length; i += 400) {
    const chunk = rows.slice(i, i + 400).map((r) => {
      const o: Record<string, unknown> = { business_id: b };
      for (const [k, v] of Object.entries(r)) if (!drop.includes(k)) o[snake(k)] = v;
      if (importId && ["ad_daily", "leads", "payments", "appointments", "subscriptions", "web_daily", "telegram_daily", "touchpoints", "free_signups", "refunds", "content_daily"].includes(table)) o.import_id = importId;
      return o;
    });
    const cols = Object.keys(chunk[0]);
    const params: unknown[] = [];
    const values = chunk.map((r) => `(${cols.map((c) => { params.push(r[c]); return `$${params.length}`; }).join(",")})`).join(",");
    await tx.unsafe(`insert into ${table} (${cols.join(",")}) values ${values}`, params as never[]);
  }
}

export async function persistDataset(tx: Tx, ds: Dataset, name: string, ownerUserId?: string): Promise<string> {
  const b = await createBusiness(tx, name, ds.isDemo, ownerUserId);
  const offers = await tx`select id, code from offers where business_id = ${b}`;
  const plans = await tx`select id, code from plans where business_id = ${b}`;
  const om = new Map(ds.offers.map((o) => [o.id, offers.find((x) => x.code === o.code)!.id as string]));
  const pm = new Map(ds.plans.map((p) => [p.id, plans.find((x) => x.code === p.code)!.id as string]));
  const mapO = (id: string | null) => (id ? om.get(id) ?? null : null);
  const mapP = (id: string | null) => (id ? pm.get(id) ?? null : null);
  const [imp] = await tx`insert into imports (business_id, source, kind, method, status, rows_total, finished_at, triggered_by) values (${b}, 'demo', 'demo', 'demo', 'succeeded', 0, now(), 'demo generator') returning id`;
  const importId = imp.id as string;
  for (const s of ds.decisionSettings) {
    await tx`update decision_settings set acceptable_cost_cents = ${s.acceptableCostCents}, min_sample = ${s.minSample}, maturity_days = ${s.maturityDays} where offer_id = ${mapO(s.offerId)!}`;
  }
  await insert(tx, "goals", ds.goals.map((g) => ({ ...g, offerId: mapO(g.offerId) })), b, null);
  await insert(tx, "campaigns", ds.campaigns.map((c) => ({ ...c, offerId: mapO(c.offerId), platform: "meta" })), b, null);
  await insert(tx, "ad_sets", ds.adSets, b, null);
  await insert(tx, "ads", ds.ads, b, null);
  await insert(tx, "ad_daily", ds.adDaily, b, importId);
  await insert(tx, "ad_period_reach", ds.adPeriodReach, b, null);
  await insert(tx, "accounts", ds.accounts, b, null);
  await insert(tx, "people", ds.people, b, null);
  await insert(tx, "touchpoints", ds.touchpoints, b, importId);
  await insert(tx, "leads", ds.leads.map((l) => ({ ...l, offerId: mapO(l.offerId) })), b, importId);
  await insert(tx, "free_signups", ds.freeSignups, b, importId);
  await insert(tx, "deals", ds.deals.map((d) => ({ ...d, offerId: mapO(d.offerId) })), b, null);
  await insert(tx, "stage_events", ds.stageEvents, b, null);
  await insert(tx, "appointments", ds.appointments, b, importId);
  await insert(tx, "agreements", ds.agreements, b, null);
  await insert(tx, "installments", ds.installments, b, null);
  await insert(tx, "subscriptions", ds.subscriptions.map((s) => ({ ...s, offerId: mapO(s.offerId), planId: mapP(s.planId) })), b, importId);
  await insert(tx, "subscription_events", ds.subscriptionEvents, b, null);
  await insert(tx, "payments", ds.payments.map((p) => ({ ...p, offerId: mapO(p.offerId), planId: mapP(p.planId) })), b, importId);
  await insert(tx, "refunds", ds.refunds.map((r) => ({ ...r, source: "stripe" })), b, importId);
  await insert(tx, "disputes", ds.disputes.map((r) => ({ ...r, source: "stripe" })), b, null);
  await insert(tx, "refund_requests", ds.refundRequests, b, null);
  await insert(tx, "costs", ds.costs.map((c) => ({ ...c, offerId: mapO(c.offerId) })), b, null);
  await insert(tx, "tracking_links", ds.trackingLinks, b, null);
  await insert(tx, "content_items", ds.contentItems, b, null);
  await insert(tx, "content_daily", ds.contentDaily, b, importId);
  await insert(tx, "web_daily", ds.webDaily, b, importId);
  await insert(tx, "telegram_daily", ds.telegramDaily, b, importId);
  const unmatched = ds.payments.filter((p) => !p.accountId);
  for (const p of unmatched) await tx`insert into match_reviews (business_id, entity_type, entity_id, reason) values (${b}, 'payment', ${p.id}, 'DEMO: payment not matched to a customer')`;
  for (const s of ["meta_ads", "meta_leads", "typeform", "calendly", "stripe", "ga4", "telegram", "social"]) {
    await tx`update source_connections set status = 'csv', last_success_at = now(), last_attempt_at = now() where business_id = ${b} and source = ${s}`;
  }
  await tx`update imports set rows_total = ${ds.payments.length + ds.leads.length + ds.adDaily.length} where id = ${importId}`;
  return b;
}
