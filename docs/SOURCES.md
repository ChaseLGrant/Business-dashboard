# Sources: from export to decision

Status key — **Import-tested**: the CSV path is covered by automated tests against a real Postgres. **Code written, awaiting setup**: the API client exists but has **not** been run against the real service because no credentials were provided; it will show *Awaiting setup* on the Data page and is never presented as live. **Live-tested**: none yet.

Every import is stamped with source, date range, import ID, who ran it and when; the Data page shows the last successful refresh per source. Rows are upserted on their native IDs, so re-imports, overlapping backfills, replayed webhooks and out-of-order events do not double count.

| # | Source | Account / export you need | Key fields | How it connects | Refresh | Fallback | Status |
|---|---|---|---|---|---|---|---|
| 1 | **Meta Ads — daily ad-level performance** | Ads Manager access to the ad account. API: a Meta app + System User token with `ads_read` | date, campaign/ad set/ad IDs + names, spend, impressions, inline link clicks, actions (leads), results, attribution setting. Reach only at the reported grain (separate period-reach export) | `META_ACCESS_TOKEN`, `META_AD_ACCOUNT_ID`; Graph API Insights `level=ad`, `time_increment=1` | Daily cron (re-pulls last 7 days — Meta restates recent days) | Ads Manager → Reports → breakdown by Day, level Ad → export CSV → `meta_ads_daily` template | Import-tested · API awaiting setup |
| 2 | **Meta Instant Form leads** (separate input) | Page admin. API: Page access token with `leads_retrieval`, `pages_manage_ads`, `pages_read_engagement`, `pages_show_list` (+ `ads_management` per Meta's lead-retrieval docs) | lead ID, created time, form/ad/ad set/campaign IDs, is_organic, answers you choose to keep | `META_PAGE_ACCESS_TOKEN`, `META_PAGE_ID`, optional `META_LEAD_FORM_IDS` | Daily cron; **Meta keeps leads retrievable for 90 days** — don't let it lapse | Meta Business Suite → Forms library → Download CSV → `meta_leads` template | Import-tested · API awaiting setup |
| 3 | **Website applications** (Typeform or your lead sheet) | Typeform responses export or the Google Sheet | submitted at, parent/athlete name, email/phone (matching only), grad year, sport, UTMs, hidden `lead_ref`, “How did you hear about us?”, qualified yes/no | CSV/Sheet export → `applications` template | When you review applications | — | Import-tested |
| 4 | **Outcomes** (evaluations, offers, placements, losses) | This dashboard's Pipeline page, or a simple outcome sheet | deal ref, stage reached + date, owner, next action, loss reason | Built-in pipeline (audited) or `outcomes` template | Live as you edit | `outcomes` + `placement_agreements` templates | Import-tested |
| 5 | **Calendly** | Calendly account. API token from Integrations → API & Webhooks. Webhooks need a paid Calendly plan; polling works on any plan with API access | invitee ID, event start, status, canceled/rescheduled, `utm_content`/`lead_ref` tracking | `CALENDLY_TOKEN`; Calendly API v2 scheduled events + invitees | Daily cron (polling) | Calendly → Scheduled events → Export → `calendly` template | Import-tested · API awaiting setup |
| 6 | **Stripe** | Restricted key with **read** on Charges, Refunds, Disputes, Customers, Subscriptions, Invoices, Prices, Balance transactions | charge ID, amount, tax, fee, status, metadata `lead_ref`/`offer`/`plan`/`renewal_mode`, price ID, subscription, refunds, disputes | `STRIPE_SECRET_KEY` (restricted, read-only) + webhook `STRIPE_WEBHOOK_SECRET` | Webhooks near-real-time + daily backfill | Dashboard → Payments/Subscriptions → Export → templates | Import-tested, webhook replay + signature tested · API awaiting setup |
| 7 | **Offline payments** | You | date, amount, offer, family ref | Settings → Record an offline payment, or `offline_payments` template; auto-superseded if the same charge later arrives from Stripe | When received | — | Import-tested |
| 8 | **GA4** | GA4 property; Google Cloud service account added as **Viewer** on the property; Analytics Data API enabled | date, session source/medium/campaign/content, landing page, sessions, engaged sessions, key events | `GOOGLE_SERVICE_ACCOUNT_JSON`, `GA4_PROPERTY_ID` | Daily (re-pull 3 days) | Explore → export CSV → `ga4_daily` | Import-tested · API awaiting setup |
| 9 | **Search Console** | Same service account added as a user on the property | date, query, page, clicks, impressions, position | `SEARCH_CONSOLE_SITE` | Daily (data lags 2–3 days) | Performance → Export → `search_console` | Import-tested · API awaiting setup |
| 10 | **MailerLite** | API token (Integrations → API) | campaign, sent, opens, clicks; tagged links carry identifiable clicks | `MAILERLITE_API_KEY` | Daily | Campaign report CSV → `content_daily`; click export → `touchpoints` | Import-tested · API awaiting setup |
| 11 | **SMS, organic social** | Each platform's insights export | post/message ID, date, impressions, clicks, link ID | `content_daily` template | Weekly | — | Import-tested |
| 12 | **Telegram (free Recruiting Insider)** | A bot you add to the channel as admin | **aggregate member count only** | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` (getChatMemberCount) | Daily snapshot | Type the count into `telegram_daily` | Import-tested · API awaiting setup |
| 13 | **Identifiable free signups** | Your signup form / bot export | signup ID, time, link ID/UTMs, email (matching only) | `free_signups` template | Weekly | — | Import-tested |
| 14 | **Coach / team referrals, outreach** | Your referral links + notes | partner, date, family ref, link ID | Tracking links (Links page) + `touchpoints` template | When it happens | — | Import-tested |
| 15 | **Costs** | You | date, amount, category, offer, allocation rule | `costs` template | Monthly | — | Import-tested |

## Identity and privacy
- Names, emails and phone numbers are used only to match records and live in RLS-protected tables. They never go in tracking URLs or analytics payloads.
- Carry the opaque `lead_ref` into Calendly (as a UTM/tracking parameter) and Stripe (Checkout `client_reference_id` or metadata `lead_ref`) so payments match the right deal — including a parent paying for an athlete.
- Ambiguous matches go to **Data → Match review**; nothing is guessed. Every outcome change records who and when.

## Attribution
First known touch, last non-direct touch within a configurable lookback (default 30 days), and self-reported source — one model at a time in totals. Unmatched cash appears as **Unknown** and still reconciles to total cash. All credit is labeled *attributed*; claiming incremental lift needs an experiment.

## Refresh schedule
| What | When |
|---|---|
| Stripe webhooks | Within seconds of each event (once configured) |
| All configured API connectors | Daily at 13:17 UTC via Vercel Cron (`vercel.json`), last 7 days re-pulled |
| Manual / backfill | `npm run sync -- <source|all> [from] [to]` or **Data → Sync now** |
| CSV sources | Whenever you upload |
