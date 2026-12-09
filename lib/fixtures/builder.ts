// Builds Dataset objects in memory. Used by the acceptance tests and the labeled synthetic demo generator.
import { randomUUID } from "node:crypto";
import type {
  Ad, AdDaily, AdSet, Account, Agreement, Appointment, Campaign, Dataset, Deal, FreeSignup, Installment, Lead, OfferCode, Payment, Plan,
  Refund, Dispute, StageEvent, Subscription, SubscriptionEvent, Temperature, Touchpoint, Cost, RefundRequest,
} from "../types";
import { emptyDataset } from "../types";
import { CHANNEL_CODES, CHANNEL_NAMES, PAID_CHANNELS } from "../channels";
import { DEFAULT_STAGES } from "../metrics/funnel";

export class Builder {
  ds: Dataset;
  private n = 0;
  constructor(isDemo = false) {
    this.ds = emptyDataset(randomUUID(), isDemo);
    const ds = this.ds;
    ds.channels = CHANNEL_CODES.map((c, i) => ({ code: c, name: CHANNEL_NAMES[c], grp: "x", isPaid: PAID_CHANNELS.has(c), sort: i }));
    for (const code of ["placement", "plus"] as OfferCode[]) {
      const id = randomUUID();
      ds.offers.push({ id, code, name: code === "placement" ? "All-In Placement" : "Recruiting Insider Plus" });
      DEFAULT_STAGES[code].forEach((s, i) => ds.stages.push({ id: randomUUID(), offerId: id, code: s.code, name: s.name, ordinal: i + 1, stallAfterDays: s.stall }));
      ds.decisionSettings.push({ id: randomUUID(), offerId: id, primaryMetric: code === "placement" ? "cost_per_qualified_attended_call" : "cost_per_first_payer",
        acceptableCostCents: null, minSample: 5, maturityDays: code === "placement" ? 90 : 60, followUpDays: 2, evaluationSlaDays: 3, renewalWarningDays: 14 });
    }
    const plus = this.offer("plus").id; const pl = this.offer("placement").id;
    ds.plans.push(
      { id: randomUUID(), offerId: pl, code: "placement_standard", name: "All-In Placement ($6,000)", priceCents: 600000, intervalMonths: null, defaultRenewalMode: null, stripePriceIds: [] },
      { id: randomUUID(), offerId: plus, code: "plus_monthly", name: "Plus monthly ($20/mo)", priceCents: 2000, intervalMonths: 1, defaultRenewalMode: "auto", stripePriceIds: [] },
      { id: randomUUID(), offerId: plus, code: "plus_six_month", name: "Plus six-month ($79)", priceCents: 7900, intervalMonths: 6, defaultRenewalMode: "unknown", stripePriceIds: [] },
    );
  }
  offer(code: OfferCode) { return this.ds.offers.find((o) => o.code === code)!; }
  plan(code: string): Plan { return this.ds.plans.find((p) => p.code === code)!; }
  ref(prefix: string) { this.n++; return `${prefix}-${String(this.n).padStart(5, "0")}`; }

