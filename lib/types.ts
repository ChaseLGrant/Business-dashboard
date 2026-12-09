// Row shapes the metric engine works on. They mirror db/migrations/0001_core.sql (camelCased).
// Dates (SQL `date`) are 'YYYY-MM-DD' strings; timestamps are Date objects.

export type OfferCode = "placement" | "plus";
export type Temperature = "cold" | "warm" | "hot" | "mixed" | "unknown";
export type RenewalMode = "auto" | "fixed" | "unknown";

export interface Offer { id: string; code: OfferCode; name: string }
export interface Plan {
  id: string; offerId: string; code: string; name: string; priceCents: number;
  intervalMonths: number | null; defaultRenewalMode: RenewalMode | null; stripePriceIds: string[];
}
export interface FunnelStage { id: string; offerId: string; code: string; name: string; ordinal: number; stallAfterDays: number }
export interface Goal { id: string; offerId: string | null; metric: string; month: string; target: number }
export interface DecisionSettings {
  id: string; offerId: string; primaryMetric: string; acceptableCostCents: number | null;
  minSample: number; maturityDays: number; followUpDays: number; evaluationSlaDays: number; renewalWarningDays: number;
}
export interface AppSettings {
  attributionModel: AttributionModel; lookbackDays: number; trialConversionWindowDays: number; overheadMonthlyCents: number | null;
}
export type AttributionModel = "first_touch" | "last_non_direct" | "self_reported";

export interface Channel { code: string; name: string; grp: string; isPaid: boolean; sort: number }
export interface Campaign { id: string; nativeId: string; name: string; objective: string | null; offerId: string | null }
export interface AdSet {
  id: string; campaignId: string; nativeId: string; name: string; audience: string | null;
  targetingTemperature: Temperature; channelCode: string; attributionSetting: string | null;
}
export interface Ad {
  id: string; adSetId: string; nativeId: string; name: string; creativeName: string | null; creativeFormat: string | null;
  hook: string | null; angle: string | null; offerCode: string | null;
}
export interface AdDaily {
  adId: string; date: string; spendCents: number; impressions: number; dailyReach: number | null; linkClicks: number;
  landingPageViews: number | null; metaLeads: number; metaResults: number | null; metaResultType: string | null; attributionSetting: string | null;
}
export interface AdPeriodReach { level: "campaign" | "ad_set" | "ad"; nativeId: string; dateStart: string; dateStop: string; reach: number; impressions: number | null; frequency: number | null }

export interface Account { id: string; kind: "family" | "organization" | "individual"; name: string; externalRef: string; createdAt: Date }
export interface Person { id: string; accountId: string | null; role: string; fullName: string | null; emailNorm: string | null }

