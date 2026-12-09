// Recruiting Insider Plus: paid access, MRR, churn, renewals, trials.
//  * Paid access = a counted payment has been made on the term and the term has not ended.
//  * MRR (confirmed) = Σ actual price / interval months over active, paid, AUTO-renewing terms.
//    Fixed-term passes add paid access and 0 MRR. Unknown renewal terms add paid access, are flagged and
//    excluded from confirmed MRR. Trials contribute nothing. Past-due terms are shown as at risk, not MRR.
//  * One account counts once: overlapping recurring terms (plan change, retry, duplicate) keep the most recent.
//  * Team deals: the purchasing account counts once; seats are tracked separately.
import type { Dataset, Subscription } from "../types";
import { addDays, diffDays, inRange, localDate, rangeEndInstant, startOfLocalDay } from "../time";
import { isCounted } from "./money";
import { idx, offerCodeOf } from "./index-cache";

export interface SubState { sub: Subscription; firstPaidAt: Date | null; lastPaidAt: Date | null; paidCount: number; accessEnd: Date | null }

const stateCache = new WeakMap<Dataset, Map<string, SubState>>();

export function subStates(ds: Dataset): Map<string, SubState> {
  const hit = stateCache.get(ds);
  if (hit) return hit;
  const m = new Map<string, SubState>();
  for (const s of ds.subscriptions) m.set(s.id, { sub: s, firstPaidAt: null, lastPaidAt: null, paidCount: 0, accessEnd: null });
  for (const p of ds.payments) {
    if (!isCounted(p) || !p.subscriptionId) continue;
    const st = m.get(p.subscriptionId);
    if (!st) continue;
    st.paidCount++;
    if (!st.firstPaidAt || p.paidAt < st.firstPaidAt) st.firstPaidAt = p.paidAt;
    if (!st.lastPaidAt || p.paidAt > st.lastPaidAt) st.lastPaidAt = p.paidAt;
  }
  for (const st of m.values()) {
    const s = st.sub;
    if (s.endedAt) st.accessEnd = s.endedAt;
    else if (s.status === "past_due" || s.status === "unpaid") st.accessEnd = s.currentPeriodStart ?? s.currentPeriodEnd;
    else if (s.status === "canceled" || s.status === "expired") st.accessEnd = s.currentPeriodEnd ?? st.lastPaidAt;
    else if (s.renewalMode === "auto") st.accessEnd = null; // open-ended while active
    else st.accessEnd = s.currentPeriodEnd;             // fixed / unknown: expires at period end
  }
  stateCache.set(ds, m);
  return m;
}

export const hasPaidAccess = (st: SubState, at: Date) =>
  !!st.firstPaidAt && st.firstPaidAt <= at && (st.accessEnd == null || st.accessEnd > at);

export interface ActiveTerm { st: SubState; accountKey: string; planCode: string; mrrCents: number; confirmed: boolean; renewal: Subscription["renewalMode"] }

/** One term per paying account at an instant (most recently started wins). */
export function activeTerms(ds: Dataset, at: Date): { terms: ActiveTerm[]; duplicates: SubState[]; pastDue: SubState[] } {
  const byAcc = new Map<string, SubState[]>();
  const pastDue: SubState[] = [];
  for (const st of subStates(ds).values()) {
    if (offerCodeOf(ds, st.sub.offerId) !== "plus") continue;
    if (!hasPaidAccess(st, at)) {
      if ((st.sub.status === "past_due" || st.sub.status === "unpaid") && st.firstPaidAt && st.firstPaidAt <= at) pastDue.push(st);
      continue;
    }
    const k = st.sub.accountId ?? `sub:${st.sub.id}`;
    const arr = byAcc.get(k) ?? [];
    arr.push(st);
    byAcc.set(k, arr);
  }
  const terms: ActiveTerm[] = [];
  const duplicates: SubState[] = [];
  for (const [k, arr] of byAcc) {
    arr.sort((a, b) => b.sub.startedAt.getTime() - a.sub.startedAt.getTime());
    const st = arr[0];
    duplicates.push(...arr.slice(1));
    const plan = st.sub.planId ? idx(ds).planById.get(st.sub.planId) : undefined;
    const confirmed = st.sub.renewalMode === "auto";
    terms.push({
      st, accountKey: k, planCode: plan?.code ?? `${st.sub.intervalMonths}mo`,
      mrrCents: confirmed ? st.sub.priceCents / st.sub.intervalMonths : 0, // full precision; round only for display
      confirmed, renewal: st.sub.renewalMode,
    });
  }
  return { terms, duplicates, pastDue };
}

