import type { Ad, AdSet, Campaign, Dataset, Deal, Lead, Offer, Payment, Plan, Subscription, Agreement } from "../types";

export interface Idx {
  offerById: Map<string, Offer>;
  offerByCode: Map<string, Offer>;
  planById: Map<string, Plan>;
  adById: Map<string, Ad>;
  adByNative: Map<string, Ad>;
  adSetById: Map<string, AdSet>;
  campaignById: Map<string, Campaign>;
  leadById: Map<string, Lead>;
  dealById: Map<string, Deal>;
  subById: Map<string, Subscription>;
  paymentById: Map<string, Payment>;
  agreementByDeal: Map<string, Agreement>;
  leadsByAccount: Map<string, Lead[]>;
  dealsByAccount: Map<string, Deal[]>;
}

const cache = new WeakMap<Dataset, Idx>();

function group<T>(xs: T[], key: (x: T) => string | null): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const x of xs) {
    const k = key(x);
    if (k == null) continue;
    const arr = m.get(k);
    if (arr) arr.push(x); else m.set(k, [x]);
  }
  return m;
}

export function idx(ds: Dataset): Idx {
  let i = cache.get(ds);
  if (i) return i;
  i = {
    offerById: new Map(ds.offers.map((o) => [o.id, o])),
    offerByCode: new Map(ds.offers.map((o) => [o.code, o])),
    planById: new Map(ds.plans.map((p) => [p.id, p])),
    adById: new Map(ds.ads.map((a) => [a.id, a])),
    adByNative: new Map(ds.ads.map((a) => [a.nativeId, a])),
    adSetById: new Map(ds.adSets.map((a) => [a.id, a])),
    campaignById: new Map(ds.campaigns.map((c) => [c.id, c])),
    leadById: new Map(ds.leads.map((l) => [l.id, l])),
    dealById: new Map(ds.deals.map((d) => [d.id, d])),
    subById: new Map(ds.subscriptions.map((s) => [s.id, s])),
    paymentById: new Map(ds.payments.map((p) => [p.id, p])),
    agreementByDeal: new Map(ds.agreements.map((a) => [a.dealId, a])),
    leadsByAccount: group(ds.leads, (l) => l.accountId),
    dealsByAccount: group(ds.deals, (d) => d.accountId),
  };
  cache.set(ds, i);
  return i;
}

export const offerCodeOf = (ds: Dataset, offerId: string | null | undefined) =>
  offerId ? idx(ds).offerById.get(offerId)?.code ?? null : null;

/** Channel declared on the ad set behind an ad (campaign intent), or null. */
export function adChannel(ds: Dataset, adId: string | null | undefined): string | null {
  if (!adId) return null;
  const ad = idx(ds).adById.get(adId);
  if (!ad) return null;
  return idx(ds).adSetById.get(ad.adSetId)?.channelCode ?? "meta_other";
}
export function adCampaignId(ds: Dataset, adId: string | null | undefined): string | null {
  if (!adId) return null;
  const ad = idx(ds).adById.get(adId);
  return ad ? idx(ds).adSetById.get(ad.adSetId)?.campaignId ?? null : null;
}
