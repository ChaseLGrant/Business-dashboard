// Attribution: exactly one model is applied to any total. Credit is "attributed", never "incremental".
//  first_touch      — first known acquisition touch for the account (may be Direct)
//  last_non_direct  — last non-direct touch before conversion inside the configurable lookback
//  self_reported    — "How did you hear about us?" answer
// Anything without a match is credited to Unknown so channel totals always reconcile to total cash.
import type { AttributionModel, Dataset } from "../types";
import { channelFromSelfReport, channelFromUtm } from "../channels";
import { adCampaignId, adChannel, idx } from "./index-cache";
import { acquisitions, type Acquisition } from "./customers";
import { cashLedger } from "./money";
import { inRange } from "../time";

export interface Touch {
  id: string; accountId: string; at: Date; channelCode: string; isDirect: boolean; adId: string | null; linkCode: string | null;
  kind: string; origin: "touchpoint" | "lead" | "signup";
}

const touchCache = new WeakMap<Dataset, Map<string, Touch[]>>();

export function touchesByAccount(ds: Dataset): Map<string, Touch[]> {
  const hit = touchCache.get(ds);
  if (hit) return hit;
  const m = new Map<string, Touch[]>();
  const add = (t: Touch) => { const a = m.get(t.accountId) ?? []; a.push(t); m.set(t.accountId, a); };
  for (const t of ds.touchpoints) {
    if (!t.accountId) continue;
    add({ id: t.id, accountId: t.accountId, at: t.occurredAt, channelCode: t.channelCode, isDirect: t.isDirect || t.channelCode === "direct",
      adId: t.adId, linkCode: t.linkCode, kind: t.kind, origin: "touchpoint" });
  }
  for (const l of ds.leads) {
    if (!l.accountId) continue;
    const ch = leadChannel(ds, l);
    if (ch === "unknown") continue;
    const adId = l.adId ?? (l.adNativeId ? idx(ds).adByNative.get(l.adNativeId)?.id ?? null : null);
    add({ id: `lead:${l.id}`, accountId: l.accountId, at: l.createdAt, channelCode: ch, isDirect: ch === "direct", adId,
      linkCode: l.firstLinkCode, kind: l.sourceSystem === "meta_instant_form" ? "instant_form" : "form_submit", origin: "lead" });
  }
  for (const s of ds.freeSignups) {
    if (!s.accountId) continue;
    const ch = s.utmSource || s.utmMedium ? channelFromUtm(s.utmSource, s.utmMedium) : s.source.startsWith("telegram") ? "telegram" : "unknown";
    if (ch === "unknown") continue;
    add({ id: `signup:${s.id}`, accountId: s.accountId, at: s.signedUpAt, channelCode: ch, isDirect: ch === "direct", adId: null,
      linkCode: s.linkCode, kind: "free_signup", origin: "signup" });
  }
  for (const arr of m.values()) arr.sort((a, b) => a.at.getTime() - b.at.getTime());
  touchCache.set(ds, m);
  return m;
}

/** Acquisition channel of a lead from its own source fields (not the self-report). */
export function leadChannel(ds: Dataset, l: { adId: string | null; adNativeId: string | null; firstUtmSource: string | null; firstUtmMedium: string | null; sourceSystem: string }): string {
  const adId = l.adId ?? (l.adNativeId ? idx(ds).adByNative.get(l.adNativeId)?.id ?? null : null);
  if (adId) return adChannel(ds, adId) ?? "meta_other";
  if (l.sourceSystem === "meta_instant_form") return "meta_other";
  if (l.firstUtmSource || l.firstUtmMedium) return channelFromUtm(l.firstUtmSource, l.firstUtmMedium);
  if (l.sourceSystem === "telegram") return "telegram";
  return "unknown";
}

export interface Credit { channelCode: string; adId: string | null; campaignId: string | null; touchId: string | null; matched: boolean }
const UNKNOWN: Credit = { channelCode: "unknown", adId: null, campaignId: null, touchId: null, matched: false };

export function attribute(ds: Dataset, accountId: string | null, at: Date, model: AttributionModel, lookbackDays: number): Credit {
  if (!accountId) return UNKNOWN;
  if (model === "self_reported") {
    const leads = (idx(ds).leadsByAccount.get(accountId) ?? []).filter((l) => l.selfReportedSource && l.createdAt <= at)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    if (!leads.length) return UNKNOWN;
    const ch = channelFromSelfReport(leads[0].selfReportedSource);
    return ch === "unknown" ? UNKNOWN : { channelCode: ch, adId: null, campaignId: null, touchId: `lead:${leads[0].id}`, matched: true };
  }
  const ts = (touchesByAccount(ds).get(accountId) ?? []).filter((t) => t.at <= at);
  if (!ts.length) return UNKNOWN;
  let t;
  if (model === "first_touch") t = ts[0];
  else {
    const from = at.getTime() - lookbackDays * 86400000;
    const win = ts.filter((x) => x.at.getTime() >= from);
    t = [...win].reverse().find((x) => !x.isDirect) ?? [...win].reverse()[0];
    if (!t) return UNKNOWN;
  }
  return { channelCode: t.channelCode, adId: t.adId, campaignId: adCampaignId(ds, t.adId), touchId: t.id, matched: true };
}

export interface AttributedAcquisition extends Acquisition { credit: Credit }

export function creditedAcquisitions(ds: Dataset, range: { start: string; end: string }, offerCode: string | null, model: AttributionModel, lookback: number): AttributedAcquisition[] {
  const a = acquisitions(ds);
  const base = offerCode ? a.byOffer.filter((x) => x.offerCode === offerCode) : [...a.byBusiness.values()];
  return base.filter((x) => inRange(x.at, range, ds.timezone)).map((x) => ({ ...x, credit: attribute(ds, x.accountId, x.at, model, lookback) }));
}

/** Net cash in range, credited to the channel/campaign of the account's acquisition into that offer. */
export function creditedCash(ds: Dataset, range: { start: string; end: string }, offerCode: string | null, model: AttributionModel, lookback: number) {
  const acq = acquisitions(ds).byOffer;
  const firstByAccOffer = new Map<string, Acquisition>();
  for (const x of acq) firstByAccOffer.set(`${x.accountId}|${x.offerCode}`, x);
  const out: { entry: ReturnType<typeof cashLedger>[number]; credit: Credit }[] = [];
  const memo = new Map<string, Credit>();
  for (const e of cashLedger(ds)) {
    if (offerCode && e.offerCode !== offerCode) continue;
    if (!inRange(e.at, range, ds.timezone)) continue;
    const key = `${e.accountId}|${e.offerCode}`;
    let c = memo.get(key);
    if (!c) {
      const first = e.accountId ? firstByAccOffer.get(key) : undefined;
      c = first ? attribute(ds, e.accountId, first.at, model, lookback) : e.accountId ? attribute(ds, e.accountId, e.at, model, lookback) : UNKNOWN;
      memo.set(key, c);
    }
    out.push({ entry: e, credit: c });
  }
  return out;
}
