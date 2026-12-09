// Connector registry: what each source needs, how it refreshes, and its fallback.
// A connector counts as "live" only after a sync actually succeeded; missing credentials = "awaiting setup".
import type { Tx } from "../db";
import { syncStripe } from "./stripe";
import { syncMetaAds, syncMetaLeads } from "./meta";
import { syncCalendly, syncGa4, syncSearchConsole, syncMailerLite, syncTelegram } from "./others";

export interface ConnectorDef {
  source: string; label: string; env: string[]; refresh: string; fallback: string; testedLive: boolean;
  run?: (tx: Tx, businessId: string, range: { start: string; end: string }, today: string) => Promise<unknown>;
}

export const CONNECTORS: ConnectorDef[] = [
  { source: "meta_ads", label: "Meta Ads daily insights", env: ["META_ACCESS_TOKEN", "META_AD_ACCOUNT_ID"], refresh: "Every 6 hours; re-pulls the last 7 days (Meta restates recent days)",
    fallback: "Ads Manager CSV export (meta_ads_daily template)", testedLive: false, run: (tx, b, r) => syncMetaAds(tx, b, r) },
  { source: "meta_leads", label: "Meta Instant Form leads", env: ["META_PAGE_ACCESS_TOKEN", "META_PAGE_ID"], refresh: "Hourly (leads are only retrievable for 90 days — keep this running)",
    fallback: "Forms Library CSV download (meta_leads template)", testedLive: false, run: (tx, b, r) => syncMetaLeads(tx, b, r) },
  { source: "typeform", label: "Typeform applications", env: [], refresh: "CSV or sheet export when you review applications",
    fallback: "applications template (also covers a Google Sheet lead list)", testedLive: false },
  { source: "calendly", label: "Calendly bookings", env: ["CALENDLY_TOKEN"], refresh: "Hourly; webhooks optional", fallback: "calendly template (Calendly → Scheduled events → Export)", testedLive: false,
    run: (tx, b, r) => syncCalendly(tx, b, r) },
  { source: "stripe", label: "Stripe", env: ["STRIPE_SECRET_KEY"], refresh: "Webhooks in near-real time + nightly 35-day backfill", fallback: "Stripe Dashboard CSV exports (payments, refunds, disputes, subscriptions)",
    testedLive: false, run: (tx, b, r) => syncStripe(tx, b, r) },
  { source: "ga4", label: "Google Analytics 4", env: ["GOOGLE_SERVICE_ACCOUNT_JSON", "GA4_PROPERTY_ID"], refresh: "Daily (GA4 data settles within ~48h; re-pulls last 3 days)",
    fallback: "GA4 Explore → export CSV (ga4_daily template)", testedLive: false, run: (tx, b, r) => syncGa4(tx, b, r) },
  { source: "search_console", label: "Search Console", env: ["GOOGLE_SERVICE_ACCOUNT_JSON", "SEARCH_CONSOLE_SITE"], refresh: "Daily (data lags ~2–3 days)",
    fallback: "Performance report export (search_console template)", testedLive: false, run: (tx, b, r) => syncSearchConsole(tx, b, r) },
  { source: "mailerlite", label: "MailerLite campaigns", env: ["MAILERLITE_API_KEY"], refresh: "Daily", fallback: "Campaign report CSV (content_daily template) + subscriber click export (touchpoints)",
    testedLive: false, run: (tx, b, r) => syncMailerLite(tx, b, r) },
  { source: "telegram", label: "Telegram member count", env: ["TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID"], refresh: "Daily snapshot", fallback: "Type the member count into the telegram template",
    testedLive: false, run: (tx, b, r, today) => syncTelegram(tx, b, r, today) },
  { source: "social", label: "Organic social insights", env: [], refresh: "Weekly CSV", fallback: "content_daily template from each platform's insights export", testedLive: false },
  { source: "sms", label: "SMS", env: [], refresh: "Weekly CSV", fallback: "content_daily (kind=sms) + touchpoints for identifiable clicks", testedLive: false },
  { source: "offline", label: "Offline payments", env: [], refresh: "When received", fallback: "offline_payments template or the Add payment form", testedLive: false },
];

export const connectorConfigured = (c: ConnectorDef) => c.env.length > 0 && c.env.every((k) => !!process.env[k]);
