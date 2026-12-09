// Record lists behind every card. Shared by /records and CSV export so both show the same rows.
import type { Dataset } from "./types";
import type { Filters } from "./context";
import { cashLedger, isCounted } from "./metrics/money";
import { idx, offerCodeOf } from "./metrics/index-cache";
import { leadChannel, creditedAcquisitions } from "./metrics/attribution";
import { effectiveEvents, funnel } from "./metrics/funnel";
import { installmentStates } from "./metrics/placement";
import { hasPaidAccess, recurringChurn, subStates, upcomingSixMonth, trialToPaid } from "./metrics/subscriptions";
import { plusToPlacement } from "./metrics/insights";
import { diffDays, inRange, localDate } from "./time";
import { usd } from "./format";

export type Cell = string | number | null | { text: string; href: string };
export interface RecordTable { title: string; basis: string; columns: string[]; rows: Cell[][]; totalCents?: number }

const d = (x: Date | null | undefined, tz: string) => (x ? localDate(x, tz) : "");

export function recordTable(ds: Dataset, f: Filters, type: string, filter: string | null, stage: string | null): RecordTable {
  const I = idx(ds); const tz = ds.timezone; const r = f.range;
  const inR = (x: Date | null | undefined) => inRange(x, r, tz);
  const acc = (id: string | null) => ds.accounts.find((a) => a.id === id)?.name ?? "Unmatched";
  const dealLink = (dealId: string | null, text: string): Cell => (dealId ? { text, href: `/deal/${dealId}` } : text);
  const dealOfAcc = (accId: string | null, offerId?: string | null) => ds.deals.find((x) => x.accountId === accId && (!offerId || x.offerId === offerId))?.id ?? null;
  const offerOk = (oid: string | null) => !f.offer || offerCodeOf(ds, oid) === f.offer;
  switch (type) {
    case "cash": {
      const rows = cashLedger(ds).filter((e) => inR(e.at) && (!f.offer || e.offerCode === f.offer));
      return { title: "Net cash ledger", basis: `Payments, processed refunds, disputed withdrawals and reversals dated ${r.start} → ${r.end} (local). Tax excluded.`, totalCents: rows.reduce((a, e) => a + e.amountCents, 0),
        columns: ["Date", "Family", "Offer", "Entry", "Amount", "Fee", "Payment ID"],
        rows: rows.map((e) => { const p = I.paymentById.get(e.paymentId)!; return [d(e.at, tz), dealLink(p.dealId ?? dealOfAcc(e.accountId), acc(e.accountId)), e.offerCode, e.kind === "payment" ? p.kind : e.kind, usd(e.amountCents, { precise: true }), e.feeCents ? usd(e.feeCents, { precise: true }) : "", p.nativeId]; }) };
    }
    case "payments": {
      let rows = ds.payments.filter((p) => inR(p.paidAt) && offerOk(p.offerId));
      if (filter === "unmatched") rows = ds.payments.filter((p) => isCounted(p) && !p.accountId);
      else if (filter === "failed") rows = rows.filter((p) => p.status !== "succeeded");
      else if (filter === "offline") rows = rows.filter((p) => p.source === "offline");
      else if (filter === "first") rows = rows.filter((p) => ["sub_first", "pass_purchase"].includes(p.kind) && isCounted(p));
      else if (filter) rows = rows.filter((p) => p.kind === filter);
      return { title: "Payments", basis: "Payment date in range (local)", totalCents: rows.filter(isCounted).reduce((a, p) => a + p.amountCents - p.taxCents, 0),
        columns: ["Paid", "Family", "Offer", "Kind", "Source", "Amount", "Tax", "Fee", "Status", "Native ID"],
        rows: rows.map((p) => [d(p.paidAt, tz), dealLink(p.dealId ?? dealOfAcc(p.accountId), acc(p.accountId)), offerCodeOf(ds, p.offerId), p.kind, p.source, usd(p.amountCents, { precise: true }), p.taxCents ? usd(p.taxCents) : "", p.feeCents != null ? usd(p.feeCents, { precise: true }) : "unknown",
          p.supersededByPaymentId ? "superseded (counted via Stripe)" : p.status, p.nativeId]) };
    }
    case "refunds": {
      const rows = ds.refunds.filter((x) => inR(x.processedAt));
      return { title: "Refunds", basis: "Processed date in range; only succeeded refunds reduce cash", totalCents: -rows.filter((x) => x.status === "succeeded").reduce((a, x) => a + x.amountCents, 0),
        columns: ["Processed", "Family", "Amount", "Status", "Reason", "Refund ID"],
        rows: rows.map((x) => { const p = x.paymentId ? I.paymentById.get(x.paymentId) : undefined; return [d(x.processedAt, tz), dealLink(p?.dealId ?? null, acc(p?.accountId ?? null)), usd(x.amountCents, { precise: true }), x.status, x.reason, x.nativeId]; }) };
    }
    case "disputes":
      return { title: "Disputes", basis: "All disputes", columns: ["Opened", "Amount", "Status", "Withdrawn", "Reinstated"],
        rows: ds.disputes.map((x) => [d(x.openedAt, tz), usd(x.amountCents), x.status, d(x.fundsWithdrawnAt, tz), d(x.fundsReinstatedAt, tz)]) };
    case "leads": {
      let rows = ds.leads.filter((l) => offerOk(l.offerId));
      rows = filter === "qualified" ? rows.filter((l) => l.qualification === "qualified" && inR(l.qualifiedAt ?? l.createdAt)) : rows.filter((l) => inR(l.createdAt));
      if (f.channel) rows = rows.filter((l) => leadChannel(ds, l) === f.channel);
      if (f.audience) rows = rows.filter((l) => l.lifecycleTemperature === f.audience);
      return { title: filter === "qualified" ? "Qualified leads" : "Leads", basis: filter === "qualified" ? "Qualified in range (activity)" : "Created in range",
        columns: ["Created", "Family", "Offer", "Source system", "Channel", "Temperature", "Qualification", "Ad ID", "Form ID", "Native lead ID", "Self-reported"],
        rows: rows.map((l) => { const dl = ds.deals.find((x) => x.leadId === l.id); return [d(l.createdAt, tz), dealLink(dl?.id ?? null, acc(l.accountId)), offerCodeOf(ds, l.offerId), l.sourceSystem, leadChannel(ds, l), l.lifecycleTemperature, l.qualification, l.adNativeId ?? (l.adId ? I.adById.get(l.adId)?.nativeId ?? "" : ""), l.formId, l.nativeLeadId, l.selfReportedSource]; }) };
    }
    case "appointments": {
      let rows = ds.appointments.filter((a) => inR(a.scheduledStart));
      if (filter === "attended") rows = rows.filter((a) => a.status === "scheduled" && a.outcome === "attended" && a.scheduledStart <= f.now);
      if (filter === "unknown") rows = ds.appointments.filter((a) => a.status === "scheduled" && a.scheduledStart < f.now && a.outcome === "unknown");
      return { title: "Sales calls", basis: filter === "unknown" ? "All past calls without an outcome" : "Scheduled start in range",
        columns: ["Start", "Family", "Status", "Outcome", "Qualified", "Recorded by", "Invitee ID"],
        rows: rows.sort((a, b) => +b.scheduledStart - +a.scheduledStart).map((a) => { const dl = a.dealId ? I.dealById.get(a.dealId) : undefined; return [d(a.scheduledStart, tz), dealLink(a.dealId, acc(dl?.accountId ?? null)), a.status, a.outcome, a.qualified == null ? "" : a.qualified ? "yes" : "no", a.outcomeRecordedBy, a.nativeId]; }) };
    }
    case "deals": {
      const ev = effectiveEvents(ds);
      let rows = ds.deals.filter((x) => offerOk(x.offerId));
      if (stage) {
        const offer = f.offer ?? "placement";
        const fr = funnel(ds, offer, r, f.basis, f.now).find((x) => x.code === stage);
        rows = filter === "stalled" ? fr?.stalled ?? [] : rows.filter((x) => x.status === "open" && x.stageCode === stage);
      } else if (filter === "waiting_eval") rows = rows.filter((x) => x.status === "open" && ev.get(x.id)?.get("qualified") && !ev.get(x.id)?.get("evaluation_sent") && !ev.get(x.id)?.get("call_booked"));
      else if (filter === "eval_no_call") rows = rows.filter((x) => x.status === "open" && ev.get(x.id)?.get("evaluation_sent") && !ev.get(x.id)?.get("call_booked"));
      else if (filter === "overdue") rows = rows.filter((x) => x.status === "open" && x.nextActionDue && x.nextActionDue < f.today);
      else rows = rows.filter((x) => inR(x.createdAt));
      return { title: "Deals", basis: stage || filter ? "Current state (all dates)" : "Created in range",
        columns: ["Family", "Offer", "Stage", "Status", "Owner", "Next action", "Due", "Days in stage", "Loss reason"],
        rows: rows.map((x) => { const last = ev.get(x.id)?.get(x.stageCode)?.at ?? x.updatedAt; return [dealLink(x.id, acc(x.accountId)), offerCodeOf(ds, x.offerId), x.stageCode, x.status, x.owner, x.nextAction, x.nextActionDue, Math.floor(diffDays(last, f.now)), x.lossReason]; }) };
    }
    case "customers": {
      let rows = creditedAcquisitions(ds, r, f.offer, f.model, f.lookback);
      if (f.channel) rows = rows.filter((a) => a.credit.channelCode === f.channel);
      return { title: f.offer ? `New-to-offer customers (${f.offer})` : "New-to-business customers", basis: `First counted payment in range; credited by ${f.model.replace(/_/g, " ")}`,
        columns: ["First paid", "Family", "Offer", "New to business", "Credited channel", "Matched"],
        rows: rows.map((a) => [d(a.at, tz), dealLink(dealOfAcc(a.accountId), acc(a.accountId)), a.offerCode, a.newToBusiness ? "yes" : "no", a.credit.channelCode, a.credit.matched ? "yes" : "no (Unknown)"]) };
    }
    case "agreements": {
      let rows = ds.agreements.filter((a) => inR(a.signedAt));
      if (filter === "committed") rows = ds.agreements.filter((a) => inR(a.commitmentAt));
      if (filter === "awaiting_commitment") rows = ds.agreements.filter((a) => !a.commitmentAt && a.status === "active" && ds.payments.some((p) => isCounted(p) && p.dealId === a.dealId && p.kind === "placement_deposit"));
      return { title: "Placement agreements", basis: filter === "committed" ? "Committed in range" : filter ? "Current state" : "Signed in range", totalCents: rows.reduce((a, x) => a + x.totalCents, 0),
        columns: ["Signed", "Family", "Signed amount", "Commitment", "Completed", "Status"],
        rows: rows.map((a) => [d(a.signedAt, tz), dealLink(a.dealId, acc(a.accountId)), usd(a.totalCents), d(a.commitmentAt, tz), d(a.placementCompletedAt, tz), a.status]) };
    }
    case "installments": {
      let rows = installmentStates(ds, f.today);
      if (filter === "due") rows = rows.filter((s) => s.status === "due" && s.outstandingCents > 0);
      return { title: "Installments", basis: "Current state", totalCents: rows.reduce((a, s) => a + s.outstandingCents, 0),
        columns: ["Family", "#", "Trigger", "Amount", "Status", "Due on", "Outstanding"],
        rows: rows.map((s) => [dealLink(s.agreement.dealId, acc(s.agreement.accountId)), s.inst.seq, s.inst.trigger, usd(s.inst.amountCents), s.status, s.dueOn, usd(s.outstandingCents)]) };
    }
    case "subscriptions": {
      let rows = [...subStates(ds).values()].filter((s) => offerCodeOf(ds, s.sub.offerId) === "plus");
      if (f.plan) rows = rows.filter((s) => s.sub.planId && I.planById.get(s.sub.planId)?.code === f.plan);
      if (filter === "active") rows = rows.filter((s) => hasPaidAccess(s, f.now));
      if (filter === "past_due") rows = rows.filter((s) => s.sub.status === "past_due" || s.sub.status === "unpaid");
      if (filter === "unknown_terms") rows = rows.filter((s) => s.sub.renewalMode === "unknown" && s.firstPaidAt);
      if (filter === "six_month_upcoming") { const ids = new Set(upcomingSixMonth(ds, f.now, 30).map((s) => s.sub.id)); rows = rows.filter((s) => ids.has(s.sub.id)); }
      if (filter === "trials") { const t = trialToPaid(ds, r, f.now, ds.settings.trialConversionWindowDays); const ids = new Set(t.eligible.map((s) => s.sub.id)); rows = rows.filter((s) => s.sub.trialStart && inR(s.sub.trialStart)); void ids; }
      if (filter === "churned") { const ids = new Set(recurringChurn(ds, r, f.now).lost.map((t) => t.st.sub.id)); rows = rows.filter((s) => ids.has(s.sub.id)); }
      return { title: "Insider Plus terms", basis: filter === "active" ? "Paid access now" : "Current state",
        columns: ["Account", "Plan", "Price", "Renewal", "Renewal source", "Seats", "Status", "Started", "Trial", "First paid", "Paid through / ended", "Monthly equivalent"],
        rows: rows.map((s) => [dealLink(dealOfAcc(s.sub.accountId), acc(s.sub.accountId)), s.sub.planId ? I.planById.get(s.sub.planId)?.code ?? "" : "", usd(s.sub.priceCents, { precise: true }), s.sub.renewalMode, s.sub.renewalModeSource,
          s.sub.seats, s.sub.status, d(s.sub.startedAt, tz), s.sub.trialStart ? `${d(s.sub.trialStart, tz)} → ${d(s.sub.trialEnd, tz)}` : "", d(s.firstPaidAt, tz), d(s.accessEnd ?? s.sub.currentPeriodEnd, tz),
          s.sub.renewalMode === "auto" ? usd(s.sub.priceCents / s.sub.intervalMonths, { precise: true }) : "$0 (not recurring MRR)"]) };
    }
    case "signups": {
      const rows = ds.freeSignups.filter((s) => inR(s.signedUpAt));
      return { title: "Identifiable free signups", basis: "Signed up in range", columns: ["Signed up", "Account", "Source", "Match", "utm_source", "Link"],
        rows: rows.map((s) => [d(s.signedUpAt, tz), acc(s.accountId), s.source, s.matchStatus, s.utmSource, s.linkCode]) };
    }
    case "refund_requests": {
      const rows = ds.refundRequests.filter((x) => filter !== "pending" || x.outcome === "pending");
      return { title: "Refund requests", basis: "Current state; only a processed refund reduces cash", columns: ["Requested", "Family", "Kind", "Amount requested", "Outcome", "Decided by", "Refund processed"],
        rows: rows.map((x) => { const ag = ds.agreements.find((a) => a.id === x.agreementId); return [d(x.requestedAt, tz), dealLink(ag?.dealId ?? null, acc(ag?.accountId ?? null)), x.kind, usd(x.amountRequestedCents), x.outcome, x.decidedBy, x.refundId ? "yes" : "no"]; }) };
    }
    case "plus_to_placement": {
      let rows = plusToPlacement(ds).rows;
      if (filter === "applied") rows = rows.filter((x) => x.appliedAt); if (filter === "signed") rows = rows.filter((x) => x.signedAt); if (filter === "deposit") rows = rows.filter((x) => x.depositAt);
      return { title: "Plus → Placement", basis: "All identifiable members", columns: ["Account", "Member since", "Applied", "Signed", "Deposit paid", "Days to upgrade"],
        rows: rows.filter((x) => !filter || true).map((x) => [dealLink(dealOfAcc(x.accountId, I.offerByCode.get("placement")?.id), acc(x.accountId)), d(x.memberAt, tz), d(x.appliedAt, tz), d(x.signedAt, tz), d(x.depositAt, tz), x.depositAt ? Math.round(diffDays(x.memberAt, x.depositAt)) : ""]) };
    }
    default:
      return { title: "Unknown record type", basis: "", columns: [], rows: [] };
  }
}

export function toCsv(columns: string[], rows: Cell[][]): string {
  const esc = (v: Cell) => { const s = v == null ? "" : typeof v === "object" ? v.text : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [columns.map(esc).join(","), ...rows.map((r) => r.map(esc).join(","))].join("\n");
}
