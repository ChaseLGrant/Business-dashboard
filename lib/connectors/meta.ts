// Meta Marketing API (Insights) + Lead Ads retrieval. Two separate inputs:
//  1) ad-level daily insights   GET /act_{id}/insights?level=ad&time_increment=1   (needs ads_read)
//  2) Instant Form leads        GET /{form_id}/leads                               (needs leads_retrieval + page access)
// Docs: https://developers.facebook.com/docs/marketing-api/insights , https://developers.facebook.com/docs/marketing-api/guides/lead-ads/retrieving
import type { Tx } from "../db";
import { runImport } from "../import/run";
import { getJson } from "./http";
import type { Row } from "../import/kinds";

const ver = () => process.env.META_API_VERSION || "v26.0";
const gurl = (path: string, params: Record<string, string>) => `https://graph.facebook.com/${ver()}/${path}?${new URLSearchParams(params)}`;

async function paged(url: string): Promise<any[]> {
  const out: any[] = [];
  let next: string | undefined = url;
  for (let i = 0; next && i < 500; i++) {
    const r: { data: any[]; paging?: { next?: string } } = await getJson(next);
    out.push(...r.data);
    next = r.paging?.next;
  }
  return out;
}

const LEAD_ACTIONS = ["lead", "onsite_conversion.lead_grouped", "offsite_conversion.fb_pixel_lead"];

export function insightToRow(x: any): Row {
  const leads = (x.actions ?? []).filter((a: any) => LEAD_ACTIONS.includes(a.action_type)).reduce((m: number, a: any) => Math.max(m, Number(a.value)), 0);
  const res = x.results?.[0];
  return {
    date: x.date_start, campaign_id: x.campaign_id, campaign_name: x.campaign_name, adset_id: x.adset_id, adset_name: x.adset_name, ad_id: x.ad_id, ad_name: x.ad_name,
    spend: Math.round(Number(x.spend ?? 0) * 100), impressions: Number(x.impressions ?? 0), reach: x.reach != null ? Number(x.reach) : null,
    link_clicks: Number(x.inline_link_clicks ?? 0), landing_page_views: null, leads, results: res?.values?.[0]?.value != null ? Number(res.values[0].value) : null,
    result_type: res?.indicator ?? null, attribution_setting: x.attribution_setting ?? null, objective: x.objective ?? null,
  };
}

export async function syncMetaAds(tx: Tx, businessId: string, range: { start: string; end: string }) {
  const token = process.env.META_ACCESS_TOKEN; const acct = process.env.META_AD_ACCOUNT_ID;
  if (!token || !acct) throw new Error("META_ACCESS_TOKEN and META_AD_ACCOUNT_ID are required");
  const rows = await paged(gurl(`act_${acct.replace(/^act_/, "")}/insights`, {
    access_token: token, level: "ad", time_increment: "1", time_range: JSON.stringify({ since: range.start, until: range.end }), limit: "500",
    fields: "campaign_id,campaign_name,adset_id,adset_name,ad_id,ad_name,objective,spend,impressions,reach,inline_link_clicks,actions,results,attribution_setting",
  }));
  const daily = await runImport(tx, businessId, "sync", "meta_ads_daily", { rows: rows.map(insightToRow), method: "api", rangeStart: range.start, rangeEnd: range.end });
  // Period reach at campaign level for exactly this range (supported grain)
  const reach = await paged(gurl(`act_${acct.replace(/^act_/, "")}/insights`, { access_token: token, level: "campaign", time_range: JSON.stringify({ since: range.start, until: range.end }), fields: "campaign_id,reach,impressions,frequency", limit: "500" }));
  const period = await runImport(tx, businessId, "sync", "meta_period_reach", { method: "api", rows: reach.map((r) => ({ level: "campaign", native_id: r.campaign_id, date_start: range.start, date_stop: range.end,
    reach: Number(r.reach), impressions: Number(r.impressions), frequency: Number(r.frequency) })) });
  return [daily, period];
}

export function leadToRow(l: any): Row {
  const f: Record<string, string> = {};
  for (const fd of l.field_data ?? []) f[fd.name] = Array.isArray(fd.values) ? fd.values[0] : fd.values;
  const pick = (...ks: string[]) => ks.map((k) => f[k]).find((v) => v != null && v !== "") ?? null;
  const q = pick("are_you_qualified", "qualified");
  return {
    lead_id: l.id, created_time: new Date(l.created_time), form_id: l.form_id ?? null, ad_id: l.ad_id ?? null, ad_name: l.ad_name ?? null, adset_id: l.adset_id ?? null,
    adset_name: l.adset_name ?? null, campaign_id: l.campaign_id ?? null, campaign_name: l.campaign_name ?? null, is_organic: l.is_organic ?? null, offer: null,
    parent_name: pick("full_name", "parent_name", "first_name"), email: pick("email"), phone: pick("phone_number", "phone"), athlete_name: pick("athlete_name", "athlete's_name"),
    grad_year: pick("grad_year", "graduation_year") ? Number(pick("grad_year", "graduation_year")) || null : null, sport: pick("sport"),
    how_heard: pick("how_did_you_hear_about_us?", "how_did_you_hear_about_us"), qualification: q ? (/^y/i.test(q) ? "qualified" : null) : null,
  };
}

export async function syncMetaLeads(tx: Tx, businessId: string, range: { start: string; end: string }) {
  const token = process.env.META_PAGE_ACCESS_TOKEN; const page = process.env.META_PAGE_ID;
  if (!token || !page) throw new Error("META_PAGE_ACCESS_TOKEN and META_PAGE_ID are required");
  const forms = (process.env.META_LEAD_FORM_IDS?.split(",").map((s) => s.trim()).filter(Boolean)) ??
    (await paged(gurl(`${page}/leadgen_forms`, { access_token: token, fields: "id,name", limit: "100" }))).map((f) => f.id);
  const since = Math.floor(Date.parse(range.start + "T00:00:00Z") / 1000) - 86400;
  const all: any[] = [];
  for (const form of forms) {
    const leads = await paged(gurl(`${form}/leads`, { access_token: token, limit: "500",
      fields: "id,created_time,ad_id,ad_name,adset_id,adset_name,campaign_id,campaign_name,form_id,is_organic,field_data",
      filtering: JSON.stringify([{ field: "time_created", operator: "GREATER_THAN", value: since }]) }));
    all.push(...leads.map((l) => ({ ...l, form_id: l.form_id ?? form })));
  }
  return [await runImport(tx, businessId, "sync", "meta_leads", { rows: all.map(leadToRow), method: "api", rangeStart: range.start, rangeEnd: range.end })];
}
