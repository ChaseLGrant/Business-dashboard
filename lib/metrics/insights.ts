// Needs-attention list, decision flags, cash cohorts, payback and Plus→Placement upgrades.
import type { AttributionModel, Dataset } from "../types";
import { addDays, diffDays, inRange, localDate, median, monthEnd, startOfLocalDay } from "../time";
import { idx, offerCodeOf } from "./index-cache";
import { effectiveEvents } from "./funnel";
import { agreementSummary } from "./placement";
import { subStates, upcomingSixMonth } from "./subscriptions";
import { acquisitions } from "./customers";
import { cashLedger, isCounted } from "./money";
import { channelTable, leadsInRange, cohortOutcomes } from "./acquisition";
import { attribute, leadChannel } from "./attribution";

export interface AttentionItem { key: string; reason: string; count: number; cents: number | null; href: string; severity: number }

export function needsAttention(ds: Dataset, now: Date): AttentionItem[] {
  const today = localDate(now, ds.timezone);
  const I = idx(ds);
  const ev = effectiveEvents(ds);
  const placement = I.offerByCode.get("placement");
  const settingsFor = (code: string) => ds.decisionSettings.find((s) => s.offerId === I.offerByCode.get(code as never)?.id);
  const pset = settingsFor("placement");
  const plusSet = settingsFor("plus");
  const items: AttentionItem[] = [];
  const openPlacement = ds.deals.filter((d) => d.offerId === placement?.id && d.status === "open");
  const evalSla = pset?.evaluationSlaDays ?? 3;
  const follow = pset?.followUpDays ?? 2;

  const waitingEval = openPlacement.filter((d) => { const q = ev.get(d.id)?.get("qualified"); return q && !ev.get(d.id)?.get("evaluation_sent") && !ev.get(d.id)?.get("call_booked") && diffDays(q.at, now) > evalSla; });
  if (waitingEval.length) items.push({ key: "waiting_eval", reason: `Qualified families waiting > ${evalSla} days on an evaluation`, count: waitingEval.length, cents: null, href: "/records?type=deals&filter=waiting_eval", severity: 3 });

  const evalNoCall = openPlacement.filter((d) => { const e = ev.get(d.id)?.get("evaluation_sent"); return e && !ev.get(d.id)?.get("call_booked") && diffDays(e.at, now) > follow; });
  if (evalNoCall.length) items.push({ key: "eval_no_call", reason: `Evaluations sent > ${follow} days ago with no booked call`, count: evalNoCall.length, cents: null, href: "/records?type=deals&filter=eval_no_call", severity: 3 });

  const overdue = ds.deals.filter((d) => d.status === "open" && d.nextActionDue && d.nextActionDue < today);
  if (overdue.length) items.push({ key: "overdue_followups", reason: "Overdue follow-ups (next action past due)", count: overdue.length, cents: null, href: "/records?type=deals&filter=overdue", severity: 2 });

  const unknownCalls = ds.appointments.filter((a) => a.status === "scheduled" && a.scheduledStart < now && a.outcome === "unknown");
  if (unknownCalls.length) items.push({ key: "unknown_attendance", reason: "Past sales calls with no recorded attendance", count: unknownCalls.length, cents: null, href: "/records?type=appointments&filter=unknown", severity: 2 });

  const ag = agreementSummary(ds, { start: "2000-01-01", end: today }, today);
  if (ag.due.length) items.push({ key: "installments_due", reason: "Placement installments due and unpaid", count: ag.due.length, cents: ag.dueCents, href: "/records?type=installments&filter=due", severity: 4 });

  const states = [...subStates(ds).values()].filter((s) => offerCodeOf(ds, s.sub.offerId) === "plus");
  const failed = states.filter((s) => s.sub.status === "past_due" || s.sub.status === "unpaid");
  if (failed.length) items.push({ key: "failed_renewals", reason: "Failed membership renewals (past due)", count: failed.length, cents: failed.reduce((a, s) => a + s.sub.priceCents, 0), href: "/records?type=subscriptions&filter=past_due", severity: 3 });

  const upcoming = upcomingSixMonth(ds, now, plusSet?.renewalWarningDays ?? 14);
  if (upcoming.length) items.push({ key: "six_month_upcoming", reason: `Six-month memberships renewing or expiring within ${plusSet?.renewalWarningDays ?? 14} days`, count: upcoming.length, cents: upcoming.reduce((a, s) => a + s.sub.priceCents, 0), href: "/records?type=subscriptions&filter=six_month_upcoming", severity: 2 });

  const unknownTerms = states.filter((s) => s.sub.renewalMode === "unknown" && s.firstPaidAt);
  if (unknownTerms.length) items.push({ key: "unknown_terms", reason: "Plus payments with unverified renewal terms (excluded from confirmed MRR)", count: unknownTerms.length, cents: unknownTerms.reduce((a, s) => a + s.sub.priceCents, 0), href: "/records?type=subscriptions&filter=unknown_terms", severity: 2 });

  const pendingRefunds = ds.refundRequests.filter((r) => r.outcome === "pending");
  if (pendingRefunds.length) items.push({ key: "refund_requests", reason: "Refund requests awaiting a decision", count: pendingRefunds.length, cents: pendingRefunds.reduce((a, r) => a + (r.amountRequestedCents ?? 0), 0), href: "/records?type=refund_requests&filter=pending", severity: 3 });

  const reviews = ds.matchReviews.filter((r) => r.status === "open");
  if (reviews.length) items.push({ key: "match_reviews", reason: "Ambiguous matches waiting in the review queue", count: reviews.length, cents: null, href: "/data/review", severity: 1 });

  const unmatchedPays = ds.payments.filter((p) => isCounted(p) && !p.accountId);
  if (unmatchedPays.length) items.push({ key: "unmatched_payments", reason: "Payments not matched to a customer", count: unmatchedPays.length, cents: unmatchedPays.reduce((a, p) => a + p.amountCents, 0), href: "/records?type=payments&filter=unmatched", severity: 2 });
  return items;
}

