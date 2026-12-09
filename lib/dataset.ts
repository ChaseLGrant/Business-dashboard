// Loads one business's facts for the metric engine. Volumes for a solo business are small
// (thousands of rows), so metrics are computed in TypeScript from these rows — one tested code path.
import type { Tx } from "./db";
import type { Dataset } from "./types";

export async function loadDataset(tx: Tx, businessId: string): Promise<Dataset> {
  const b = businessId;
  const [biz] = await tx`select id, is_demo, timezone from businesses where id = ${b}`;
  if (!biz) throw new Error("Business not found or not accessible");
  const q = async (table: string, cols = "*") => (await tx.unsafe(`select ${cols} from ${table} where business_id = $1`, [b])) as unknown as never[];
  const [settings] = await tx`select attribution_model, lookback_days, trial_conversion_window_days, overhead_monthly_cents from app_settings where business_id = ${b}`;
  const r = await Promise.all([
    q("offers"), q("plans"), q("funnel_stages"), q("goals"), q("decision_settings"), tx`select * from channels order by sort`, q("campaigns"), q("ad_sets"), q("ads"),
    q("ad_daily"), q("ad_period_reach"), q("accounts"), q("people", "id, account_id, role, full_name, email_norm"), q("touchpoints"), q("leads"), q("free_signups"), q("deals"),
    q("stage_events"), q("appointments"), q("agreements"), q("installments"), q("subscriptions"), q("subscription_events"), q("payments"), q("refunds"), q("disputes"),
    q("refund_requests"), q("costs"), q("tracking_links"), q("content_items"), q("content_daily"), q("web_daily"), q("telegram_daily"), q("source_connections"),
    tx`select * from match_reviews where business_id = ${b} and status = 'open'`,
  ]);
  const [offers, plans, stages, goals, decisionSettings, channels, campaigns, adSets, ads, adDaily, adPeriodReach, accounts, people, touchpoints, leads, freeSignups, deals,
    stageEvents, appointments, agreements, installments, subscriptions, subscriptionEvents, payments, refunds, disputes, refundRequests, costs, trackingLinks, contentItems,
    contentDaily, webDaily, telegramDaily, sourceConnections, matchReviews] = r as never[][];
  return {
    businessId: b, isDemo: biz.isDemo as boolean, timezone: biz.timezone as string,
    settings: {
      attributionModel: (settings?.attributionModel as never) ?? "first_touch", lookbackDays: (settings?.lookbackDays as number) ?? 30,
      trialConversionWindowDays: (settings?.trialConversionWindowDays as number) ?? 14, overheadMonthlyCents: (settings?.overheadMonthlyCents as number) ?? null,
    },
    offers, plans, stages, goals, decisionSettings, channels, campaigns, adSets, ads, adDaily, adPeriodReach, accounts, people, touchpoints, leads, freeSignups, deals,
    stageEvents, appointments, agreements, installments, subscriptions, subscriptionEvents, payments, refunds, disputes, refundRequests, costs, trackingLinks, contentItems,
    contentDaily, webDaily, telegramDaily, sourceConnections, matchReviews,
  };
}
