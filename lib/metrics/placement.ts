// All-In Placement: agreements, installments, calls, and the qualified-attended-call cohort.
import type { Agreement, Appointment, Dataset, Installment, Lead } from "../types";
import { inRange, localDate } from "../time";
import { idx, offerCodeOf } from "./index-cache";
import { isCounted, netOfTax } from "./money";

export type InstStatus = "conditional" | "due" | "paid" | "waived" | "canceled";
export interface InstState { inst: Installment; agreement: Agreement; status: InstStatus; dueOn: string | null; paidCents: number; outstandingCents: number }

export function installmentStates(ds: Dataset, today: string): InstState[] {
  const agById = new Map(ds.agreements.map((a) => [a.id, a]));
  const paidBy = new Map<string, number>();
  for (const p of ds.payments) if (isCounted(p) && p.installmentId) paidBy.set(p.installmentId, (paidBy.get(p.installmentId) ?? 0) + netOfTax(p));
  return ds.installments.map((inst) => {
    const ag = agById.get(inst.agreementId)!;
    const paid = paidBy.get(inst.id) ?? 0;
    let status: InstStatus; let dueOn: string | null = inst.dueOn;
    if (inst.status === "waived" || inst.status === "canceled") status = inst.status;
    else if (paid >= inst.amountCents) status = "paid";
    else if (inst.trigger === "upfront") { status = "due"; dueOn = dueOn ?? localDate(ag.signedAt, ds.timezone); }
    else if (inst.trigger === "at_commitment") {
      if (ag.commitmentAt) { status = "due"; dueOn = dueOn ?? localDate(ag.commitmentAt, ds.timezone); } else status = "conditional";
    } else status = dueOn && dueOn <= today ? "due" : "conditional";
    return { inst, agreement: ag, status, dueOn, paidCents: paid, outstandingCents: status === "paid" || status === "waived" || status === "canceled" ? 0 : inst.amountCents - paid };
  });
}

export function agreementSummary(ds: Dataset, range: { start: string; end: string }, today: string) {
  const tz = ds.timezone;
  const signed = ds.agreements.filter((a) => inRange(a.signedAt, range, tz));
  const insts = installmentStates(ds, today);
  const deposits = ds.payments.filter((p) => isCounted(p) && p.kind === "placement_deposit" && inRange(p.paidAt, range, tz));
  const commitments = ds.agreements.filter((a) => inRange(a.commitmentAt, range, tz));
  const due = insts.filter((s) => s.status === "due" && s.outstandingCents > 0);
  const conditional = insts.filter((s) => s.status === "conditional");
  const awaitingCommitment = ds.agreements.filter((a) => !a.commitmentAt && a.status === "active" &&
    ds.payments.some((p) => isCounted(p) && p.dealId === a.dealId && p.kind === "placement_deposit"));
  const commitmentsWithBalance = ds.agreements.filter((a) => a.commitmentAt && due.some((d) => d.agreement.id === a.id));
  return {
    signed, signedValueCents: signed.reduce((s, a) => s + a.totalCents, 0),
    deposits, depositsCents: deposits.reduce((s, p) => s + netOfTax(p), 0),
    commitments, due, dueCents: due.reduce((s, d) => s + d.outstandingCents, 0),
    overdue: due.filter((d) => d.dueOn && d.dueOn < today),
    conditional, conditionalCents: conditional.reduce((s, d) => s + d.outstandingCents, 0),
    awaitingCommitment, commitmentsWithBalance,
    completed: ds.agreements.filter((a) => inRange(a.placementCompletedAt, range, tz)),
  };
}

/** Per-agreement money: signed, collected, refunded, due now, conditional future. */
export function agreementLedger(ds: Dataset, today: string) {
  const insts = installmentStates(ds, today);
  return ds.agreements.map((a) => {
    const pays = ds.payments.filter((p) => isCounted(p) && p.dealId === a.dealId && offerCodeOf(ds, p.offerId) === "placement");
    const payIds = new Set(pays.map((p) => p.id));
    const refunded = ds.refunds.filter((r) => r.status === "succeeded" && r.paymentId && payIds.has(r.paymentId)).reduce((s, r) => s + r.amountCents, 0);
    const mine = insts.filter((s) => s.agreement.id === a.id);
    return {
      agreement: a, signedCents: a.totalCents, collectedCents: pays.reduce((s, p) => s + netOfTax(p), 0), refundedCents: refunded,
      dueNowCents: mine.filter((s) => s.status === "due").reduce((s, x) => s + x.outstandingCents, 0),
      conditionalCents: mine.filter((s) => s.status === "conditional").reduce((s, x) => s + x.outstandingCents, 0),
      requests: ds.refundRequests.filter((r) => r.agreementId === a.id),
    };
  });
}

