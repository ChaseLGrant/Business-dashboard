// Paid media + channel reporting.
// Spend is aggregated at its own grain (ad × day) and only then divided by outcome counts —
// never joined row-by-row to leads. Reach is only shown where Meta reported it at that grain.
import type { AttributionModel, Dataset, Lead } from "../types";
import { dateInRange, inRange } from "../time";
import { adCampaignId, adChannel, idx, offerCodeOf } from "./index-cache";
import { leadChannel, creditedAcquisitions, creditedCash } from "./attribution";
import { qacForLeads } from "./placement";
import { acquisitions } from "./customers";
import { cashLedger } from "./money";

export interface DeliveryTotals {
  spendCents: number; impressions: number; linkClicks: number; metaLeads: number; metaResults: number;
  reach: number | null; reachNote: string; days: number; attributionSettings: string[];
}

function emptyTotals(): DeliveryTotals {
  return { spendCents: 0, impressions: 0, linkClicks: 0, metaLeads: 0, metaResults: 0, reach: null, reachNote: "", days: 0, attributionSettings: [] };
}

/** Delivery totals for ads selected by predicate. Reach comes only from a matching reported grain. */
export function delivery(ds: Dataset, range: { start: string; end: string }, pick: (adId: string) => boolean, reachKey?: { level: "campaign" | "ad_set" | "ad"; nativeId: string }): DeliveryTotals {
  const t = emptyTotals();
  const settings = new Set<string>();
  const days = new Set<string>();
  let singleDayReach = 0; let singleDayAds = 0;
  for (const r of ds.adDaily) {
    if (!dateInRange(r.date, range) || !pick(r.adId)) continue;
    t.spendCents += r.spendCents; t.impressions += r.impressions; t.linkClicks += r.linkClicks; t.metaLeads += r.metaLeads; t.metaResults += r.metaResults ?? 0;
    if (r.attributionSetting) settings.add(r.attributionSetting);
    days.add(r.date);
    if (r.dailyReach != null) { singleDayReach += r.dailyReach; singleDayAds++; }
  }
  t.days = days.size;
  t.attributionSettings = [...settings];
  const period = reachKey ? ds.adPeriodReach.find((p) => p.level === reachKey.level && p.nativeId === reachKey.nativeId && p.dateStart === range.start && p.dateStop === range.end) : undefined;
  if (period) { t.reach = period.reach; t.reachNote = `Meta-reported ${reachKey!.level} reach for exactly this range`; }
  else if (reachKey?.level === "ad" && range.start === range.end && singleDayAds === 1) { t.reach = singleDayReach; t.reachNote = "Daily reach for this single day"; }
  else t.reachNote = "Unique reach not available at this grain — import Meta period reach for this exact range";
  return t;
}

export interface Outcomes {
  leads: Lead[]; qualified: number; qualifiedAttended: number; attended: number; newPayers: number; netCashCents: number;
  attendanceCoverage: { num: number; den: number }; qualificationCoverage: { num: number; den: number };
}

/** Eventual outcomes (to date) of leads acquired in range — the acquisition-cohort view. */
export function cohortOutcomes(ds: Dataset, leads: Lead[], now: Date, offerCode?: string | null): Outcomes {
  const q = qacForLeads(ds, leads, now);
  const accounts = new Set(leads.map((l) => l.accountId).filter(Boolean) as string[]);
  const acq = acquisitions(ds).byOffer.filter((a) => a.accountId && accounts.has(a.accountId) && (!offerCode || a.offerCode === offerCode));
  // a payer counts only if the first payment came after the cohort lead
  const firstLeadAt = new Map<string, Date>();
  for (const l of leads) if (l.accountId) { const c = firstLeadAt.get(l.accountId); if (!c || l.createdAt < c) firstLeadAt.set(l.accountId, l.createdAt); }
  const payers = new Set(acq.filter((a) => a.at >= (firstLeadAt.get(a.accountId!) ?? a.at)).map((a) => a.accountId!));
  let net = 0;
  for (const e of cashLedger(ds)) {
    if (!e.accountId || !payers.has(e.accountId)) continue;
    if (offerCode && e.offerCode !== offerCode) continue;
    if (e.at > now) continue;
    net += e.amountCents;
  }
  return {
    leads, qualified: leads.filter((l) => l.qualification === "qualified").length, qualifiedAttended: q.qualifiedAttended, attended: q.attended,
    newPayers: payers.size, netCashCents: net, attendanceCoverage: q.attendanceCoverage, qualificationCoverage: q.qualificationCoverage,
  };
}