// ---------------------------------------------------------------- decisions

export type Verdict = "scale" | "fix" | "watch" | "insufficient" | "no_target" | "no_cost";
export interface DecisionRow {
  unit: string; label: string; offer: string; metricName: string; spendCents: number; outcomes: number; costPer: number | null;
  targetCents: number | null; sample: number; mature: boolean; netCashCents: number; payers: number; verdict: Verdict; why: string; href: string;
}

export function decisions(ds: Dataset, range: { start: string; end: string }, now: Date, model: AttributionModel, lookback: number): DecisionRow[] {
  const out: DecisionRow[] = [];
  for (const offer of ds.offers) {
    const set = ds.decisionSettings.find((s) => s.offerId === offer.id);
    const mature = !!set && diffDays(startOfLocalDay(addDays(range.end, 1), ds.timezone), now) >= set.maturityDays;
    const leads = leadsInRange(ds, range, offer.code);
    const byChannel = new Map<string, typeof leads>();
    for (const l of leads) { const c = leadChannel(ds, l); byChannel.set(c, [...(byChannel.get(c) ?? []), l]); }
    const table = new Map(channelTable(ds, range, model, lookback, offer.code).map((r) => [r.channel, r]));
    const units = new Set([...byChannel.keys(), ...table.keys()]);
    for (const ch of units) {
      const o = cohortOutcomes(ds, byChannel.get(ch) ?? [], now, offer.code);
      const spend = table.get(ch)?.spendCents ?? 0;
      const isPaid = ch.startsWith("meta_");
      const metricName = offer.code === "placement" ? (mature ? "Cost per new customer (cohort matured)" : "Cost per qualified attended call") : "Cost per first payer";
      const outcomes = offer.code === "placement" ? (mature ? o.newPayers : o.qualifiedAttended) : o.newPayers;
      const costPer = isPaid && outcomes > 0 ? spend / outcomes : null;
      const target = set?.acceptableCostCents ?? null;
      let verdict: Verdict; let why: string;
      if (!isPaid) { verdict = "no_cost"; why = "No cost data for this channel — volume and cash shown, no cost ranking"; }
      else if (target == null) { verdict = "no_target"; why = "Enter an acceptable cost in Decisions settings to rank this"; }
      else if (outcomes < (set?.minSample ?? 5)) { verdict = "insufficient"; why = `${outcomes} outcomes < minimum sample ${set?.minSample}`; }
      else if (costPer! <= target) { verdict = "scale"; why = `$${(costPer! / 100).toFixed(2)} ≤ target $${(target / 100).toFixed(2)}`; }
      else if (costPer! > target * 1.5) { verdict = "fix"; why = `$${(costPer! / 100).toFixed(2)} is > 1.5× target $${(target / 100).toFixed(2)}`; }
      else { verdict = "watch"; why = `$${(costPer! / 100).toFixed(2)} is above target $${(target / 100).toFixed(2)} but within 1.5×`; }
      if (!mature && offer.code === "placement" && verdict !== "no_cost") why += " · cohort not yet mature for cash outcomes";
      out.push({ unit: ch, label: ch, offer: offer.code, metricName, spendCents: spend, outcomes, costPer, targetCents: target, sample: outcomes, mature,
        netCashCents: o.netCashCents, payers: o.newPayers, verdict, why, href: `/acquisition?offer=${offer.code}&channel=${ch}` });
    }
  }
  return out;
}

// ---------------------------------------------------------------- cohorts