// ---------------------------------------------------------------- calls

const isPastAppt = (a: Appointment, now: Date) => a.scheduledStart <= now;
/** Appointments that count: not canceled and not replaced by a reschedule. */
export const liveAppointment = (a: Appointment) => a.status === "scheduled";

export function showRate(ds: Dataset, range: { start: string; end: string }, now: Date) {
  const appts = ds.appointments.filter((a) => liveAppointment(a) && isPastAppt(a, now) && inRange(a.scheduledStart, range, ds.timezone));
  const attended = appts.filter((a) => a.outcome === "attended");
  const noShow = appts.filter((a) => a.outcome === "no_show");
  const unknown = appts.filter((a) => a.outcome === "unknown");
  return { attended, noShow, unknown, upcoming: ds.appointments.filter((a) => liveAppointment(a) && !isPastAppt(a, now) && inRange(a.scheduledStart, range, ds.timezone)) };
}

/** Is this appointment a qualified, attended sales call? Unknown attendance never counts. */
export function isQualifiedAttended(ds: Dataset, a: Appointment): boolean {
  if (!liveAppointment(a) || a.outcome !== "attended") return false;
  if (a.qualified != null) return a.qualified;
  const lead = a.leadId ? idx(ds).leadById.get(a.leadId) : a.dealId ? (() => { const d = idx(ds).dealById.get(a.dealId!); return d?.leadId ? idx(ds).leadById.get(d.leadId) : undefined; })() : undefined;
  return lead?.qualification === "qualified";
}

export function leadOfAppointment(ds: Dataset, a: Appointment): Lead | undefined {
  if (a.leadId) return idx(ds).leadById.get(a.leadId);
  const d = a.dealId ? idx(ds).dealById.get(a.dealId) : undefined;
  return d?.leadId ? idx(ds).leadById.get(d.leadId) : undefined;
}

/** For a set of leads (an acquisition cohort): unique opportunities with a qualified attended call, plus coverage. */
export function qacForLeads(ds: Dataset, leads: Lead[], now: Date) {
  const leadIds = new Set(leads.map((l) => l.id));
  const dealIdsByLead = new Map<string, string[]>();
  for (const d of ds.deals) if (d.leadId && leadIds.has(d.leadId)) dealIdsByLead.set(d.leadId, [...(dealIdsByLead.get(d.leadId) ?? []), d.id]);
  const dealToLead = new Map<string, string>();
  for (const [l, ds2] of dealIdsByLead) for (const d of ds2) dealToLead.set(d, l);
  const opps = new Set<string>();
  const attendedOpps = new Set<string>();
  let pastAppts = 0, knownOutcome = 0;
  for (const a of ds.appointments) {
    const lid = a.leadId ?? (a.dealId ? dealToLead.get(a.dealId) : undefined);
    if (!lid || !leadIds.has(lid) || !liveAppointment(a)) continue;
    if (a.scheduledStart <= now) { pastAppts++; if (a.outcome !== "unknown") knownOutcome++; }
    const opp = a.dealId ?? `lead:${lid}`;
    if (a.outcome === "attended") attendedOpps.add(opp);
    if (isQualifiedAttended(ds, a)) opps.add(opp);
  }
  const qualKnown = leads.filter((l) => l.qualification !== "unknown").length;
  return {
    qualifiedAttended: opps.size, attended: attendedOpps.size,
    attendanceCoverage: { num: knownOutcome, den: pastAppts }, qualificationCoverage: { num: qualKnown, den: leads.length },
  };
}

export function closeRate(ds: Dataset, range: { start: string; end: string }) {
  const offer = idx(ds).offerByCode.get("placement");
  const deals = ds.deals.filter((d) => d.offerId === offer?.id && inRange(d.createdAt, range, ds.timezone));
  return { won: deals.filter((d) => d.status === "won"), lost: deals.filter((d) => d.status === "lost"), open: deals.filter((d) => d.status === "open") };
}