export function mrrAt(ds: Dataset, at: Date) {
  const { terms, duplicates, pastDue } = activeTerms(ds, at);
  const mrr = terms.reduce((a, t) => a + t.mrrCents, 0);
  const unverified = terms.filter((t) => t.renewal === "unknown");
  const unverifiedMonthlyEquivalent = unverified.reduce((a, t) => a + t.st.sub.priceCents / t.st.sub.intervalMonths, 0);
  const byPlan = new Map<string, { members: number; seats: number; mrrCents: number; auto: number; fixed: number; unknown: number }>();
  for (const t of terms) {
    const b = byPlan.get(t.planCode) ?? { members: 0, seats: 0, mrrCents: 0, auto: 0, fixed: 0, unknown: 0 };
    b.members++; b.seats += t.st.sub.seats; b.mrrCents += t.mrrCents; b[t.renewal]++;
    byPlan.set(t.planCode, b);
  }
  return { mrrCents: mrr, members: terms.length, seats: terms.reduce((a, t) => a + t.st.sub.seats, 0), byPlan, terms, unverified, unverifiedMonthlyEquivalent, duplicates, pastDue };
}

/** Recurring churn: opening auto-renewing paying accounts; numerator = those from the same base whose access ended in range. */
export function recurringChurn(ds: Dataset, range: { start: string; end: string }, now: Date) {
  const open = startOfLocalDay(range.start, ds.timezone);
  const close = minDate(rangeEndInstant(range, ds.timezone), now);
  const base = activeTerms(ds, open).terms.filter((t) => t.renewal === "auto");
  const stillThere = new Set(activeTerms(ds, close).terms.map((t) => t.accountKey));
  const lost = base.filter((t) => !stillThere.has(t.accountKey));
  return { base, lost };
}

const minDate = (a: Date, b: Date) => (a < b ? a : b);

function addMonths(d: Date, n: number) {
  const x = new Date(d.getTime());
  x.setUTCMonth(x.getUTCMonth() + n);
  return x;
}

/**
 * Renewal & repurchase rates for terms that came due in range (and are in the past).
 * Monthly & six-month auto: renewed if a later payment on the same account's Plus subscription lands within the grace window.
 * Fixed passes: repurchased if the account buys Plus again within the grace window around expiry.
 */
export function renewalRates(ds: Dataset, range: { start: string; end: string }, now: Date, graceDays = 14) {
  const plusPays = ds.payments.filter((p) => isCounted(p) && offerCodeOf(ds, p.offerId) === "plus").sort((a, b) => a.paidAt.getTime() - b.paidAt.getTime());
  const byAcc = new Map<string, typeof plusPays>();
  for (const p of plusPays) { const k = p.accountId ?? p.id; byAcc.set(k, [...(byAcc.get(k) ?? []), p]); }
  const out = {
    monthly: { eligible: 0, renewed: 0, items: [] as string[] },
    sixMonth: { eligible: 0, renewed: 0, items: [] as string[] },
    passes: { eligible: 0, repurchased: 0, items: [] as string[] },
    unknownTerms: { eligible: 0, renewed: 0, items: [] as string[] },
  };
  for (const p of plusPays) {
    const sub = p.subscriptionId ? idx(ds).subById.get(p.subscriptionId) : undefined;
    if (!sub) continue;
    const due = addMonths(p.paidAt, sub.intervalMonths);
    if (!inRange(due, range, ds.timezone)) continue;
    if (due.getTime() + graceDays * 86400000 > now.getTime()) continue; // not yet resolvable
    const later = (byAcc.get(p.accountId ?? p.id) ?? []).find((q) => q.paidAt > p.paidAt && Math.abs(diffDays(due, q.paidAt)) <= graceDays + 31);
    const bucket = sub.renewalMode === "fixed" ? out.passes : sub.renewalMode === "unknown" ? out.unknownTerms : sub.intervalMonths === 1 ? out.monthly : out.sixMonth;
    bucket.eligible++;
    bucket.items.push(p.id);
    if (later) { if (bucket === out.passes) out.passes.repurchased++; else (bucket as { renewed: number }).renewed++; }
  }
  return out;
}

