// Calendly, GA4, Search Console, MailerLite and Telegram connectors.
import { createSign } from "node:crypto";
import type { Tx } from "../db";
import { runImport } from "../import/run";
import { getJson } from "./http";
import type { Row } from "../import/kinds";

// ---------------------------------------------------------------- Calendly (API v2, personal access token)
// Docs: https://developer.calendly.com/api-docs  — scheduled_events + invitees; invitee.no_show marks no-shows.
export function inviteeToRow(ev: any, inv: any): Row {
  const uuid = (u: string | null | undefined) => (u ? u.split("/").pop()! : null);
  return {
    invitee_id: uuid(inv.uri), event_type: ev.name ?? null, booked_at: new Date(inv.created_at), start_time: new Date(ev.start_time),
    status: inv.status === "canceled" ? (inv.rescheduled ? "rescheduled" : "canceled") : "active", canceled_at: inv.cancellation?.created_at ? new Date(inv.cancellation.created_at) : null,
    rescheduled_to: uuid(inv.new_invitee), old_invitee: uuid(inv.old_invitee), email: inv.email ?? null, name: inv.name ?? null,
    lead_ref: inv.tracking?.utm_content ?? inv.tracking?.salesforce_uuid ?? null, no_show: inv.no_show ? true : null, outcome: null, qualified: null, recorded_by: inv.no_show ? "calendly" : null,
  };
}

export async function syncCalendly(tx: Tx, businessId: string, range: { start: string; end: string }) {
  const token = process.env.CALENDLY_TOKEN;
  if (!token) throw new Error("CALENDLY_TOKEN is not set");
  const h = { headers: { Authorization: `Bearer ${token}` } };
  const me = await getJson<any>("https://api.calendly.com/users/me", h);
  const org = me.resource.current_organization;
  const events: any[] = [];
  let url: string | null = `https://api.calendly.com/scheduled_events?${new URLSearchParams({ organization: org, min_start_time: range.start + "T00:00:00Z", max_start_time: range.end + "T23:59:59Z", count: "100" })}`;
  while (url) { const r: any = await getJson(url, h); events.push(...r.collection); url = r.pagination?.next_page ?? null; }
  const rows: Row[] = [];
  for (const ev of events) {
    let iu: string | null = `${ev.uri}/invitees?count=100`;
    while (iu) { const r: any = await getJson(iu, h); for (const inv of r.collection) rows.push(inviteeToRow(ev, inv)); iu = r.pagination?.next_page ?? null; }
  }
  // old invitees first so reschedule links resolve deterministically
  rows.sort((a, b) => (a.booked_at as Date).getTime() - (b.booked_at as Date).getTime());
  return [await runImport(tx, businessId, "sync", "calendly", { rows, method: "api", rangeStart: range.start, rangeEnd: range.end })];
}

// ---------------------------------------------------------------- Google (service account → OAuth access token)
async function googleToken(scope: string): Promise<string> {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new Error("GOOGLE_SERVICE_ACCOUNT_JSON is not set");
  const sa = JSON.parse(raw.trim().startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8"));
  const now = Math.floor(Date.now() / 1000);
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const unsigned = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({ iss: sa.client_email, scope, aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 })}`;
  const sig = createSign("RSA-SHA256").update(unsigned).sign(sa.private_key).toString("base64url");
  const r = await getJson<any>("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${sig}` }) });
  return r.access_token;
}

