-- The Athlete Market growth dashboard: core schema.
-- Conventions
--   * Every business-owned row carries business_id; row-level security scopes it.
--   * Money is integer cents (USD). Timestamps are timestamptz; reporting dates are
--     America/Los_Angeles local dates computed in the app.
--   * Every imported row keeps its source, native ID and the import that last wrote it,
--     and native IDs are unique per business+source so re-imports upsert instead of duplicating.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- tenancy & auth
create table businesses (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  timezone text not null default 'America/Los_Angeles',
  currency text not null default 'USD',
  is_demo boolean not null default false,
  created_at timestamptz not null default now()
);

create table app_users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  display_name text,
  password_hash text not null,
  created_at timestamptz not null default now()
);

create table memberships (
  user_id uuid not null references app_users(id) on delete cascade,
  business_id uuid not null references businesses(id) on delete cascade,
  role text not null default 'owner' check (role in ('owner','editor','viewer')),
  primary key (user_id, business_id)
);

-- ---------------------------------------------------------------- configuration
create table offers (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  code text not null check (code in ('placement','plus')),
  name text not null,
  unique (business_id, code)
);

create table plans (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  offer_id uuid not null references offers(id) on delete cascade,
  code text not null,                          -- placement_standard, plus_monthly, plus_six_month
  name text not null,
  price_cents integer not null,                -- current list price; historical prices live on each transaction
  interval_months integer,                     -- null for one-off agreements
  default_renewal_mode text check (default_renewal_mode in ('auto','fixed','unknown')),
  stripe_price_ids text[] not null default '{}',
  active boolean not null default true,
  unique (business_id, code)
);

create table funnel_stages (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  offer_id uuid not null references offers(id) on delete cascade,
  code text not null,
  name text not null,
  ordinal integer not null,
  stall_after_days integer not null default 7,
  unique (offer_id, code)
);

create table goals (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  offer_id uuid references offers(id) on delete cascade,  -- null = company-wide
  metric text not null,                                   -- net_cash, ad_spend, qualified_leads, attended_calls, new_customers, paid_cac
  month date not null,                                    -- first day of month
  target numeric not null,
  unique nulls not distinct (business_id, offer_id, metric, month)
);

create table decision_settings (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  offer_id uuid not null references offers(id) on delete cascade,
  primary_metric text not null,          -- cost_per_qualified_attended_call | cost_per_first_payer
  acceptable_cost_cents integer,         -- null = no target entered
  min_sample integer not null default 5,
  maturity_days integer not null default 60,
  follow_up_days integer not null default 2,
  evaluation_sla_days integer not null default 3,
  renewal_warning_days integer not null default 14,
  unique (offer_id)
);

create table app_settings (
  business_id uuid primary key references businesses(id) on delete cascade,
  attribution_model text not null default 'first_touch' check (attribution_model in ('first_touch','last_non_direct','self_reported')),
  lookback_days integer not null default 30,
  trial_conversion_window_days integer not null default 14,
  overhead_monthly_cents integer,         -- optional, shown separately
  updated_at timestamptz not null default now()
);