  campaign(name: string, offer: OfferCode, p: Partial<Campaign> = {}): Campaign {
    const c: Campaign = { id: randomUUID(), nativeId: p.nativeId ?? this.ref("cmp"), name, objective: p.objective ?? "LEADS", offerId: this.offer(offer).id };
    this.ds.campaigns.push(c); return c;
  }
  adSet(c: Campaign, name: string, channel: "meta_prospecting" | "meta_retargeting", temp: Temperature, audience = "", p: Partial<AdSet> = {}): AdSet {
    const s: AdSet = { id: randomUUID(), campaignId: c.id, nativeId: p.nativeId ?? this.ref("adset"), name, audience, targetingTemperature: temp, channelCode: channel, attributionSetting: p.attributionSetting ?? "7d_click_1d_view" };
    this.ds.adSets.push(s); return s;
  }
  ad(s: AdSet, name: string, p: Partial<Ad> = {}): Ad {
    const a: Ad = { id: randomUUID(), adSetId: s.id, nativeId: p.nativeId ?? this.ref("ad"), name, creativeName: p.creativeName ?? name, creativeFormat: p.creativeFormat ?? "video",
      hook: p.hook ?? null, angle: p.angle ?? null, offerCode: p.offerCode ?? null };
    this.ds.ads.push(a); return a;
  }
  daily(ad: Ad, date: string, spendCents: number, p: Partial<AdDaily> = {}) {
    this.ds.adDaily.push({ adId: ad.id, date, spendCents, impressions: p.impressions ?? spendCents * 0.3 | 0, dailyReach: p.dailyReach ?? null, linkClicks: p.linkClicks ?? 0,
      landingPageViews: p.landingPageViews ?? null, metaLeads: p.metaLeads ?? 0, metaResults: p.metaResults ?? null, metaResultType: p.metaResultType ?? null, attributionSetting: p.attributionSetting ?? "7d_click_1d_view" });
  }
  account(name: string, kind: Account["kind"] = "family", createdAt = new Date("2026-01-01T00:00:00Z")): Account {
    const a: Account = { id: randomUUID(), kind, name, externalRef: this.ref("acct"), createdAt };
    this.ds.accounts.push(a); return a;
  }
  lead(offer: OfferCode, acc: Account | null, at: Date, p: Partial<Lead> = {}): Lead {
    const l: Lead = {
      id: randomUUID(), offerId: this.offer(offer).id, accountId: acc?.id ?? null, personId: null, externalRef: this.ref("L"), sourceSystem: p.sourceSystem ?? "typeform",
      nativeLeadId: p.nativeLeadId ?? this.ref("nl"), formId: p.formId ?? null, adNativeId: p.adNativeId ?? null, adSetNativeId: null, campaignNativeId: null, adId: p.adId ?? null,
      isOrganic: p.isOrganic ?? null, createdAt: at, firstUtmSource: p.firstUtmSource ?? null, firstUtmMedium: p.firstUtmMedium ?? null, firstUtmCampaign: p.firstUtmCampaign ?? null,
      firstUtmContent: p.firstUtmContent ?? null, firstLinkCode: p.firstLinkCode ?? null, selfReportedSource: p.selfReportedSource ?? null, lifecycleTemperature: p.lifecycleTemperature ?? "unknown",
      qualification: p.qualification ?? "unknown", qualifiedAt: p.qualifiedAt ?? (p.qualification === "qualified" ? at : null), disqualifyReason: null,
    };
    this.ds.leads.push(l); return l;
  }
  deal(offer: OfferCode, acc: Account | null, lead: Lead | null, at: Date, p: Partial<Deal> = {}): Deal {
    const d: Deal = { id: randomUUID(), offerId: this.offer(offer).id, accountId: acc?.id ?? null, leadId: lead?.id ?? null, externalRef: lead?.externalRef ?? this.ref("D"),
      stageCode: p.stageCode ?? (offer === "placement" ? "applied" : "free_member"), status: p.status ?? "open", owner: p.owner ?? "Chase", nextAction: p.nextAction ?? null,
      nextActionDue: p.nextActionDue ?? null, lastContactAt: null, lossReason: null, createdAt: at, wonAt: null, lostAt: null, updatedAt: at, updatedBy: null };
    this.ds.deals.push(d); return d;
  }
  stage(d: Deal, code: string, at: Date): StageEvent {
    const e: StageEvent = { id: randomUUID(), dealId: d.id, stageCode: code, occurredAt: at, source: "manual", changedBy: "Chase" };
    this.ds.stageEvents.push(e); d.stageCode = code; d.updatedAt = at; return e;
  }
  appt(d: Deal | null, lead: Lead | null, start: Date, p: Partial<Appointment> = {}): Appointment {
    const a: Appointment = { id: randomUUID(), dealId: d?.id ?? null, leadId: lead?.id ?? null, source: "calendly", nativeId: p.nativeId ?? this.ref("inv"), eventType: "Placement review call",
      bookedAt: p.bookedAt ?? new Date(start.getTime() - 3 * 86400000), scheduledStart: start, status: p.status ?? "scheduled", rescheduledToNativeId: p.rescheduledToNativeId ?? null,
      canceledAt: null, outcome: p.outcome ?? "unknown", qualified: p.qualified ?? null, outcomeRecordedBy: null, outcomeRecordedAt: null };
    this.ds.appointments.push(a); return a;
  }
  agreement(d: Deal, signedAt: Date, totalCents: number, p: Partial<Agreement> = {}): Agreement {
    const a: Agreement = { id: randomUUID(), dealId: d.id, accountId: d.accountId, signedAt, totalCents, commitmentAt: p.commitmentAt ?? null, placementCompletedAt: null, status: "active", termsNote: null };
    this.ds.agreements.push(a); return a;
  }
  installment(a: Agreement, seq: number, amountCents: number, trigger: Installment["trigger"]): Installment {
    const i: Installment = { id: randomUUID(), agreementId: a.id, seq, amountCents, trigger, dueOn: null, status: "conditional" };
    this.ds.installments.push(i); return i;
  }
  sub(acc: Account | null, planCode: string, startedAt: Date, p: Partial<Subscription> = {}): Subscription {
    const plan = this.plan(planCode);
    const s: Subscription = { id: randomUUID(), offerId: plan.offerId, planId: plan.id, accountId: acc?.id ?? null, leadId: null, source: "stripe", nativeId: p.nativeId ?? this.ref("sub"),
      priceCents: p.priceCents ?? plan.priceCents, intervalMonths: plan.intervalMonths!, renewalMode: p.renewalMode ?? plan.defaultRenewalMode ?? "unknown",
      renewalModeSource: p.renewalModeSource ?? "stripe_subscription", seats: p.seats ?? 1, status: p.status ?? "active", trialStart: p.trialStart ?? null, trialEnd: p.trialEnd ?? null,
      startedAt, currentPeriodStart: p.currentPeriodStart ?? startedAt, currentPeriodEnd: p.currentPeriodEnd ?? null, cancelAtPeriodEnd: p.cancelAtPeriodEnd ?? false,
      cancelRequestedAt: p.cancelRequestedAt ?? null, endedAt: p.endedAt ?? null, replacesNativeId: p.replacesNativeId ?? null };
    this.ds.subscriptions.push(s); return s;
  }
  subEvent(s: Subscription, type: string, at: Date, amountCents: number | null = null): SubscriptionEvent {
    const e = { id: randomUUID(), subscriptionId: s.id, type, occurredAt: at, amountCents };
    this.ds.subscriptionEvents.push(e); return e;
  }
  pay(offer: OfferCode, acc: Account | null, amountCents: number, at: Date, kind: Payment["kind"], p: Partial<Payment> = {}): Payment {
    const x: Payment = { id: randomUUID(), offerId: this.offer(offer).id, accountId: acc?.id ?? null, dealId: p.dealId ?? null, subscriptionId: p.subscriptionId ?? null,
      installmentId: p.installmentId ?? null, planId: p.planId ?? null, source: p.source ?? "stripe", nativeId: p.nativeId ?? this.ref("ch"), status: p.status ?? "succeeded", kind,
      amountCents, taxCents: p.taxCents ?? 0, feeCents: p.feeCents ?? Math.round(amountCents * 0.029 + 30), paidAt: at, description: null, externalRef: null,
      supersededByPaymentId: p.supersededByPaymentId ?? null, matchStatus: acc ? "matched" : "unmatched" };
    this.ds.payments.push(x); return x;
  }
  refund(pay: Payment, amountCents: number, at: Date, p: Partial<Refund> = {}): Refund {
    const r: Refund = { id: randomUUID(), paymentId: pay.id, nativeId: p.nativeId ?? this.ref("re"), amountCents, status: p.status ?? "succeeded", processedAt: at, reason: p.reason ?? null };
    this.ds.refunds.push(r); return r;
  }
  dispute(pay: Payment, amountCents: number, p: Partial<Dispute> & { openedAt: Date }): Dispute {
    const d: Dispute = { id: randomUUID(), paymentId: pay.id, nativeId: p.nativeId ?? this.ref("dp"), amountCents, feeCents: p.feeCents ?? 1500, status: p.status ?? "open",
      openedAt: p.openedAt, fundsWithdrawnAt: p.fundsWithdrawnAt ?? null, fundsReinstatedAt: p.fundsReinstatedAt ?? null, closedAt: p.closedAt ?? null };
    this.ds.disputes.push(d); return d;
  }
  touch(acc: Account, at: Date, channelCode: string, p: Partial<Touchpoint> = {}): Touchpoint {
    const t: Touchpoint = { id: randomUUID(), accountId: acc.id, personId: null, occurredAt: at, kind: p.kind ?? "page_visit", channelCode, audienceTemperature: p.audienceTemperature ?? "unknown",
      isDirect: channelCode === "direct", utmSource: p.utmSource ?? null, utmMedium: p.utmMedium ?? null, utmCampaign: p.utmCampaign ?? null, utmContent: p.utmContent ?? null,
      linkCode: p.linkCode ?? null, adId: p.adId ?? null, source: p.source ?? "ga4_link", nativeId: p.nativeId ?? this.ref("tp") };
    this.ds.touchpoints.push(t); return t;
  }
  signup(acc: Account | null, at: Date, p: Partial<FreeSignup> = {}): FreeSignup {
    const s: FreeSignup = { id: randomUUID(), accountId: acc?.id ?? null, personId: null, source: p.source ?? "telegram_bot", nativeId: p.nativeId ?? this.ref("su"), signedUpAt: at,
      linkCode: p.linkCode ?? null, utmSource: p.utmSource ?? null, utmMedium: p.utmMedium ?? null, utmCampaign: null, utmContent: null, matchStatus: acc ? "matched" : "unmatched" };
    this.ds.freeSignups.push(s); return s;
  }
  cost(category: Cost["category"], on: string, amountCents: number, offer: OfferCode | null, allocation: Cost["allocation"] = "direct", description = ""): Cost {
    const c: Cost = { id: randomUUID(), offerId: offer ? this.offer(offer).id : null, category, incurredOn: on, amountCents, allocation, description };
    this.ds.costs.push(c); return c;
  }
  refundRequest(a: Agreement, kind: string, at: Date, p: Partial<RefundRequest> = {}): RefundRequest {
    const r: RefundRequest = { id: randomUUID(), agreementId: a.id, kind, requestedAt: at, amountRequestedCents: p.amountRequestedCents ?? null, outcome: p.outcome ?? "pending",
      decidedAt: p.decidedAt ?? null, decidedBy: p.decidedBy ?? null, refundId: p.refundId ?? null };
    this.ds.refundRequests.push(r); return r;
  }
}

export const D = (s: string) => new Date(s.length === 10 ? s + "T19:00:00Z" : s); // noon-ish Pacific
