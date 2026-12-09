// Reconciliation: (1) dashboard totals vs stored source rows for a date range with every difference explained,
// (2) a fresh source export vs what is stored (missing, extra, changed rows).
import type { Tx } from "./db";
import type { Dataset } from "./types";
import { cashSummary, isCounted } from "./metrics/money";
import { dateInRange, inRange } from "./time";
import { kindByKey } from "./import/kinds";
import { autoMap } from "./import/parse";
import { mapRows, parseCsv } from "./import/run";

export interface ReconLine { label: string; cents?: number; count?: number; note: string; href?: string }

export function reconcileCash(ds: Dataset, range: { start: string; end: string }) {
  const tz = ds.timezone;
  const inR = (d: Date) => inRange(d, range, tz);
  const stripeAll = ds.payments.filter((p) => p.source === "stripe" && inR(p.paidAt));
  const stripeOk = stripeAll.filter((p) => p.status === "succeeded");
  const offline = ds.payments.filter((p) => p.source === "offline" && inR(p.paidAt));
  const cs = cashSummary(ds, range);
  const lines: ReconLine[] = [
    { label: "Stripe charges in range (all statuses)", cents: stripeAll.reduce((a, p) => a + p.amountCents, 0), count: stripeAll.length, note: "As stored from Stripe" },
    { label: "− failed / pending charges", cents: -stripeAll.filter((p) => p.status !== "succeeded").reduce((a, p) => a + p.amountCents, 0), count: stripeAll.length - stripeOk.length, note: "Never counted as cash", href: "/records?type=payments&filter=failed" },
    { label: "− sales tax collected", cents: -stripeOk.reduce((a, p) => a + p.taxCents, 0), note: "Excluded from net cash" },
    { label: "+ offline payments (not superseded)", cents: offline.filter(isCounted).reduce((a, p) => a + p.amountCents - p.taxCents, 0), count: offline.filter(isCounted).length, note: "Authorized manual entries", href: "/records?type=payments&filter=offline" },
    { label: "  offline entries superseded by Stripe", cents: offline.filter((p) => p.supersededByPaymentId).reduce((a, p) => a + p.amountCents, 0), count: offline.filter((p) => p.supersededByPaymentId).length, note: "Shown for audit, not counted (would double count)" },
    { label: "= Gross cash (dashboard)", cents: cs.grossCents, count: cs.paymentCount, note: "" },
    { label: "− refunds processed in range", cents: -cs.refundsCents, note: "Only succeeded refunds", href: "/records?type=refunds" },
    { label: "− disputed funds withdrawn in range", cents: -cs.disputesCents, note: "", href: "/records?type=disputes" },
    { label: "+ dispute reversals", cents: cs.reversalsCents, note: "Recovered disputes" },
    { label: "= Net cash (dashboard)", cents: cs.netCents, note: "Processing fees shown separately: $" + (cs.feesCents / 100).toFixed(2) },
  ];
  const computed = lines[0].cents! + lines[1].cents! + lines[2].cents! + lines[3].cents!;
  const unexplained = cs.grossCents - computed;
  const unmatched = ds.payments.filter((p) => isCounted(p) && !p.accountId && inR(p.paidAt));
  return { lines, unexplainedCents: unexplained, unmatched, unmatchedCents: unmatched.reduce((a, p) => a + p.amountCents, 0) };
}

export function reconcileOther(ds: Dataset, range: { start: string; end: string }) {
  const tz = ds.timezone;
  const spend = ds.adDaily.filter((r) => dateInRange(r.date, range)).reduce((a, r) => a + r.spendCents, 0);
  const appts = ds.appointments.filter((a) => inRange(a.scheduledStart, range, tz));
  const leads = ds.leads.filter((l) => inRange(l.createdAt, range, tz));
  return {
    spendCents: spend, adDays: ds.adDaily.filter((r) => dateInRange(r.date, range)).length,
    appointments: { total: appts.length, counted: appts.filter((a) => a.status === "scheduled").length, canceled: appts.filter((a) => a.status === "canceled").length,
      rescheduled: appts.filter((a) => a.status === "rescheduled").length, unknownOutcome: appts.filter((a) => a.status === "scheduled" && a.outcome === "unknown").length,
      unmatched: appts.filter((a) => !a.dealId).length },
    leads: { total: leads.length, unmatched: leads.filter((l) => !l.accountId).length, bySource: Object.entries(leads.reduce<Record<string, number>>((m, l) => ((m[l.sourceSystem] = (m[l.sourceSystem] ?? 0) + 1), m), {})) },
  };
}

