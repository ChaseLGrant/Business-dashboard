// Stripe connector: restricted read-only key, API sync for backfills + signed webhooks for near-real-time.
// Docs: https://docs.stripe.com/api (charges, refunds, disputes, subscriptions), https://docs.stripe.com/webhooks/signature
// The API version is pinned so charge.invoice/invoice.subscription keep their shape.
import { createHmac, timingSafeEqual } from "node:crypto";
import type { Tx } from "../db";
import { runImport } from "../import/run";
import { getJson } from "./http";
import type { Row } from "../import/kinds";

export const STRIPE_API_VERSION = "2024-06-20";
const base = "https://api.stripe.com/v1";

async function list(path: string, params: Record<string, string>, key: string): Promise<any[]> {
  const out: any[] = [];
  let after: string | undefined;
  for (let page = 0; page < 200; page++) {
    const q = new URLSearchParams({ limit: "100", ...params, ...(after ? { starting_after: after } : {}) });
    const r = await getJson<{ data: any[]; has_more: boolean }>(`${base}${path}?${q}`, { headers: { Authorization: `Bearer ${key}`, "Stripe-Version": STRIPE_API_VERSION } });
    out.push(...r.data);
    if (!r.has_more || !r.data.length) break;
    after = r.data[r.data.length - 1].id;
  }
  return out;
}

const ts = (s?: number | null) => (s ? new Date(s * 1000) : null);

export function chargeToRow(c: any): Row {
  const inv = typeof c.invoice === "object" ? c.invoice : null;
  const line = inv?.lines?.data?.[0];
  return {
    payment_id: c.id, paid_at: ts(c.created), amount: c.amount, amount_refunded: 0, fee: typeof c.balance_transaction === "object" ? c.balance_transaction?.fee ?? null : null,
    tax: inv?.tax ?? 0, status: c.status === "succeeded" ? "succeeded" : c.status === "pending" ? "pending" : "failed",
    email: c.billing_details?.email ?? c.receipt_email ?? (typeof c.customer === "object" ? c.customer?.email : null), customer_name: c.billing_details?.name ?? null,
    description: c.description ?? line?.description ?? null, subscription_id: inv?.subscription ?? null, price_id: line?.price?.id ?? null,
    lead_ref: c.metadata?.lead_ref ?? c.metadata?.client_reference_id ?? null, offer: c.metadata?.offer ?? null, plan: c.metadata?.plan ?? null,
    renewal_mode: ["auto", "fixed", "unknown"].includes(c.metadata?.renewal_mode) ? c.metadata.renewal_mode : null, kind: null,
  };
}
export function refundToRow(r: any): Row {
  return { refund_id: r.id, payment_id: typeof r.charge === "object" ? r.charge?.id : r.charge, amount: r.amount, created: ts(r.created), status: r.status, reason: r.reason ?? null };
}
export function disputeToRow(d: any): Row {
  const withdrawn = (d.balance_transactions ?? []).find((b: any) => b.amount < 0);
  const reinstated = (d.balance_transactions ?? []).find((b: any) => b.amount > 0);
  return { dispute_id: d.id, payment_id: typeof d.charge === "object" ? d.charge?.id : d.charge, amount: d.amount, fee: withdrawn?.fee ?? 0, status: d.status,
    opened_at: ts(d.created), withdrawn_at: ts(withdrawn?.created), reinstated_at: ts(reinstated?.created), closed_at: d.status === "won" || d.status === "lost" ? ts(reinstated?.created ?? withdrawn?.created) : null };
}
export function subscriptionToRow(s: any): Row {
  const item = s.items?.data?.[0];
  const price = item?.price;
  const months = price?.recurring ? (price.recurring.interval === "year" ? 12 : price.recurring.interval === "month" ? 1 : 1) * (price.recurring.interval_count ?? 1) : null;
  return {
    subscription_id: s.id, email: typeof s.customer === "object" ? s.customer?.email : null, customer_name: typeof s.customer === "object" ? s.customer?.name : null,
    lead_ref: s.metadata?.lead_ref ?? null, price_id: price?.id ?? null, plan: s.metadata?.plan ?? null, amount: price?.unit_amount ?? null, interval_months: months,
    quantity: item?.quantity ?? 1, status: s.status, created: ts(s.start_date ?? s.created), trial_start: ts(s.trial_start), trial_end: ts(s.trial_end),
    period_start: ts(s.current_period_start ?? item?.current_period_start), period_end: ts(s.current_period_end ?? item?.current_period_end),
    cancel_at_period_end: !!s.cancel_at_period_end, cancel_at: ts(s.cancel_at), canceled_at: ts(s.canceled_at), ended_at: ts(s.ended_at),
    renewal_mode: ["auto", "fixed", "unknown"].includes(s.metadata?.renewal_mode) ? s.metadata.renewal_mode : null, replaces: s.metadata?.replaces ?? null,
  };
}