create table saved_views (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  user_id uuid references app_users(id) on delete cascade,
  name text not null,
  path text not null,
  query text not null default '',
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- source bookkeeping
create table source_connections (
  business_id uuid not null references businesses(id) on delete cascade,
  source text not null,     -- meta_ads, meta_leads, typeform, calendly, stripe, ga4, search_console, mailerlite, telegram, ...
  status text not null default 'not_connected' check (status in ('not_connected','csv','live','error')),
  last_success_at timestamptz,
  last_attempt_at timestamptz,
  last_error text,
  config jsonb not null default '{}'::jsonb,   -- non-secret settings only; secrets stay in server env
  primary key (business_id, source)
);

create table imports (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  source text not null,
  kind text not null,
  method text not null check (method in ('csv','api','webhook','manual','demo')),
  file_name text,
  file_sha256 text,
  range_start date,
  range_end date,
  status text not null default 'running' check (status in ('running','succeeded','failed','partial')),
  rows_total integer not null default 0,
  rows_inserted integer not null default 0,
  rows_updated integer not null default 0,
  rows_unchanged integer not null default 0,
  rows_error integer not null default 0,
  errors jsonb not null default '[]'::jsonb,
  triggered_by text,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
create index on imports (business_id, source, started_at desc);

-- webhook/event idempotency: a replayed notification is recorded once
create table raw_events (
  business_id uuid not null references businesses(id) on delete cascade,
  source text not null,
  event_id text not null,
  event_type text,
  occurred_at timestamptz,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  primary key (business_id, source, event_id)
);

-- ---------------------------------------------------------------- reference: channels
create table channels (
  code text primary key,
  name text not null,
  grp text not null check (grp in ('paid','organic','owned','referral','outbound','direct','unknown')),
  is_paid boolean not null default false,
  sort integer not null
);
insert into channels (code,name,grp,is_paid,sort) values
 ('meta_prospecting','Meta prospecting','paid',true,10),
 ('meta_retargeting','Meta retargeting','paid',true,11),
 ('meta_other','Meta (unclassified)','paid',true,12),
 ('organic_search','Organic search','organic',false,20),
 ('organic_instagram','Organic social: Instagram','organic',false,21),
 ('organic_tiktok','Organic social: TikTok','organic',false,22),
 ('organic_x','Organic social: X','organic',false,23),
 ('organic_youtube','Organic social: YouTube','organic',false,24),
 ('organic_facebook','Organic social: Facebook','organic',false,25),
 ('organic_social_other','Organic social: other','organic',false,26),
 ('telegram','Telegram (Recruiting Insider)','owned',false,30),
 ('email','Email','owned',false,31),
 ('sms','SMS','owned',false,32),
 ('coach_referral','Coach referral','referral',false,40),
 ('team_referral','Team referral','referral',false,41),
 ('word_of_mouth','Word of mouth / DM','referral',false,42),
 ('outbound','Outbound','outbound',false,50),
 ('direct','Direct','direct',false,60),
 ('unknown','Unknown','unknown',false,99);

-- ---------------------------------------------------------------- Meta hierarchy & ad facts
create table campaigns (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  platform text not null default 'meta',
  native_id text not null,
  name text not null,
  objective text,
  offer_id uuid references offers(id),
  created_at timestamptz not null default now(),
  unique (business_id, platform, native_id)
);

create table ad_sets (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  campaign_id uuid not null references campaigns(id) on delete cascade,
  native_id text not null,
  name text not null,
  audience text,
  -- declared targeting intent (campaign intent), never a person's lifecycle temperature
  targeting_temperature text not null default 'unknown' check (targeting_temperature in ('cold','warm','hot','mixed','unknown')),
  channel_code text not null default 'meta_other' references channels(code),
  attribution_setting text,
  unique (business_id, native_id)
);

create table ads (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  ad_set_id uuid not null references ad_sets(id) on delete cascade,
  native_id text not null,
  name text not null,
  creative_name text,
  creative_format text,
  hook text,
  angle text,
  offer_code text,
  unique (business_id, native_id)
);

-- One row per ad per local day. Reach here is DAILY reach and must never be summed into period reach.
create table ad_daily (
  business_id uuid not null references businesses(id) on delete cascade,
  ad_id uuid not null references ads(id) on delete cascade,
  date date not null,
  spend_cents integer not null default 0,
  impressions integer not null default 0,
  daily_reach integer,
  link_clicks integer not null default 0,
  landing_page_views integer,
  meta_leads integer not null default 0,       -- Meta-reported, not CRM
  meta_results integer,
  meta_result_type text,
  attribution_setting text,
  import_id uuid references imports(id),
  updated_at timestamptz not null default now(),
  primary key (ad_id, date)
);
create index on ad_daily (business_id, date);

-- Reach/frequency at a supported grain: exactly as Meta reported it for that level and window.
create table ad_period_reach (
  business_id uuid not null references businesses(id) on delete cascade,
  level text not null check (level in ('campaign','ad_set','ad')),
  native_id text not null,
  date_start date not null,
  date_stop date not null,
  reach integer not null,
  impressions integer,
  frequency numeric,
  import_id uuid references imports(id),
  primary key (business_id, level, native_id, date_start, date_stop)
);

-- ---------------------------------------------------------------- links, content, web aggregates
create table tracking_links (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  link_code text not null,                     -- stable content/link ID, e.g. ig-story-20261209-01
  label text not null,
  destination_url text not null,
  utm_source text not null,
  utm_medium text not null,
  utm_campaign text not null,
  utm_content text not null,
  utm_term text,
  channel_code text not null references channels(code),
  offer_code text,
  partner_name text,
  created_at timestamptz not null default now(),
  unique (business_id, link_code)
);

create table content_items (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  native_id text not null,
  kind text not null check (kind in ('post','story','reel','video','email','sms','partner','other')),
  platform text not null,
  title text,
  published_at timestamptz,
  channel_code text not null references channels(code),
  link_code text,
  unique (business_id, platform, native_id)
);

create table content_daily (
  business_id uuid not null references businesses(id) on delete cascade,
  content_id uuid not null references content_items(id) on delete cascade,
  date date not null,
  impressions integer,
  reach integer,
  engagements integer,
  clicks integer,
  opens integer,
  import_id uuid references imports(id),
  primary key (content_id, date)
);

-- GA4 aggregate traffic: cannot identify a family.
create table web_daily (
  business_id uuid not null references businesses(id) on delete cascade,
  date date not null,
  source text not null default '(direct)',
  medium text not null default '(none)',
  campaign text not null default '(not set)',
  content text not null default '(not set)',
  landing_page text not null default '(not set)',
  sessions integer not null default 0,
  users integer,
  engaged_sessions integer,
  key_events integer,
  import_id uuid references imports(id),
  primary key (business_id, date, source, medium, campaign, content, landing_page)
);

create table search_daily (
  business_id uuid not null references businesses(id) on delete cascade,
  date date not null,
  query text not null default '',
  page text not null default '',
  clicks integer not null default 0,
  impressions integer not null default 0,
  position numeric,
  import_id uuid references imports(id),
  primary key (business_id, date, query, page)
);

create table telegram_daily (
  business_id uuid not null references businesses(id) on delete cascade,
  date date not null,
  channel_name text not null default 'Recruiting Insider',
  member_count integer not null,
  import_id uuid references imports(id),
  primary key (business_id, date, channel_name)
);

-- ---------------------------------------------------------------- people & relationships
create table accounts (               -- the paying unit: a family, an organization/team, or an individual
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  kind text not null default 'family' check (kind in ('family','organization','individual')),
  name text not null,
  external_ref text not null,         -- opaque ID safe to pass to booking/checkout (never PII)
  created_at timestamptz not null default now(),
  unique (business_id, external_ref)
);

create table people (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  account_id uuid references accounts(id) on delete set null,
  role text not null default 'other' check (role in ('parent','athlete','buyer','coach','other')),
  full_name text,
  email_norm text,                    -- lower-cased; access-controlled by RLS, never sent to analytics
  phone_norm text,                    -- digits only
  grad_year integer,
  sport text,
  created_at timestamptz not null default now()
);
create index on people (business_id, email_norm);
create index on people (business_id, phone_norm);

create table relationships (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  person_id uuid not null references people(id) on delete cascade,
  related_person_id uuid references people(id) on delete cascade,
  related_account_id uuid references accounts(id) on delete cascade,
  kind text not null check (kind in ('parent_of','guardian_of','athlete_of','buyer_for','member_of','coach_of')),
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- touchpoints & leads
create table touchpoints (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  account_id uuid references accounts(id) on delete cascade,
  person_id uuid references people(id) on delete set null,
  occurred_at timestamptz not null,
  kind text not null,                 -- ad_click, instant_form, form_submit, email_click, sms_click, social_click, referral, telegram_join, page_visit, outbound
  channel_code text not null references channels(code),
  audience_temperature text not null default 'unknown' check (audience_temperature in ('cold','warm','hot','mixed','unknown')),
  is_direct boolean not null default false,
  utm_source text, utm_medium text, utm_campaign text, utm_content text,
  link_code text,
  ad_id uuid references ads(id),
  source text not null,               -- system that observed it
  native_id text,
  import_id uuid references imports(id),
  unique (business_id, source, native_id)
);
create index on touchpoints (business_id, account_id, occurred_at);

create table leads (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  offer_id uuid not null references offers(id),
  account_id uuid references accounts(id) on delete set null,
  person_id uuid references people(id) on delete set null,
  external_ref text not null,          -- opaque lead ID carried into booking/checkout
  source_system text not null,         -- meta_instant_form, typeform, lead_sheet, manual, telegram, stripe
  native_lead_id text not null,
  form_id text,
  ad_native_id text, ad_set_native_id text, campaign_native_id text,
  ad_id uuid references ads(id),
  is_organic boolean,
  created_at timestamptz not null,
  first_utm_source text, first_utm_medium text, first_utm_campaign text, first_utm_content text,
  first_link_code text,
  self_reported_source text,
  -- lifecycle temperature from OBSERVED prior interactions only
  lifecycle_temperature text not null default 'unknown' check (lifecycle_temperature in ('cold','warm','hot','mixed','unknown')),
  qualification text not null default 'unknown' check (qualification in ('qualified','disqualified','unknown')),
  qualified_at timestamptz,
  disqualify_reason text,
  import_id uuid references imports(id),
  updated_at timestamptz not null default now(),
  unique (business_id, source_system, native_lead_id),
  unique (business_id, external_ref)
);
create index on leads (business_id, created_at);

-- free Recruiting Insider signups that can be identified (Telegram aggregate counts live in telegram_daily)
create table free_signups (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  account_id uuid references accounts(id) on delete set null,
  person_id uuid references people(id) on delete set null,
  source text not null,                -- telegram_bot, web_form, mailerlite
  native_id text not null,
  signed_up_at timestamptz not null,
  link_code text,
  utm_source text, utm_medium text, utm_campaign text, utm_content text,
  match_status text not null default 'unmatched' check (match_status in ('matched','unmatched','review')),
  import_id uuid references imports(id),
  unique (business_id, source, native_id)
);

-- ---------------------------------------------------------------- deals, stages, calls
create table deals (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  offer_id uuid not null references offers(id),
  account_id uuid references accounts(id) on delete set null,
  lead_id uuid references leads(id) on delete set null,
  external_ref text not null,
  stage_code text not null,
  status text not null default 'open' check (status in ('open','won','lost')),
  owner text,
  next_action text,
  next_action_due date,
  last_contact_at timestamptz,
  loss_reason text,
  created_at timestamptz not null,
  won_at timestamptz,
  lost_at timestamptz,
  updated_at timestamptz not null default now(),
  updated_by text,
  unique (business_id, external_ref)
);

create table stage_events (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  deal_id uuid not null references deals(id) on delete cascade,
  stage_code text not null,
  occurred_at timestamptz not null,
  source text not null,
  changed_by text,
  recorded_at timestamptz not null default now(),
  unique (deal_id, stage_code)          -- first time a deal reached a stage; later re-entries update nothing
);

create table appointments (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  deal_id uuid references deals(id) on delete set null,
  lead_id uuid references leads(id) on delete set null,
  source text not null default 'calendly',
  native_id text not null,              -- Calendly invitee URI/UUID
  event_type text,
  booked_at timestamptz,
  scheduled_start timestamptz not null,
  status text not null default 'scheduled' check (status in ('scheduled','canceled','rescheduled')),
  rescheduled_to_native_id text,
  canceled_at timestamptz,
  -- sales outcome is explicit; a missing outcome stays unknown
  outcome text not null default 'unknown' check (outcome in ('attended','no_show','unknown')),
  qualified boolean,
  outcome_recorded_by text,
  outcome_recorded_at timestamptz,
  import_id uuid references imports(id),
  unique (business_id, source, native_id)
);

-- ---------------------------------------------------------------- placement agreements
create table agreements (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  deal_id uuid not null references deals(id) on delete cascade,
  account_id uuid references accounts(id),
  native_id text,
  signed_at timestamptz not null,
  total_cents integer not null,              -- signed amount, as agreed (historical, never recomputed from plan)
  terms_note text,
  commitment_at timestamptz,
  placement_completed_at timestamptz,
  status text not null default 'active' check (status in ('active','completed','canceled','refunded')),
  unique (business_id, deal_id)
);

create table installments (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  agreement_id uuid not null references agreements(id) on delete cascade,
  seq integer not null,
  amount_cents integer not null,
  trigger text not null check (trigger in ('upfront','at_commitment','on_date')),
  due_on date,                          -- set when the condition is met (or fixed date)
  status text not null default 'conditional' check (status in ('conditional','due','paid','waived','canceled')),
  unique (agreement_id, seq)
);

-- ---------------------------------------------------------------- subscriptions (Plus)
create table subscriptions (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  offer_id uuid not null references offers(id),
  plan_id uuid references plans(id),
  account_id uuid references accounts(id),
  lead_id uuid references leads(id) on delete set null,
  source text not null default 'stripe',
  native_id text not null,
  price_cents integer not null,         -- actual price on this subscription
  interval_months integer not null,
  renewal_mode text not null default 'unknown' check (renewal_mode in ('auto','fixed','unknown')),
  renewal_mode_source text not null default 'unset' check (renewal_mode_source in ('stripe_subscription','stripe_price','import_field','manual','unset')),
  seats integer not null default 1,
  status text not null check (status in ('trialing','active','past_due','canceled','expired','incomplete','unpaid')),
  trial_start timestamptz,
  trial_end timestamptz,
  started_at timestamptz not null,
  current_period_start timestamptz,
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  cancel_requested_at timestamptz,
  ended_at timestamptz,
  replaces_native_id text,              -- plan change: the subscription this one replaced
  import_id uuid references imports(id),
  updated_at timestamptz not null default now(),
  unique (business_id, source, native_id)
);

create table subscription_events (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  subscription_id uuid not null references subscriptions(id) on delete cascade,
  type text not null check (type in ('trial_started','first_payment','renewal','payment_failed','cancel_scheduled','canceled','expired','plan_changed','reactivated','repurchase')),
  occurred_at timestamptz not null,
  native_id text,
  amount_cents integer,
  import_id uuid references imports(id),
  unique (business_id, subscription_id, type, occurred_at)
);

-- ---------------------------------------------------------------- money
create table payments (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  offer_id uuid references offers(id),
  account_id uuid references accounts(id),
  deal_id uuid references deals(id) on delete set null,
  subscription_id uuid references subscriptions(id) on delete set null,
  installment_id uuid references installments(id) on delete set null,
  plan_id uuid references plans(id),
  source text not null check (source in ('stripe','offline','other')),
  native_id text not null,              -- Stripe charge/payment_intent ID; offline entry ID
  status text not null default 'succeeded' check (status in ('succeeded','failed','pending')),
  kind text not null check (kind in ('placement_deposit','placement_installment','placement_other','sub_first','sub_renewal','pass_purchase','pass_repurchase','other')),
  amount_cents integer not null,        -- what the customer paid, including any tax
  tax_cents integer not null default 0,
  fee_cents integer,                    -- processing fee, null = unknown
  paid_at timestamptz not null,
  description text,
  customer_email_norm text,             -- matching only (RLS protected)
  external_ref text,                    -- opaque lead/deal ref carried through checkout metadata
  -- offline entries matched to a later Stripe import stop counting; the Stripe row is the cash record
  superseded_by_payment_id uuid references payments(id),
  match_status text not null default 'matched' check (match_status in ('matched','unmatched','review')),
  recorded_by text,
  import_id uuid references imports(id),
  created_at timestamptz not null default now(),
  unique (business_id, source, native_id)
);
create index on payments (business_id, paid_at);
create index on payments (business_id, account_id);

create table refunds (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  payment_id uuid references payments(id) on delete cascade,
  source text not null default 'stripe',
  native_id text not null,
  amount_cents integer not null,
  status text not null check (status in ('pending','succeeded','failed','canceled')),
  processed_at timestamptz not null,
  reason text,
  import_id uuid references imports(id),
  unique (business_id, source, native_id)
);

create table disputes (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  payment_id uuid references payments(id) on delete cascade,
  source text not null default 'stripe',
  native_id text not null,
  amount_cents integer not null,
  fee_cents integer not null default 0,
  status text not null check (status in ('open','won','lost')),
  opened_at timestamptz not null,
  funds_withdrawn_at timestamptz,
  funds_reinstated_at timestamptz,
  closed_at timestamptz,
  import_id uuid references imports(id),
  unique (business_id, source, native_id)
);

-- roster-spot / qualifying-injury refund requests, judged against the actual agreement
create table refund_requests (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  agreement_id uuid not null references agreements(id) on delete cascade,
  kind text not null check (kind in ('roster_spot','qualifying_injury','other')),
  requested_at timestamptz not null,
  amount_requested_cents integer,
  outcome text not null default 'pending' check (outcome in ('pending','approved','partially_approved','denied','withdrawn')),
  decided_at timestamptz,
  decided_by text,
  refund_id uuid references refunds(id),   -- only a processed refund reduces cash
  note text
);

create table costs (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  offer_id uuid references offers(id),     -- null + allocation 'unallocated' = shared bucket
  category text not null check (category in ('fulfillment','sales_marketing','overhead','other_ads','software','other')),
  incurred_on date not null,
  amount_cents integer not null,
  allocation text not null default 'direct' check (allocation in ('direct','split_by_net_cash','split_even','unallocated')),
  description text,
  native_id text,
  import_id uuid references imports(id),
  unique (business_id, native_id)
);

-- ---------------------------------------------------------------- review & audit
create table match_reviews (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  entity_type text not null,            -- payment, free_signup, appointment, lead
  entity_id uuid not null,
  reason text not null,
  candidates jsonb not null default '[]'::jsonb,
  status text not null default 'open' check (status in ('open','resolved','dismissed')),
  resolution jsonb,
  resolved_by text,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  unique (business_id, entity_type, entity_id)
);

create table audit_log (
  id bigserial primary key,
  business_id uuid not null references businesses(id) on delete cascade,
  table_name text not null,
  row_id uuid not null,
  field text not null,
  old_value text,
  new_value text,
  changed_by text not null,
  changed_at timestamptz not null default now()
);
create index on audit_log (business_id, table_name, row_id);
