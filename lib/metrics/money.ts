// Cash rules:
//  * Net cash = successful customer payments (excluding sales tax) − processed refunds − disputed funds actually withdrawn
//    + recovered dispute reversals. Deductions on one payment never exceed what that payment brought in.
//  * Superseded offline entries (matched to an imported Stripe charge) never count; the Stripe row does.
//  * Processing fees are shown separately and never mixed into net cash.
import type { Dataset, Payment } from "../types";
import { inRange, TZ } from "../time";
import { idx, offerCodeOf } from "./index-cache";

export type LedgerKind = "payment" | "refund" | "dispute_withdrawal" | "dispute_reversal";
export interface LedgerEntry {
  at: Date; kind: LedgerKind; paymentId: string; offerCode: string | null; accountId: string | null;
  amountCents: number;   // signed: payments +, deductions −, reversals +
  feeCents: number;      // processing / dispute fees, positive = cost
  feeKnown: boolean;
  refId: string;
}

export const isCounted = (p: Payment) => p.status === "succeeded" && !p.supersededByPaymentId;
export const netOfTax = (p: Payment) => p.amountCents - (p.taxCents ?? 0);

const ledgerCache = new WeakMap<Dataset, LedgerEntry[]>();

export function cashLedger(ds: Dataset): LedgerEntry[] {
  const hit = ledgerCache.get(ds);
  if (hit) return hit;
  const out: LedgerEntry[] = [];
  const pay = idx(ds).paymentById;
  const remaining = new Map<string, number>();
  for (const p of ds.payments) {
    if (!isCounted(p)) continue;
    remaining.set(p.id, netOfTax(p));
    out.push({
      at: p.paidAt, kind: "payment", paymentId: p.id, offerCode: offerCodeOf(ds, p.offerId), accountId: p.accountId,
      amountCents: netOfTax(p), feeCents: p.feeCents ?? 0, feeKnown: p.feeCents != null, refId: p.id,
    });
  }
  type Ded = { at: Date; kind: LedgerKind; paymentId: string; amount: number; fee: number; refId: string };
  const deds: Ded[] = [];
  for (const r of ds.refunds) {
    if (r.status !== "succeeded" || !r.paymentId) continue;
    deds.push({ at: r.processedAt, kind: "refund", paymentId: r.paymentId, amount: r.amountCents, fee: 0, refId: r.id });
  }
  for (const d of ds.disputes) {
    if (!d.paymentId) continue;
    const withdrawnAt = d.fundsWithdrawnAt ?? (d.status === "lost" ? d.closedAt ?? d.openedAt : null);
    if (withdrawnAt) deds.push({ at: withdrawnAt, kind: "dispute_withdrawal", paymentId: d.paymentId, amount: d.amountCents, fee: d.feeCents, refId: d.id });
    if (d.status === "won" && withdrawnAt) {
      deds.push({ at: d.fundsReinstatedAt ?? d.closedAt ?? withdrawnAt, kind: "dispute_reversal", paymentId: d.paymentId, amount: -d.amountCents, fee: 0, refId: d.id + ":rev" });
    }
  }
  deds.sort((a, b) => a.at.getTime() - b.at.getTime());
  for (const d of deds) {
    const p = pay.get(d.paymentId);
    if (!p || !isCounted(p)) continue;
    const left = remaining.get(p.id) ?? 0;
    let amt: number;
    if (d.amount >= 0) { amt = Math.min(d.amount, left); remaining.set(p.id, left - amt); }
    else { amt = d.amount; remaining.set(p.id, left - amt); }  // reversal restores headroom
    out.push({
      at: d.at, kind: d.kind, paymentId: p.id, offerCode: offerCodeOf(ds, p.offerId), accountId: p.accountId,
      amountCents: -amt, feeCents: d.fee, feeKnown: true, refId: d.refId,
    });
  }
  out.sort((a, b) => a.at.getTime() - b.at.getTime());
  ledgerCache.set(ds, out);
  return out;
}

export interface CashSummary {
  grossCents: number; refundsCents: number; disputesCents: number; reversalsCents: number; netCents: number;
  feesCents: number; feeCoverage: { known: number; total: number }; paymentCount: number; taxExcludedCents: number;
}

export function cashSummary(ds: Dataset, range: { start: string; end: string }, filter: { offerCode?: string | null; accountIds?: Set<string | null> } = {}): CashSummary {
  const s: CashSummary = { grossCents: 0, refundsCents: 0, disputesCents: 0, reversalsCents: 0, netCents: 0, feesCents: 0, feeCoverage: { known: 0, total: 0 }, paymentCount: 0, taxExcludedCents: 0 };
  const tz = ds.timezone || TZ;
  for (const e of cashLedger(ds)) {
    if (filter.offerCode && e.offerCode !== filter.offerCode) continue;
    if (filter.accountIds && !filter.accountIds.has(e.accountId)) continue;
    if (!inRange(e.at, range, tz)) continue;
    s.netCents += e.amountCents;
    s.feesCents += e.feeCents;
    if (e.kind === "payment") {
      s.grossCents += e.amountCents; s.paymentCount++; s.feeCoverage.total++; if (e.feeKnown) s.feeCoverage.known++;
      s.taxExcludedCents += idx(ds).paymentById.get(e.paymentId)?.taxCents ?? 0;
    } else if (e.kind === "refund") s.refundsCents += -e.amountCents;
    else if (e.kind === "dispute_withdrawal") s.disputesCents += -e.amountCents;
    else s.reversalsCents += e.amountCents;
  }
  return s;
}

/** Net cash per account (all time up to `until` local date, optional offer). */
export function netCashByAccount(ds: Dataset, opts: { offerCode?: string | null; until?: string; from?: string } = {}): Map<string | null, number> {
  const m = new Map<string | null, number>();
  for (const e of cashLedger(ds)) {
    if (opts.offerCode && e.offerCode !== opts.offerCode) continue;
    if ((opts.until || opts.from) && !inRange(e.at, { start: opts.from ?? "1900-01-01", end: opts.until ?? "2999-12-31" }, ds.timezone)) continue;
    m.set(e.accountId, (m.get(e.accountId) ?? 0) + e.amountCents);
  }
  return m;
}