export async function syncStripe(tx: Tx, businessId: string, range: { start: string; end: string }, user = "sync") {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error("STRIPE_SECRET_KEY is not set");
  const created = { "created[gte]": String(Math.floor(Date.parse(range.start + "T00:00:00Z") / 1000) - 86400), "created[lte]": String(Math.floor(Date.parse(range.end + "T23:59:59Z") / 1000) + 86400) };
  const subs = await list("/subscriptions", { status: "all", "expand[0]": "data.customer", ...created }, key);
  const charges = await list("/charges", { ...created, "expand[0]": "data.invoice", "expand[1]": "data.balance_transaction" }, key);
  const refunds = await list("/refunds", created, key);
  const disputes = await list("/disputes", { ...created, "expand[0]": "data.balance_transactions" }, key);
  const out = [];
  out.push(await runImport(tx, businessId, user, "stripe_subscriptions", { rows: subs.map(subscriptionToRow), method: "api", rangeStart: range.start, rangeEnd: range.end }));
  out.push(await runImport(tx, businessId, user, "stripe_payments", { rows: charges.map(chargeToRow), method: "api", rangeStart: range.start, rangeEnd: range.end }));
  out.push(await runImport(tx, businessId, user, "stripe_refunds", { rows: refunds.map(refundToRow), method: "api", rangeStart: range.start, rangeEnd: range.end }));
  out.push(await runImport(tx, businessId, user, "stripe_disputes", { rows: disputes.map(disputeToRow), method: "api", rangeStart: range.start, rangeEnd: range.end }));
  return out;
}

/** Verifies a Stripe-Signature header (v1 HMAC-SHA256 over "t.payload"), tolerance 5 minutes. */
export function verifyStripeSignature(payload: string, header: string | null, secret: string, nowSec = Math.floor(Date.now() / 1000)): boolean {
  if (!header) return false;
  const t = Number(header.split(",").find((p) => p.startsWith("t="))?.slice(2));
  if (!t || Math.abs(nowSec - t) > 300) return false;
  const expected = createHmac("sha256", secret).update(`${t}.${payload}`).digest();
  return header.split(",").filter((p) => p.startsWith("v1=")).some((p) => {
    const sig = Buffer.from(p.slice(3), "hex");
    return sig.length === expected.length && timingSafeEqual(sig, expected);
  });
}

/** Processes a verified Stripe event once. A replayed event ID is acknowledged and ignored. */
export async function handleStripeEvent(tx: Tx, businessId: string, event: any): Promise<"processed" | "duplicate" | "ignored"> {
  const ins = await tx`insert into raw_events (business_id, source, event_id, event_type, occurred_at) values (${businessId}, 'stripe', ${event.id}, ${event.type}, ${new Date(event.created * 1000)})
    on conflict do nothing returning event_id`;
  if (!ins.length) return "duplicate";
  const o = event.data?.object;
  let kind: string | null = null; let row: Row | null = null;
  if (/^charge\.(succeeded|failed|captured|updated)$/.test(event.type)) { kind = "stripe_payments"; row = chargeToRow(o); }
  else if (event.type === "charge.refunded" || event.type === "refund.created" || event.type === "refund.updated") {
    const refunds = event.type === "charge.refunded" ? o.refunds?.data ?? [] : [o];
    for (const r of refunds) await runImport(tx, businessId, "stripe-webhook", "stripe_refunds", { rows: [refundToRow(r)], method: "webhook" });
  } else if (event.type.startsWith("charge.dispute.")) { kind = "stripe_disputes"; row = disputeToRow(o); }
  else if (event.type.startsWith("customer.subscription.")) { kind = "stripe_subscriptions"; row = subscriptionToRow(o); }
  else if (event.type === "invoice.payment_failed" && o.subscription) {
    const s = await tx`select id from subscriptions where business_id = ${businessId} and native_id = ${o.subscription}`;
    if (s.length) await tx`insert into subscription_events (business_id, subscription_id, type, occurred_at, native_id, amount_cents)
      values (${businessId}, ${s[0].id as string}, 'payment_failed', ${new Date(event.created * 1000)}, ${o.id}, ${o.amount_due ?? null}) on conflict do nothing`;
  }
  if (kind && row) await runImport(tx, businessId, "stripe-webhook", kind, { rows: [row], method: "webhook" });
  await tx`update raw_events set processed_at = now() where business_id = ${businessId} and source = 'stripe' and event_id = ${event.id}`;
  return kind || event.type.startsWith("charge.refunded") || event.type.startsWith("invoice.") ? "processed" : "ignored";
}