/** Observed net cash per acquired customer at 30/60/90 days, by first-payment month. Only mature cohorts get a value. */
export function cashCohorts(ds: Dataset, now: Date, offerCode?: string | null) {
  const acq = offerCode ? acquisitions(ds).byOffer.filter((a) => a.offerCode === offerCode) : [...acquisitions(ds).byBusiness.values()];
  const byMonth = new Map<string, typeof acq>();
  for (const a of acq) { const m = localDate(a.at, ds.timezone).slice(0, 7); byMonth.set(m, [...(byMonth.get(m) ?? []), a]); }
  const ledger = cashLedger(ds);
  const rows = [...byMonth.entries()].sort().map(([month, list]) => {
    const lastStart = startOfLocalDay(monthEnd(month + "-01"), ds.timezone);
    const at = (days: number) => {
      if (lastStart.getTime() + days * 86400000 > now.getTime()) return null;  // not old enough
      let total = 0;
      for (const a of list) {
        const until = a.at.getTime() + days * 86400000;
        for (const e of ledger) if (e.accountId === a.accountId && (!offerCode || e.offerCode === offerCode) && e.at >= a.at && e.at.getTime() <= until) total += e.amountCents;
      }
      return total / list.length;
    };
    return { month, customers: list.length, d30: at(30), d60: at(60), d90: at(90) };
  });
  return rows;
}

/** Payback: first month where cumulative realized contribution (net cash − processing fees) from paid-acquired customers covers their month's ad spend. */
export function payback(ds: Dataset, now: Date, model: AttributionModel, lookback: number, offerCode?: string | null) {
  const acq = offerCode ? acquisitions(ds).byOffer.filter((a) => a.offerCode === offerCode) : [...acquisitions(ds).byBusiness.values()];
  const ledger = cashLedger(ds);
  const months = new Map<string, string[]>();
  for (const a of acq) {
    const c = attribute(ds, a.accountId, a.at, model, lookback);
    if (!c.channelCode.startsWith("meta_") || !a.accountId) continue;
    const m = localDate(a.at, ds.timezone).slice(0, 7);
    months.set(m, [...(months.get(m) ?? []), a.accountId]);
  }
  const spendByMonth = new Map<string, number>();
  for (const r of ds.adDaily) spendByMonth.set(r.date.slice(0, 7), (spendByMonth.get(r.date.slice(0, 7)) ?? 0) + r.spendCents);
  const nowMonth = localDate(now, ds.timezone).slice(0, 7);
  return [...months.entries()].sort().map(([month, accs]) => {
    const set = new Set(accs);
    const spend = spendByMonth.get(month) ?? 0;
    let cum = 0; let paybackMonth: number | null = null;
    const series: number[] = [];
    for (let k = 0; k <= 24; k++) {
      const [y, mo] = month.split("-").map(Number);
      const d = new Date(Date.UTC(y, mo - 1 + k, 1)).toISOString().slice(0, 7);
      if (d > nowMonth) break;
      for (const e of ledger) if (e.accountId && set.has(e.accountId) && (!offerCode || e.offerCode === offerCode) && localDate(e.at, ds.timezone).slice(0, 7) === d) cum += e.amountCents - e.feeCents;
      series.push(cum);
      if (paybackMonth == null && spend > 0 && cum >= spend) paybackMonth = k;
    }
    return { month, customers: accs.length, spendCents: spend, cumulative: series, paybackMonth };
  });
}

/** Plus members (identifiable) who later applied / signed / paid a placement deposit. */
export function plusToPlacement(ds: Dataset) {
  const I = idx(ds);
  const plus = I.offerByCode.get("plus"); const placement = I.offerByCode.get("placement");
  const memberStart = new Map<string, Date>();
  const setStart = (acc: string | null, at: Date) => { if (!acc) return; const c = memberStart.get(acc); if (!c || at < c) memberStart.set(acc, at); };
  for (const p of ds.payments) if (isCounted(p) && p.offerId === plus?.id) setStart(p.accountId, p.paidAt);
  for (const s of ds.freeSignups) if (s.matchStatus === "matched") setStart(s.accountId, s.signedUpAt);
  const rows: { accountId: string; memberAt: Date; appliedAt: Date | null; signedAt: Date | null; depositAt: Date | null; depositCents: number }[] = [];
  for (const [acc, at] of memberStart) {
    const lead = ds.leads.filter((l) => l.accountId === acc && l.offerId === placement?.id && l.createdAt >= at).sort((a, b) => +a.createdAt - +b.createdAt)[0];
    const deal = ds.deals.find((d) => d.accountId === acc && d.offerId === placement?.id && d.createdAt >= at);
    const agr = deal ? I.agreementByDeal.get(deal.id) : undefined;
    const dep = ds.payments.filter((p) => isCounted(p) && p.accountId === acc && p.kind === "placement_deposit" && p.paidAt >= at).sort((a, b) => +a.paidAt - +b.paidAt)[0];
    rows.push({ accountId: acc, memberAt: at, appliedAt: lead?.createdAt ?? deal?.createdAt ?? null, signedAt: agr?.signedAt ?? null, depositAt: dep?.paidAt ?? null, depositCents: dep ? dep.amountCents - dep.taxCents : 0 });
  }
  const depositers = rows.filter((r) => r.depositAt);
  return {
    members: rows.length, applied: rows.filter((r) => r.appliedAt).length, signed: rows.filter((r) => r.signedAt).length, deposits: depositers.length,
    depositCents: depositers.reduce((a, r) => a + r.depositCents, 0),
    medianDaysToUpgrade: median(depositers.map((r) => (r.depositAt!.getTime() - r.memberAt.getTime()) / 86400000)), rows,
  };
}

export { inRange };
