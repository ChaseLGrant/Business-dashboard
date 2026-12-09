// Stage-by-stage funnel. A deal "reached" a stage if it has an event at that stage OR any later stage
// (leads may skip stages). Stage events come from the editable pipeline plus facts observed in sources
// (qualification, bookings, attended calls, payments, commitments), whichever is earliest.
import type { Dataset, Deal } from "../types";
import { diffDays, inRange, median } from "../time";
import { idx, offerCodeOf } from "./index-cache";
import { isCounted } from "./money";

export const DEFAULT_STAGES: Record<string, { code: string; name: string; stall: number }[]> = {
  placement: [
    { code: "applied", name: "Applied for free evaluation", stall: 2 },
    { code: "qualified", name: "Qualified", stall: 3 },
    { code: "evaluation_sent", name: "Evaluation sent", stall: 3 },
    { code: "call_booked", name: "Review call booked", stall: 7 },
    { code: "call_attended", name: "Review call attended", stall: 3 },
    { code: "offer_made", name: "Placement offered", stall: 5 },
    { code: "deposit_paid", name: "Signed + deposit paid", stall: 120 },
    { code: "committed", name: "Committed", stall: 30 },
    { code: "placement_completed", name: "Placement completed", stall: 9999 },
  ],
  plus: [
    { code: "free_member", name: "Free Recruiting Insider member", stall: 30 },
    { code: "trial_started", name: "Trial started", stall: 14 },
    { code: "first_payment", name: "First payment", stall: 45 },
    { code: "renewed", name: "Renewed / repurchased", stall: 9999 },
  ],
};

export interface EffEvent { dealId: string; stageCode: string; at: Date; source: string; changedBy: string | null }

const cache = new WeakMap<Dataset, Map<string, Map<string, EffEvent>>>();

/** dealId → stageCode → earliest event. */
export function effectiveEvents(ds: Dataset): Map<string, Map<string, EffEvent>> {
  const hit = cache.get(ds);
  if (hit) return hit;
  const m = new Map<string, Map<string, EffEvent>>();
  const put = (e: EffEvent) => {
    const dm = m.get(e.dealId) ?? new Map<string, EffEvent>();
    const cur = dm.get(e.stageCode);
    if (!cur || e.at < cur.at) dm.set(e.stageCode, e);
    m.set(e.dealId, dm);
  };
  const I = idx(ds);
  for (const e of ds.stageEvents) put({ dealId: e.dealId, stageCode: e.stageCode, at: e.occurredAt, source: e.source, changedBy: e.changedBy });
  for (const d of ds.deals) {
    const oc = offerCodeOf(ds, d.offerId);
    const lead = d.leadId ? I.leadById.get(d.leadId) : undefined;
    if (oc === "placement") {
      put({ dealId: d.id, stageCode: "applied", at: lead?.createdAt ?? d.createdAt, source: "derived:lead", changedBy: null });
      if (lead?.qualification === "qualified") put({ dealId: d.id, stageCode: "qualified", at: lead.qualifiedAt ?? lead.createdAt, source: "derived:lead", changedBy: null });
    }
  }
  for (const a of ds.appointments) {
    if (!a.dealId) continue;
    if (a.bookedAt || a.status !== "canceled") put({ dealId: a.dealId, stageCode: "call_booked", at: a.bookedAt ?? a.scheduledStart, source: "derived:calendly", changedBy: null });
    if (a.outcome === "attended") put({ dealId: a.dealId, stageCode: "call_attended", at: a.scheduledStart, source: "derived:outcome", changedBy: a.outcomeRecordedBy });
  }
  for (const p of ds.payments) {
    if (!isCounted(p) || !p.dealId) continue;
    if (p.kind === "placement_deposit") put({ dealId: p.dealId, stageCode: "deposit_paid", at: p.paidAt, source: "derived:payment", changedBy: null });
  }
  for (const ag of ds.agreements) {
    if (ag.commitmentAt) put({ dealId: ag.dealId, stageCode: "committed", at: ag.commitmentAt, source: "derived:agreement", changedBy: null });
    if (ag.placementCompletedAt) put({ dealId: ag.dealId, stageCode: "placement_completed", at: ag.placementCompletedAt, source: "derived:agreement", changedBy: null });
  }
  cache.set(ds, m);
  return m;
}

export interface FunnelRow {
  code: string; name: string; ordinal: number; reached: number; enteredInPeriod: number; convFromPrev: { num: number; den: number } | null;
  medianDaysFromPrev: number | null; stalled: Deal[]; currentlyAt: number;
}

export function funnel(ds: Dataset, offerCode: string, range: { start: string; end: string }, basis: "cohort" | "activity", now: Date): FunnelRow[] {
  const offer = idx(ds).offerByCode.get(offerCode as never);
  if (!offer) return [];
  const stages = ds.stages.filter((s) => s.offerId === offer.id).sort((a, b) => a.ordinal - b.ordinal);
  const ev = effectiveEvents(ds);
  const deals = ds.deals.filter((d) => d.offerId === offer.id);
  const cohort = basis === "cohort" ? deals.filter((d) => inRange(ev.get(d.id)?.get(stages[0]?.code)?.at ?? d.createdAt, range, ds.timezone)) : deals;
  const ordOf = new Map(stages.map((s, i) => [s.code, i]));
  const maxOrd = (d: Deal) => {
    let mx = -1;
    for (const code of ev.get(d.id)?.keys() ?? []) mx = Math.max(mx, ordOf.get(code) ?? -1);
    mx = Math.max(mx, ordOf.get(d.stageCode) ?? -1);
    return mx;
  };
  const rows: FunnelRow[] = [];
  stages.forEach((s, i) => {
    // cohort basis: deals whose first stage fell in the range, followed to wherever they got (skips count as passed).
    // activity basis: deals that entered this stage during the range; no stage-to-stage rate (mixed cohorts).
    const entered = deals.filter((d) => inRange(ev.get(d.id)?.get(s.code)?.at, range, ds.timezone));
    const reached = basis === "cohort" ? cohort.filter((d) => maxOrd(d) >= i) : entered;
    const prevReached = basis === "cohort" && i > 0 ? cohort.filter((d) => maxOrd(d) >= i - 1) : null;
    const gaps: number[] = [];
    if (i > 0) for (const d of reached) {
      const a = ev.get(d.id)?.get(stages[i - 1].code)?.at; const b = ev.get(d.id)?.get(s.code)?.at;
      if (a && b && b >= a) gaps.push(diffDays(a, b));
    }
    const currentlyAt = deals.filter((d) => d.status === "open" && maxOrd(d) === i);
    const stalled = currentlyAt.filter((d) => {
      const last = ev.get(d.id)?.get(s.code)?.at ?? d.updatedAt;
      return diffDays(last, now) > s.stallAfterDays;
    });
    rows.push({
      code: s.code, name: s.name, ordinal: s.ordinal, reached: reached.length,
      enteredInPeriod: entered.length,
      convFromPrev: prevReached ? { num: reached.length, den: prevReached.length } : null,
      medianDaysFromPrev: median(gaps), stalled, currentlyAt: currentlyAt.length,
    });
  });
  return rows;
}

export function dealReached(ds: Dataset, dealId: string, code: string): Date | null {
  return effectiveEvents(ds).get(dealId)?.get(code)?.at ?? null;
}