/** Activity counts for Plus in range. */
export function plusActivity(ds: Dataset, range: { start: string; end: string }, now: Date) {
  const states = [...subStates(ds).values()].filter((s) => offerCodeOf(ds, s.sub.offerId) === "plus");
  const tz = ds.timezone;
  const plusPays = ds.payments.filter((p) => isCounted(p) && offerCodeOf(ds, p.offerId) === "plus");
  const firstPayments = plusPays.filter((p) => p.kind === "sub_first" || p.kind === "pass_purchase");
  const accountsBefore = (acc: string | null, before: Date) =>
    !!acc && states.some((s) => s.sub.accountId === acc && s.firstPaidAt && s.firstPaidAt < before && s.accessEnd && s.accessEnd <= before);
  const inR = (d: Date | null) => inRange(d, range, tz);
  const firstInRange = firstPayments.filter((p) => inR(p.paidAt));
  const reactivated = firstInRange.filter((p) => accountsBefore(p.accountId, p.paidAt));
  const failed = ds.subscriptionEvents.filter((e) => e.type === "payment_failed" && inR(e.occurredAt));
  const failedPays = ds.payments.filter((p) => p.status === "failed" && offerCodeOf(ds, p.offerId) === "plus" && inR(p.paidAt));
  return {
    firstPayments: firstInRange,
    newAccounts: firstInRange.filter((p) => !reactivated.includes(p)),
    reactivated,
    renewals: plusPays.filter((p) => p.kind === "sub_renewal" && inR(p.paidAt)),
    passRepurchases: plusPays.filter((p) => p.kind === "pass_repurchase" && inR(p.paidAt)),
    failedPayments: failed.length + failedPays.length,
    failedIds: [...failed.map((e) => e.subscriptionId), ...failedPays.map((p) => p.subscriptionId ?? p.id)],
    cancellationsScheduled: states.filter((s) => s.sub.cancelRequestedAt && inR(s.sub.cancelRequestedAt)).map((s) => s.sub),
    cancellationsEffective: states.filter((s) => s.sub.renewalMode === "auto" && s.accessEnd && s.accessEnd <= now && inR(s.accessEnd) && s.firstPaidAt).map((s) => s.sub),
    expirations: states.filter((s) => s.sub.renewalMode !== "auto" && s.accessEnd && s.accessEnd <= now && inR(s.accessEnd) && s.firstPaidAt).map((s) => s.sub),
    trialsStarted: states.filter((s) => s.sub.trialStart && inR(s.sub.trialStart)).map((s) => s.sub),
  };
}

/** Trial-to-paid on trials whose conversion window has elapsed. */
export function trialToPaid(ds: Dataset, range: { start: string; end: string }, now: Date, windowDays: number) {
  const states = [...subStates(ds).values()].filter((s) => s.sub.trialStart && inRange(s.sub.trialStart, range, ds.timezone));
  const eligible = states.filter((s) => {
    const end = s.sub.trialEnd ?? s.sub.trialStart!;
    return end.getTime() + windowDays * 86400000 <= now.getTime();
  });
  const converted = eligible.filter((s) => s.firstPaidAt && s.firstPaidAt.getTime() <= (s.sub.trialEnd ?? s.sub.trialStart!).getTime() + windowDays * 86400000);
  return { trials: states.length, eligible, converted, pending: states.length - eligible.length };
}

/** Six-month terms approaching renewal (auto) or expiry (fixed/unknown). */
export function upcomingSixMonth(ds: Dataset, now: Date, days: number) {
  const until = now.getTime() + days * 86400000;
  return [...subStates(ds).values()].filter((s) => offerCodeOf(ds, s.sub.offerId) === "plus" && s.sub.intervalMonths >= 6 && hasPaidAccess(s, now)
    && s.sub.currentPeriodEnd && s.sub.currentPeriodEnd.getTime() <= until && s.sub.currentPeriodEnd > now);
}

export const localDay = (d: Date, tz: string) => localDate(d, tz);
export const nextDay = addDays;
