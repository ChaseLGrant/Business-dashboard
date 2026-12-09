// Shared data dictionary: the single place that defines each metric and fact table.
// Rendered at /data/dictionary and written to docs/DATA_DICTIONARY.md by scripts/gen-docs.ts.

export interface MetricDef { name: string; formula: string; dateBasis: string; unit: string; sources: string; notes?: string }
export interface TableDef { table: string; grain: string; key: string; sources: string; notes?: string }

export const METRICS: MetricDef[] = [
  { name: "Gross cash", formula: "Σ successful customer payments (Stripe + non-superseded offline) − sales tax", dateBasis: "payment date (LA)", unit: "USD", sources: "Stripe charges, offline payments" },
  { name: "Net cash collected", formula: "Gross cash − succeeded refunds − dispute funds withdrawn + dispute reversals; deductions capped at the payment amount so nothing is deducted twice", dateBasis: "date the money moved", unit: "USD", sources: "Stripe charges/refunds/disputes, offline payments", notes: "Processing fees are shown separately, never netted silently." },
  { name: "Processing fees", formula: "Σ fee on counted payments", dateBasis: "payment date", unit: "USD", sources: "Stripe balance transactions", notes: "Coverage pill shows how many payments have a known fee." },
  { name: "Contribution after ads", formula: "Net cash − processing fees − direct fulfillment costs − allocated ad spend", dateBasis: "activity in period", unit: "USD", sources: "payments, costs, ad_daily", notes: "Shared costs follow their allocation rule or stay in 'unallocated'. Overhead optional and shown separately." },
  { name: "Ad spend", formula: "Σ ad_daily.spend", dateBasis: "ad delivery date (account time zone)", unit: "USD", sources: "Meta Ads daily insights" },
  { name: "New paying customer", formula: "Account whose first counted payment (business-wide, or per offer for new-to-offer) falls in the period", dateBasis: "first payment date", unit: "count", sources: "payments", notes: "Renewals, second installments and refunds never create customers. A family buying both offers counts once company-wide and once per offer." },
  { name: "Paid-media CAC", formula: "Paid ad spend credited to the channel ÷ distinct first-time payers credited to that paid channel under the selected model", dateBasis: "activity", unit: "USD per customer", sources: "ad_daily, payments, touches" },
  { name: "Cost per qualified attended call", formula: "Allocated ad spend ÷ unique opportunities with a qualified, attended sales call, for leads acquired in the cohort", dateBasis: "lead created date (cohort)", unit: "USD", sources: "ad_daily, leads, appointments", notes: "Shown with attendance-recorded and qualification-recorded coverage." },
  { name: "Show rate", formula: "attended ÷ (attended + no-show), past appointments with a recorded outcome", dateBasis: "appointment start", unit: "%", sources: "Calendly + outcome sheet", notes: "Canceled/rescheduled-away and future appointments excluded; unknown outcomes shown alongside." },
  { name: "Close rate", formula: "won ÷ (won + lost) for resolved placement opportunities", dateBasis: "resolution date", unit: "%", sources: "deals", notes: "Open opportunities shown separately." },
  { name: "Signed value", formula: "Σ agreement total at its actual historical price", dateBasis: "signed date", unit: "USD", sources: "agreements", notes: "Not cash. Payments received this month are shown separately." },
  { name: "Conditional installment", formula: "Installment triggered at commitment that is not yet due", dateBasis: "—", unit: "USD", sources: "installments", notes: "Becomes 'due' when commitment is recorded; becomes cash only when paid." },
  { name: "MRR", formula: "Σ price ÷ interval months for active paid auto-renewing terms ($20 monthly; $79/6 six-month); full precision, rounded only for display", dateBasis: "point in time (end of range)", unit: "USD/month", sources: "subscriptions", notes: "Fixed-term passes and unknown-terms six-month plans add paid access but zero confirmed MRR. Unpaid trials add zero." },
  { name: "Active paid members", formula: "Distinct accounts with a paid term covering the instant (team deals count once; seats tracked separately)", dateBasis: "point in time", unit: "count", sources: "subscriptions, payments" },
  { name: "Recurring churn", formula: "Accounts in the opening recurring paying base that effectively lost paid recurring access in the period ÷ opening recurring paying base", dateBasis: "period", unit: "%", sources: "subscriptions", notes: "Fixed-term pass expirations reported separately." },
  { name: "Trial-to-paid", formula: "Trials reaching a first successful payment ÷ trials whose conversion window has elapsed", dateBasis: "trial start (cohort)", unit: "%", sources: "subscriptions, payments" },
  { name: "Renewal rate (monthly / six-month)", formula: "Renewed ÷ renewals that came due in the period, per plan", dateBasis: "renewal due date", unit: "%", sources: "subscriptions, payments", notes: "Pass repurchase rate is separate." },
  { name: "Attributed net cash ROAS", formula: "Net cash credited to the paid campaign under the selected model ÷ its spend", dateBasis: "activity or cohort (labeled)", unit: "x", sources: "payments, touches, ad_daily", notes: "Attributed, not incremental. Claiming lift needs an experiment." },
  { name: "Cash per acquired customer at 30/60/90 days", formula: "Cumulative net cash per customer within N days of first payment", dateBasis: "first-payment cohort month", unit: "USD", sources: "payments, refunds", notes: "A cohort shows a value only once every member is at least N days old." },
  { name: "Payback month", formula: "First mature cohort month where cumulative contribution before acquisition cost ≥ that cohort's acquisition spend", dateBasis: "cohort", unit: "month", sources: "payments, costs, ad_daily" },
  { name: "Match coverage", formula: "New customers (or net cash) with an identified source ÷ all", dateBasis: "activity", unit: "%", sources: "touches", notes: "The remainder is reported as Unknown and still reconciles to total cash." },
  { name: "Reach / frequency", formula: "Only at the grain Meta reported it (campaign × period import). Daily reach is never summed.", dateBasis: "reported period", unit: "people", sources: "Meta insights (period reach)" },
];