export function leadsInRange(ds: Dataset, range: { start: string; end: string }, offerCode?: string | null) {
  return ds.leads.filter((l) => inRange(l.createdAt, range, ds.timezone) && (!offerCode || offerCodeOf(ds, l.offerId) === offerCode));
}

const leadAdId = (ds: Dataset, l: Lead) => l.adId ?? (l.adNativeId ? idx(ds).adByNative.get(l.adNativeId)?.id ?? null : null);

export interface MetaNode {
  level: "campaign" | "ad_set" | "ad"; id: string; nativeId: string; name: string; parentId: string | null;
  meta: { audience?: string | null; temperature?: string; channel?: string; hook?: string | null; angle?: string | null; creative?: string | null; format?: string | null; offer?: string | null; objective?: string | null };
  delivery: DeliveryTotals; outcomes: Outcomes;
}

/** Campaign → ad set → ad tree with Meta-reported delivery and CRM/payment cohort outcomes side by side. */
export function metaTree(ds: Dataset, range: { start: string; end: string }, now: Date, offerCode?: string | null): MetaNode[] {
  const I = idx(ds);
  const leads = leadsInRange(ds, range, offerCode);
  const leadsByAd = new Map<string, Lead[]>();
  for (const l of leads) { const a = leadAdId(ds, l); if (a) leadsByAd.set(a, [...(leadsByAd.get(a) ?? []), l]); }
  const nodes: MetaNode[] = [];
  const offerId = offerCode ? I.offerByCode.get(offerCode as never)?.id : undefined;
  for (const c of ds.campaigns) {
    if (offerId && c.offerId && c.offerId !== offerId) continue;
    const sets = ds.adSets.filter((s) => s.campaignId === c.id);
    const adsOfC = ds.ads.filter((a) => sets.some((s) => s.id === a.adSetId));
    const adIds = new Set(adsOfC.map((a) => a.id));
    nodes.push({
      level: "campaign", id: c.id, nativeId: c.nativeId, name: c.name, parentId: null, meta: { objective: c.objective, offer: offerCodeOf(ds, c.offerId) },
      delivery: delivery(ds, range, (id) => adIds.has(id), { level: "campaign", nativeId: c.nativeId }),
      outcomes: cohortOutcomes(ds, adsOfC.flatMap((a) => leadsByAd.get(a.id) ?? []), now, offerCode),
    });
    for (const s of sets) {
      const ads = ds.ads.filter((a) => a.adSetId === s.id);
      const ids = new Set(ads.map((a) => a.id));
      nodes.push({
        level: "ad_set", id: s.id, nativeId: s.nativeId, name: s.name, parentId: c.id,
        meta: { audience: s.audience, temperature: s.targetingTemperature, channel: s.channelCode },
        delivery: delivery(ds, range, (id) => ids.has(id), { level: "ad_set", nativeId: s.nativeId }),
        outcomes: cohortOutcomes(ds, ads.flatMap((a) => leadsByAd.get(a.id) ?? []), now, offerCode),
      });
      for (const a of ads) nodes.push({
        level: "ad", id: a.id, nativeId: a.nativeId, name: a.name, parentId: s.id,
        meta: { hook: a.hook, angle: a.angle, creative: a.creativeName, format: a.creativeFormat, offer: a.offerCode, audience: s.audience, temperature: s.targetingTemperature },
        delivery: delivery(ds, range, (id) => id === a.id, { level: "ad", nativeId: a.nativeId }),
        outcomes: cohortOutcomes(ds, leadsByAd.get(a.id) ?? [], now, offerCode),
      });
    }
  }
  return nodes;
}