// GA4 Data API runReport — https://developers.google.com/analytics/devguides/reporting/data/v1
export async function syncGa4(tx: Tx, businessId: string, range: { start: string; end: string }) {
  const prop = process.env.GA4_PROPERTY_ID;
  if (!prop) throw new Error("GA4_PROPERTY_ID is not set");
  const token = await googleToken("https://www.googleapis.com/auth/analytics.readonly");
  const rows: Row[] = [];
  for (let offset = 0; offset < 500000; offset += 10000) {
    const r = await getJson<any>(`https://analyticsdata.googleapis.com/v1beta/properties/${prop}:runReport`, {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ dateRanges: [{ startDate: range.start, endDate: range.end }], limit: 10000, offset,
        dimensions: ["date", "sessionSource", "sessionMedium", "sessionCampaignName", "sessionManualAdContent", "landingPage"].map((name) => ({ name })),
        metrics: ["sessions", "totalUsers", "engagedSessions", "keyEvents"].map((name) => ({ name })) }),
    });
    for (const x of r.rows ?? []) {
      const d = x.dimensionValues.map((v: any) => v.value); const m = x.metricValues.map((v: any) => Number(v.value));
      rows.push({ date: `${d[0].slice(0, 4)}-${d[0].slice(4, 6)}-${d[0].slice(6, 8)}`, source: d[1], medium: d[2], campaign: d[3], content: d[4], landing_page: d[5],
        sessions: m[0], users: m[1], engaged: m[2], key_events: m[3] });
    }
    if (!r.rows || r.rows.length < 10000) break;
  }
  return [await runImport(tx, businessId, "sync", "ga4_daily", { rows, method: "api", rangeStart: range.start, rangeEnd: range.end })];
}

// Search Console searchAnalytics.query — https://developers.google.com/webmaster-tools/v1/searchanalytics/query
export async function syncSearchConsole(tx: Tx, businessId: string, range: { start: string; end: string }) {
  const site = process.env.SEARCH_CONSOLE_SITE;
  if (!site) throw new Error("SEARCH_CONSOLE_SITE is not set");
  const token = await googleToken("https://www.googleapis.com/auth/webmasters.readonly");
  const rows: Row[] = [];
  for (let startRow = 0; startRow < 100000; startRow += 25000) {
    const r = await getJson<any>(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(site)}/searchAnalytics/query`, {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ startDate: range.start, endDate: range.end, dimensions: ["date", "query", "page"], rowLimit: 25000, startRow }),
    });
    for (const x of r.rows ?? []) rows.push({ date: x.keys[0], query: x.keys[1], page: x.keys[2], clicks: x.clicks, impressions: x.impressions, position: x.position });
    if (!r.rows || r.rows.length < 25000) break;
  }
  return [await runImport(tx, businessId, "sync", "search_console", { rows, method: "api", rangeStart: range.start, rangeEnd: range.end })];
}

// ---------------------------------------------------------------- MailerLite campaigns — https://developers.mailerlite.com/docs/campaigns
export async function syncMailerLite(tx: Tx, businessId: string, range: { start: string; end: string }) {
  const key = process.env.MAILERLITE_API_KEY;
  if (!key) throw new Error("MAILERLITE_API_KEY is not set");
  const h = { headers: { Authorization: `Bearer ${key}`, Accept: "application/json" } };
  const rows: Row[] = [];
  for (let page = 1; page < 50; page++) {
    const r = await getJson<any>(`https://connect.mailerlite.com/api/campaigns?filter[status]=sent&limit=100&page=${page}`, h);
    for (const c of r.data ?? []) {
      const sent = c.scheduled_for ?? c.finished_at ?? c.created_at; if (!sent) continue;
      const day = String(sent).slice(0, 10);
      if (day < range.start || day > range.end) continue;
      const st = c.stats ?? {};
      rows.push({ platform: "mailerlite", content_id: String(c.id), kind: "email", title: c.name, published_at: new Date(sent), link_code: null, date: day,
        impressions: st.sent ?? null, reach: st.sent ?? null, engagements: null, clicks: st.unique_clicks_count ?? st.clicks_count ?? null, opens: st.unique_opens_count ?? st.opens_count ?? null });
    }
    if (!r.links?.next) break;
  }
  return [await runImport(tx, businessId, "sync", "content_daily", { rows, method: "api", rangeStart: range.start, rangeEnd: range.end })];
}

// ---------------------------------------------------------------- Telegram Bot API getChatMemberCount (aggregate only)
export async function syncTelegram(tx: Tx, businessId: string, _range: { start: string; end: string }, today: string) {
  const token = process.env.TELEGRAM_BOT_TOKEN; const chat = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chat) throw new Error("TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID are required");
  const r = await getJson<any>(`https://api.telegram.org/bot${token}/getChatMemberCount?chat_id=${encodeURIComponent(chat)}`);
  return [await runImport(tx, businessId, "sync", "telegram_daily", { rows: [{ date: today, member_count: r.result, channel_name: "Recruiting Insider" }], method: "api" })];
}