/** Compare an original export file against stored rows for the range. */
export async function reconcileFile(tx: Tx, businessId: string, kindKey: string, text: string, range: { start: string; end: string }) {
  const kind = kindByKey(kindKey);
  if (!kind) throw new Error("Unknown kind");
  const { headers, rows } = parseCsv(text);
  const parsed = mapRows(kindKey, rows, autoMap(kind.fields, headers)).filter((r) => !r.errors.length);
  const day = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v));
  const inR = (v: unknown) => { const d = day(v); return d >= range.start && d <= range.end; };
  type Item = { id: string; cents: number; note?: string };
  let file: Item[] = []; let stored: Item[] = [];
  if (kindKey === "stripe_payments") {
    file = parsed.filter((r) => inR(r.values.paid_at)).map((r) => ({ id: r.values.payment_id, cents: r.values.amount, note: r.values.status }));
    stored = (await tx`select native_id, amount_cents, status from payments where business_id = ${businessId} and source = 'stripe'
      and (paid_at at time zone 'America/Los_Angeles')::date between ${range.start} and ${range.end}`).map((x) => ({ id: x.nativeId as string, cents: x.amountCents as number, note: x.status as string }));
  } else if (kindKey === "meta_ads_daily") {
    file = parsed.filter((r) => inR(r.values.date)).map((r) => ({ id: `${r.values.ad_id}|${r.values.date}`, cents: r.values.spend }));
    stored = (await tx`select a.native_id, d.date, d.spend_cents from ad_daily d join ads a on a.id = d.ad_id where d.business_id = ${businessId} and d.date between ${range.start} and ${range.end}`)
      .map((x) => ({ id: `${x.nativeId}|${x.date}`, cents: x.spendCents as number }));
  } else if (kindKey === "calendly") {
    file = parsed.filter((r) => inR(r.values.start_time)).map((r) => ({ id: r.values.invitee_id, cents: 0, note: r.values.status }));
    stored = (await tx`select native_id, status from appointments where business_id = ${businessId} and (scheduled_start at time zone 'America/Los_Angeles')::date between ${range.start} and ${range.end}`)
      .map((x) => ({ id: x.nativeId as string, cents: 0, note: x.status as string }));
  } else if (kindKey === "meta_leads") {
    file = parsed.filter((r) => inR(r.values.created_time)).map((r) => ({ id: r.values.lead_id, cents: 0 }));
    stored = (await tx`select native_lead_id from leads where business_id = ${businessId} and source_system = 'meta_instant_form' and (created_at at time zone 'America/Los_Angeles')::date between ${range.start} and ${range.end}`)
      .map((x) => ({ id: x.nativeLeadId as string, cents: 0 }));
  } else throw new Error("File reconciliation supports stripe_payments, meta_ads_daily, calendly and meta_leads");
  const fm = new Map(file.map((x) => [x.id, x])); const sm = new Map(stored.map((x) => [x.id, x]));
  const missing = file.filter((x) => !sm.has(x.id));
  const extra = stored.filter((x) => !fm.has(x.id));
  const changed = file.filter((x) => sm.has(x.id) && sm.get(x.id)!.cents !== x.cents).map((x) => ({ id: x.id, fileCents: x.cents, storedCents: sm.get(x.id)!.cents }));
  return {
    fileRows: file.length, storedRows: stored.length, fileCents: file.reduce((a, x) => a + x.cents, 0), storedCents: stored.reduce((a, x) => a + x.cents, 0),
    missing, extra, changed,
    explanation: [
      missing.length ? `${missing.length} rows in the export are not stored yet — import this file to add them.` : "Every export row is stored.",
      extra.length ? `${extra.length} stored rows are not in this export (a different export window/time zone, webhook rows, or rows removed at the source).` : "No stored rows are missing from the export.",
      changed.length ? `${changed.length} rows changed at the source since they were stored (Meta restates recent days) — re-import to update.` : "No amounts differ.",
      "Range uses America/Los_Angeles local dates; Stripe exports are in UTC, so rows near midnight can fall on a different day.",
    ],
  };
}