export function spendByChannel(ds: Dataset, range: { start: string; end: string }, offerCode?: string | null): Map<string, number> {
  const m = new Map<string, number>();
  const I = idx(ds);
  const offerId = offerCode ? I.offerByCode.get(offerCode as never)?.id : undefined;
  for (const r of ds.adDaily) {
    if (!dateInRange(r.date, range)) continue;
    if (offerId) { const cid = adCampaignId(ds, r.adId); const c = cid ? I.campaignById.get(cid) : undefined; if (c?.offerId && c.offerId !== offerId) continue; }
    const ch = adChannel(ds, r.adId) ?? "meta_other";
    m.set(ch, (m.get(ch) ?? 0) + r.spendCents);
  }
  return m;
}

export interface ChannelRow {
  channel: string; spendCents: number; qualifiedLeads: number; attendedCalls: number; newCustomers: number; refundsCents: number; netCashCents: number;
}

/**
 * Channel table (activity in range):
 *  spend: ad spend dated in range · qualified leads: leads qualified in range by lead source channel ·
 *  attended calls: calls held in range by the lead's source channel · new customers / refunds / net cash: credited under the chosen model.
 */
export function channelTable(ds: Dataset, range: { start: string; end: string }, model: AttributionModel, lookback: number, offerCode?: string | null): ChannelRow[] {
  const rows = new Map<string, ChannelRow>();
  const row = (c: string) => { let r = rows.get(c); if (!r) { r = { channel: c, spendCents: 0, qualifiedLeads: 0, attendedCalls: 0, newCustomers: 0, refundsCents: 0, netCashCents: 0 }; rows.set(c, r); } return r; };
  for (const [c, v] of spendByChannel(ds, range, offerCode)) row(c).spendCents += v;
  for (const l of ds.leads) {
    if (offerCode && offerCodeOf(ds, l.offerId) !== offerCode) continue;
    if (l.qualification === "qualified" && inRange(l.qualifiedAt ?? l.createdAt, range, ds.timezone)) row(leadChannel(ds, l)).qualifiedLeads++;
  }
  const I = idx(ds);
  for (const a of ds.appointments) {
    if (a.status !== "scheduled" || a.outcome !== "attended" || !inRange(a.scheduledStart, range, ds.timezone)) continue;
    const deal = a.dealId ? I.dealById.get(a.dealId) : undefined;
    if (offerCode && deal && offerCodeOf(ds, deal.offerId) !== offerCode) continue;
    const lead = a.leadId ? I.leadById.get(a.leadId) : deal?.leadId ? I.leadById.get(deal.leadId) : undefined;
    row(lead ? leadChannel(ds, lead) : "unknown").attendedCalls++;
  }
  for (const a of creditedAcquisitions(ds, range, offerCode ?? null, model, lookback)) row(a.credit.channelCode).newCustomers++;
  for (const { entry, credit } of creditedCash(ds, range, offerCode ?? null, model, lookback)) {
    const r = row(credit.channelCode);
    r.netCashCents += entry.amountCents;
    if (entry.kind === "refund") r.refundsCents += -entry.amountCents;
  }
  const order = new Map(ds.channels.map((c) => [c.code, c.sort]));
  return [...rows.values()].sort((a, b) => (order.get(a.channel) ?? 50) - (order.get(b.channel) ?? 50));
}

/** Paid-media CAC: allocated ad spend / distinct first-time paying customers credited to paid channels. */
export function paidCac(ds: Dataset, range: { start: string; end: string }, model: AttributionModel, lookback: number, offerCode?: string | null) {
  const spend = [...spendByChannel(ds, range, offerCode).values()].reduce((a, b) => a + b, 0);
  const acq = creditedAcquisitions(ds, range, offerCode ?? null, model, lookback);
  const paid = acq.filter((a) => a.credit.channelCode.startsWith("meta_"));
  return { spendCents: spend, customers: paid, allCustomers: acq, matched: acq.filter((a) => a.credit.matched).length };
}