export const TABLES: TableDef[] = [
  { table: "ad_daily", grain: "one ad × one day", key: "(ad_id, date)", sources: "Meta Ads insights level=ad, time_increment=1", notes: "Spend never joins to leads row-by-row; it is allocated by campaign/ad after aggregation." },
  { table: "ad_period_reach", grain: "campaign/ad set/ad × reporting period", key: "(level, object, start, end)", sources: "Meta insights without time_increment" },
  { table: "campaigns / ad_sets / ads", grain: "Meta object", key: "native_id", sources: "Meta", notes: "Ad set stores declared targeting temperature; ads store creative, hook, angle, offer." },
  { table: "web_daily / search_daily / content_daily / telegram_daily", grain: "aggregate per day", key: "date + dimension", sources: "GA4, Search Console, social/email/SMS insights, Telegram", notes: "Aggregates never identify a family." },
  { table: "touchpoints", grain: "one known interaction", key: "(source, native_id)", sources: "Tagged links, email clicks, referrals, outreach", notes: "Channel and temperature are separate fields." },
  { table: "leads", grain: "one application / Instant Form submission", key: "(source_system, native_lead_id)", sources: "Meta lead retrieval, Typeform/lead sheet", notes: "Keeps native lead, form, ad, ad set, campaign IDs; first-touch UTMs; self-reported source." },
  { table: "free_signups", grain: "one identifiable free Recruiting Insider signup", key: "(source, native_id)", sources: "Signup form / bot export" },
  { table: "deals", grain: "one opportunity per account per offer", key: "id", sources: "built-in pipeline / outcome sheet", notes: "Owner, next action, due, last contact, loss reason; every change audited." },
  { table: "stage_events", grain: "deal × stage reached", key: "(deal_id, stage_code)", sources: "derived + manual", notes: "Stages can be skipped." },
  { table: "appointments", grain: "one Calendly invitee booking", key: "native_id", sources: "Calendly", notes: "Reschedules mark the old row 'rescheduled'; outcome stays 'unknown' until recorded." },
  { table: "agreements / installments", grain: "agreement; installment", key: "native_id", sources: "outcome sheet / built-in", notes: "Actual price stored per agreement. Installment triggers: upfront, at_commitment, on_date." },
  { table: "refund_requests", grain: "one roster-spot / injury request", key: "id", sources: "built-in", notes: "Only a processed refund (refunds table) reduces cash." },
  { table: "subscriptions / subscription_events", grain: "subscription term; lifecycle event", key: "native_id", sources: "Stripe subscriptions or import", notes: "renewal_mode auto|fixed|unknown with source of that value." },
  { table: "payments", grain: "one charge / offline payment", key: "(source, native_id)", sources: "Stripe, offline", notes: "Offline entries matched to a later Stripe charge are superseded, never double counted." },
  { table: "refunds / disputes", grain: "one refund / dispute", key: "native_id", sources: "Stripe" },
  { table: "costs", grain: "one cost entry", key: "id", sources: "CSV/manual", notes: "allocation: direct | split_by_net_cash | split_even | unallocated" },
  { table: "imports / raw_events", grain: "one import run / one webhook event", key: "id / (source, event_id)", sources: "all", notes: "Every row carries the import ID that last wrote it; webhook replays are ignored." },
  { table: "match_reviews / audit_log", grain: "one ambiguous record / one change", key: "id", sources: "system", notes: "Who changed what and when." },
];
