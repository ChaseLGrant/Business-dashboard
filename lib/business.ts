// Creates a business with exactly two offers, their plans, editable funnel stages and decision settings.
import type { Tx } from "./db";
import { DEFAULT_STAGES } from "./metrics/funnel";

export const SOURCES = [
  { key: "meta_ads", label: "Meta Ads Manager — daily ad performance", priority: 1 },
  { key: "meta_leads", label: "Meta Instant Form leads", priority: 2 },
  { key: "typeform", label: "Typeform / lead sheet applications", priority: 3 },
  { key: "crm", label: "Outcome sheet / built-in pipeline", priority: 4 },
  { key: "calendly", label: "Calendly bookings", priority: 5 },
  { key: "stripe", label: "Stripe payments, refunds, disputes, subscriptions", priority: 6 },
  { key: "offline", label: "Offline payments", priority: 7 },
  { key: "ga4", label: "Google Analytics 4", priority: 8 },
  { key: "search_console", label: "Google Search Console", priority: 9 },
  { key: "mailerlite", label: "MailerLite email", priority: 10 },
  { key: "sms", label: "SMS", priority: 11 },
  { key: "social", label: "Organic social insights", priority: 12 },
  { key: "telegram", label: "Telegram (aggregate member count)", priority: 13 },
  { key: "signups", label: "Identifiable free signups", priority: 14 },
  { key: "touchpoints", label: "Referrals & outreach touchpoints", priority: 15 },
  { key: "costs", label: "Costs (fulfillment, overhead)", priority: 16 },
];

export async function createBusiness(tx: Tx, name: string, isDemo: boolean, ownerUserId?: string): Promise<string> {
  const [biz] = await tx`insert into businesses (name, is_demo) values (${name}, ${isDemo}) returning id`;
  const b = biz.id as string;
  if (ownerUserId) await tx`insert into memberships (user_id, business_id, role) values (${ownerUserId}, ${b}, 'owner')`;
  await tx`insert into app_settings (business_id) values (${b})`;
  const offerIds: Record<string, string> = {};
  for (const [code, oname] of [["placement", "All-In Placement"], ["plus", "Recruiting Insider Plus"]] as const) {
    const [o] = await tx`insert into offers (business_id, code, name) values (${b}, ${code}, ${oname}) returning id`;
    offerIds[code] = o.id as string;
    let i = 1;
    for (const s of DEFAULT_STAGES[code]) {
      await tx`insert into funnel_stages (business_id, offer_id, code, name, ordinal, stall_after_days) values (${b}, ${o.id as string}, ${s.code}, ${s.name}, ${i++}, ${s.stall})`;
    }
    await tx`insert into decision_settings (business_id, offer_id, primary_metric, maturity_days)
             values (${b}, ${o.id as string}, ${code === "placement" ? "cost_per_qualified_attended_call" : "cost_per_first_payer"}, ${code === "placement" ? 90 : 60})`;
  }
  await tx`insert into plans (business_id, offer_id, code, name, price_cents, interval_months, default_renewal_mode) values
    (${b}, ${offerIds.placement}, 'placement_standard', 'All-In Placement agreement ($6,000: $3,000 upfront + $3,000 at commitment)', 600000, null, null),
    (${b}, ${offerIds.plus}, 'plus_monthly', 'Insider Plus — monthly ($20/month)', 2000, 1, 'auto'),
    (${b}, ${offerIds.plus}, 'plus_six_month', 'Insider Plus — six-month ($79 per term, upfront)', 7900, 6, 'unknown')`;
  for (const s of SOURCES) await tx`insert into source_connections (business_id, source) values (${b}, ${s.key}) on conflict do nothing`;
  return b;
}