export interface Touchpoint {
  id: string; accountId: string | null; personId: string | null; occurredAt: Date; kind: string; channelCode: string;
  audienceTemperature: Temperature; isDirect: boolean; utmSource: string | null; utmMedium: string | null; utmCampaign: string | null;
  utmContent: string | null; linkCode: string | null; adId: string | null; source: string; nativeId: string | null;
}
export interface Lead {
  id: string; offerId: string; accountId: string | null; personId: string | null; externalRef: string; sourceSystem: string;
  nativeLeadId: string; formId: string | null; adNativeId: string | null; adSetNativeId: string | null; campaignNativeId: string | null;
  adId: string | null; isOrganic: boolean | null; createdAt: Date; firstUtmSource: string | null; firstUtmMedium: string | null;
  firstUtmCampaign: string | null; firstUtmContent: string | null; firstLinkCode: string | null; selfReportedSource: string | null;
  lifecycleTemperature: Temperature; qualification: "qualified" | "disqualified" | "unknown"; qualifiedAt: Date | null; disqualifyReason: string | null;
}
export interface FreeSignup {
  id: string; accountId: string | null; personId: string | null; source: string; nativeId: string; signedUpAt: Date;
  linkCode: string | null; utmSource: string | null; utmMedium: string | null; utmCampaign: string | null; utmContent: string | null;
  matchStatus: "matched" | "unmatched" | "review";
}
export interface Deal {
  id: string; offerId: string; accountId: string | null; leadId: string | null; externalRef: string; stageCode: string;
  status: "open" | "won" | "lost"; owner: string | null; nextAction: string | null; nextActionDue: string | null;
  lastContactAt: Date | null; lossReason: string | null; createdAt: Date; wonAt: Date | null; lostAt: Date | null; updatedAt: Date; updatedBy: string | null;
}
export interface StageEvent { id: string; dealId: string; stageCode: string; occurredAt: Date; source: string; changedBy: string | null }
export interface Appointment {
  id: string; dealId: string | null; leadId: string | null; source: string; nativeId: string; eventType: string | null; bookedAt: Date | null;
  scheduledStart: Date; status: "scheduled" | "canceled" | "rescheduled"; rescheduledToNativeId: string | null; canceledAt: Date | null;
  outcome: "attended" | "no_show" | "unknown"; qualified: boolean | null; outcomeRecordedBy: string | null; outcomeRecordedAt: Date | null;
}
export interface Agreement {
  id: string; dealId: string; accountId: string | null; signedAt: Date; totalCents: number; commitmentAt: Date | null;
  placementCompletedAt: Date | null; status: string; termsNote: string | null;
}
export interface Installment {
  id: string; agreementId: string; seq: number; amountCents: number; trigger: "upfront" | "at_commitment" | "on_date";
  dueOn: string | null; status: "conditional" | "due" | "paid" | "waived" | "canceled";
}
export interface Subscription {
  id: string; offerId: string; planId: string | null; accountId: string | null; leadId: string | null; source: string; nativeId: string;
  priceCents: number; intervalMonths: number; renewalMode: RenewalMode; renewalModeSource: string; seats: number;
  status: "trialing" | "active" | "past_due" | "canceled" | "expired" | "incomplete" | "unpaid";
  trialStart: Date | null; trialEnd: Date | null; startedAt: Date; currentPeriodStart: Date | null; currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean; cancelRequestedAt: Date | null; endedAt: Date | null; replacesNativeId: string | null;
}
export interface SubscriptionEvent { id: string; subscriptionId: string; type: string; occurredAt: Date; amountCents: number | null }
export type PaymentKind = "placement_deposit" | "placement_installment" | "placement_other" | "sub_first" | "sub_renewal" | "pass_purchase" | "pass_repurchase" | "other";
export interface Payment {
  id: string; offerId: string | null; accountId: string | null; dealId: string | null; subscriptionId: string | null; installmentId: string | null;
  planId: string | null; source: "stripe" | "offline" | "other"; nativeId: string; status: "succeeded" | "failed" | "pending"; kind: PaymentKind;
  amountCents: number; taxCents: number; feeCents: number | null; paidAt: Date; description: string | null; externalRef: string | null;
  supersededByPaymentId: string | null; matchStatus: "matched" | "unmatched" | "review";
}
export interface Refund { id: string; paymentId: string | null; nativeId: string; amountCents: number; status: string; processedAt: Date; reason: string | null }
export interface Dispute {
  id: string; paymentId: string | null; nativeId: string; amountCents: number; feeCents: number; status: "open" | "won" | "lost";
  openedAt: Date; fundsWithdrawnAt: Date | null; fundsReinstatedAt: Date | null; closedAt: Date | null;
}
export interface RefundRequest {
  id: string; agreementId: string; kind: string; requestedAt: Date; amountRequestedCents: number | null; outcome: string;
  decidedAt: Date | null; decidedBy: string | null; refundId: string | null;
}
export interface Cost {
  id: string; offerId: string | null; category: string; incurredOn: string; amountCents: number;
  allocation: "direct" | "split_by_net_cash" | "split_even" | "unallocated"; description: string | null;
}
export interface TrackingLink {
  id: string; linkCode: string; label: string; destinationUrl: string; utmSource: string; utmMedium: string; utmCampaign: string;
  utmContent: string; utmTerm: string | null; channelCode: string; offerCode: string | null; partnerName: string | null; createdAt: Date;
}
export interface ContentItem { id: string; nativeId: string; kind: string; platform: string; title: string | null; publishedAt: Date | null; channelCode: string; linkCode: string | null }
export interface ContentDaily { contentId: string; date: string; impressions: number | null; reach: number | null; engagements: number | null; clicks: number | null; opens: number | null }
export interface WebDaily { date: string; source: string; medium: string; campaign: string; content: string; landingPage: string; sessions: number; users: number | null; engagedSessions: number | null; keyEvents: number | null }
export interface TelegramDaily { date: string; channelName: string; memberCount: number }
export interface SourceConnection { source: string; status: "not_connected" | "csv" | "live" | "error"; lastSuccessAt: Date | null; lastAttemptAt: Date | null; lastError: string | null }
export interface MatchReview { id: string; entityType: string; entityId: string; reason: string; candidates: unknown; status: string; createdAt: Date }

export interface Dataset {
  businessId: string;
  isDemo: boolean;
  timezone: string;
  offers: Offer[]; plans: Plan[]; stages: FunnelStage[]; goals: Goal[]; decisionSettings: DecisionSettings[]; settings: AppSettings;
  channels: Channel[]; campaigns: Campaign[]; adSets: AdSet[]; ads: Ad[]; adDaily: AdDaily[]; adPeriodReach: AdPeriodReach[];
  accounts: Account[]; people: Person[]; touchpoints: Touchpoint[]; leads: Lead[]; freeSignups: FreeSignup[];
  deals: Deal[]; stageEvents: StageEvent[]; appointments: Appointment[]; agreements: Agreement[]; installments: Installment[];
  subscriptions: Subscription[]; subscriptionEvents: SubscriptionEvent[]; payments: Payment[]; refunds: Refund[]; disputes: Dispute[];
  refundRequests: RefundRequest[]; costs: Cost[]; trackingLinks: TrackingLink[]; contentItems: ContentItem[]; contentDaily: ContentDaily[];
  webDaily: WebDaily[]; telegramDaily: TelegramDaily[]; sourceConnections: SourceConnection[]; matchReviews: MatchReview[];
}

/** A rate always carries what it was made of. value is null when the denominator is 0 (shown as N/A). */
export interface Rate { num: number; den: number; value: number | null; unit: "%" | "$" | "days" | "x"; basis: string; source: string }
export const rate = (num: number, den: number, unit: Rate["unit"], basis: string, source: string): Rate => ({
  num, den, value: den === 0 ? null : num / den, unit, basis, source,
});

export function emptyDataset(businessId = "test", isDemo = false): Dataset {
  return {
    businessId, isDemo, timezone: "America/Los_Angeles",
    offers: [], plans: [], stages: [], goals: [], decisionSettings: [],
    settings: { attributionModel: "first_touch", lookbackDays: 30, trialConversionWindowDays: 14, overheadMonthlyCents: null },
    channels: [], campaigns: [], adSets: [], ads: [], adDaily: [], adPeriodReach: [], accounts: [], people: [], touchpoints: [],
    leads: [], freeSignups: [], deals: [], stageEvents: [], appointments: [], agreements: [], installments: [], subscriptions: [],
    subscriptionEvents: [], payments: [], refunds: [], disputes: [], refundRequests: [], costs: [], trackingLinks: [], contentItems: [],
    contentDaily: [], webDaily: [], telegramDaily: [], sourceConnections: [], matchReviews: [],
  };
}
