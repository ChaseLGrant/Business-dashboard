// Import definitions: one per source export. Each lists its columns (with aliases for automatic
// mapping) and a writer that upserts by stable native IDs, so importing the same file twice is safe.
import type { Tx } from "../db";
import type { FieldDef } from "./parse";
import { upsert, audit, type Op } from "./upsert";
import { addPerson, normEmail, opaqueRef, queueReview, resolveAccount } from "./resolve";
import { channelFromUtm } from "../channels";

export interface PlanRow { id: string; code: string; offerId: string; priceCents: number; intervalMonths: number | null; defaultRenewalMode: string | null; stripePriceIds: string[] }
export interface Ctx { tx: Tx; businessId: string; importId: string; user: string; offers: Record<"placement" | "plus", string>; plans: PlanRow[]; now: Date }
export type Row = Record<string, any>;

export interface ImportKind {
  kind: string; source: string; label: string; description: string; fields: FieldDef[];
  /** writes one parsed row; returns the op on its primary record */
  write: (ctx: Ctx, r: Row) => Promise<Op>;
  dateField?: string;
  example: Record<string, string>[];
}

const S = (key: string, label: string, extra: Partial<FieldDef> = {}): FieldDef => ({ key, label, type: "string", ...extra });
const UTM = (prefix = ""): FieldDef[] => [
  S("utm_source", "utm_source", { aliases: [prefix + "utm_source", "Session source", "source"] }),
  S("utm_medium", "utm_medium", { aliases: [prefix + "utm_medium", "Session medium", "medium"] }),
  S("utm_campaign", "utm_campaign", { aliases: [prefix + "utm_campaign"] }),
  S("utm_content", "utm_content", { aliases: [prefix + "utm_content"] }),
  S("link_code", "Link / content ID", { aliases: ["cid", "content_id", "tracking id"] }),
];

export function offerFrom(text: unknown, fallback: "placement" | "plus" | null = null): "placement" | "plus" | null {
  const t = String(text ?? "").toLowerCase();
  if (/plus|insider|membership|monthly|six|6.?month|roster alert/.test(t)) return "plus";
  if (/placement|all.?in|evaluation|recruit(ing)? placement/.test(t)) return "placement";
  return fallback;
}
function classifyAdSet(name: string, explicitChannel?: string | null, explicitTemp?: string | null) {
  const n = name.toLowerCase();
  const rt = /retarget|remarket|\brt\b|warm|engag|visitor|video viewer|lookalike-exclude|custom audience/.test(n);
  const pr = /prospect|cold|broad|lookalike|\blal\b|interest|advantage\+|open target/.test(n);
  const ch = explicitChannel ? (/retarget/.test(explicitChannel) ? "meta_retargeting" : /prospect/.test(explicitChannel) ? "meta_prospecting" : "meta_other")
    : rt ? "meta_retargeting" : pr ? "meta_prospecting" : "meta_other";
  const temp = explicitTemp ?? (rt && pr ? "mixed" : rt ? "warm" : pr ? "cold" : "unknown");
  return { channel: ch, temperature: temp };
}

async function ensureAd(ctx: Ctx, r: Row): Promise<string | null> {
  if (!r.ad_id) return null;
  const { tx, businessId: b } = ctx;
  const offer = r.offer ? offerFrom(r.offer) : offerFrom(r.campaign_name);
  let campaignId: string | null = null;
  if (r.campaign_id) {
    campaignId = (await upsert(tx, "campaigns", { business_id: b, platform: "meta", native_id: String(r.campaign_id), name: r.campaign_name ?? String(r.campaign_id),
      objective: r.objective ?? undefined, offer_id: offer ? ctx.offers[offer] : undefined }, ["business_id", "platform", "native_id"], { meta: [], keepExisting: ["objective"] })).id;
  }
  let adSetId: string | null = null;
  if (r.adset_id && campaignId) {
    const ex = await tx`select id from ad_sets where business_id = ${b} and native_id = ${String(r.adset_id)}`;
    const name = r.adset_name ?? String(r.adset_id);
    if (ex.length) {
      adSetId = ex[0].id as string;
      await tx`update ad_sets set name = ${name}, audience = coalesce(${r.audience ?? null}, audience),
        channel_code = coalesce(${r.channel ? classifyAdSet(name, r.channel).channel : null}, channel_code),
        targeting_temperature = coalesce(${r.targeting_temperature ?? null}, targeting_temperature),
        attribution_setting = coalesce(${r.attribution_setting ?? null}, attribution_setting) where id = ${adSetId}`;
    } else {
      const c = classifyAdSet(name, r.channel, r.targeting_temperature);
      const [x] = await tx`insert into ad_sets (business_id, campaign_id, native_id, name, audience, targeting_temperature, channel_code, attribution_setting)
        values (${b}, ${campaignId}, ${String(r.adset_id)}, ${name}, ${r.audience ?? null}, ${c.temperature}, ${c.channel}, ${r.attribution_setting ?? null}) returning id`;
      adSetId = x.id as string;
    }
  }
  if (!adSetId) {
    const ex = await tx`select id from ads where business_id = ${b} and native_id = ${String(r.ad_id)}`;
    return (ex[0]?.id as string) ?? null;
  }
  return (await upsert(tx, "ads", { business_id: b, ad_set_id: adSetId, native_id: String(r.ad_id), name: r.ad_name ?? String(r.ad_id), creative_name: r.creative_name ?? undefined,
    creative_format: r.creative_format ?? undefined, hook: r.hook ?? undefined, angle: r.angle ?? undefined, offer_code: offer ?? undefined },
    ["business_id", "native_id"], { meta: [], keepExisting: ["creative_name", "creative_format", "hook", "angle", "offer_code"] })).id;
}

async function placementDealFor(ctx: Ctx, accountId: string, ref?: string | null): Promise<{ dealId: string | null; ambiguous: string[] }> {
  if (ref) {
    const d = await ctx.tx`select id from deals where business_id = ${ctx.businessId} and (external_ref = ${ref} or lead_id in (select id from leads where external_ref = ${ref}))`;
    if (d.length === 1) return { dealId: d[0].id as string, ambiguous: [] };
  }
  const d = await ctx.tx`select id, status from deals where business_id = ${ctx.businessId} and account_id = ${accountId} and offer_id = ${ctx.offers.placement} order by (status = 'lost'), created_at desc`;
  const live = d.filter((x) => x.status !== "lost");
  if (live.length === 1 || (live.length === 0 && d.length === 1)) return { dealId: (live[0] ?? d[0]).id as string, ambiguous: [] };
  if (live.length > 1) return { dealId: null, ambiguous: live.map((x) => x.id as string) };
  return { dealId: null, ambiguous: [] };
}

async function ensurePlacementDeal(ctx: Ctx, accountId: string | null, leadId: string, leadRef: string, at: Date) {
  const r = await upsert(ctx.tx, "deals", { business_id: ctx.businessId, offer_id: ctx.offers.placement, account_id: accountId, lead_id: leadId, external_ref: leadRef,
    stage_code: "applied", created_at: at }, ["business_id", "external_ref"], { meta: ["updated_at"], keepExisting: ["account_id", "lead_id"] });
  return r.id!;
}

// ------------------------------------------------------------------------------------------------ kinds

const metaAdsDaily: ImportKind = {
  kind: "meta_ads_daily", source: "meta_ads", label: "Meta Ads — daily ad-level performance",
  description: "Ads Manager → Reports → breakdown by Day, level Ad. Include campaign/ad set/ad IDs. One row per ad per day. Amounts in USD.",
  dateField: "date",
  fields: [
    { key: "date", label: "Day", type: "date", required: true, aliases: ["Reporting starts", "date_start", "Day"] },
    S("campaign_id", "Campaign ID", { required: true }), S("campaign_name", "Campaign name"), S("adset_id", "Ad set ID", { required: true, aliases: ["Ad Set ID"] }),
    S("adset_name", "Ad set name", { aliases: ["Ad Set Name"] }), S("ad_id", "Ad ID", { required: true }), S("ad_name", "Ad name"),
    { key: "spend", label: "Amount spent (USD)", type: "money", required: true, aliases: ["Amount spent", "spend"] },
    { key: "impressions", label: "Impressions", type: "int" }, { key: "reach", label: "Reach", type: "int", help: "Daily reach — never summed across days" },
    { key: "link_clicks", label: "Link clicks", type: "int", aliases: ["inline_link_clicks", "Clicks (link)"] },
    { key: "landing_page_views", label: "Landing page views", type: "int" },
    { key: "leads", label: "Leads", type: "int", aliases: ["On-Facebook leads", "Meta leads"] },
    { key: "results", label: "Results", type: "int" }, S("result_type", "Result indicator", { aliases: ["Result type"] }),
    S("attribution_setting", "Attribution setting"), S("objective", "Objective"),
    S("channel", "Channel (prospecting/retargeting)", { help: "Optional; otherwise inferred from the ad set name" }),
    { key: "targeting_temperature", label: "Targeting temperature", type: "enum", values: ["cold", "warm", "hot", "mixed", "unknown"] },
    S("audience", "Audience"), S("creative_name", "Creative"), S("creative_format", "Format"), S("hook", "Hook"), S("angle", "Angle"), S("offer", "Offer"),
  ],
  async write(ctx, r) {
    const adId = await ensureAd(ctx, r);
    if (!adId) throw new Error("Could not resolve ad hierarchy (needs campaign, ad set and ad IDs)");
    return (await upsert(ctx.tx, "ad_daily", { business_id: ctx.businessId, ad_id: adId, date: r.date, spend_cents: r.spend ?? 0, impressions: r.impressions ?? 0,
      daily_reach: r.reach, link_clicks: r.link_clicks ?? 0, landing_page_views: r.landing_page_views, meta_leads: r.leads ?? 0, meta_results: r.results,
      meta_result_type: r.result_type, attribution_setting: r.attribution_setting, import_id: ctx.importId, updated_at: new Date() }, ["ad_id", "date"], { returnId: false })).op;
  },
  example: [{ Day: "2026-12-01", "Campaign ID": "120210000000001", "Campaign name": "Placement | Leads | Instant Form", "Ad set ID": "120210000000011", "Ad set name": "Prospecting | Parents HS 15-17 | Broad",
    "Ad ID": "120210000000111", "Ad name": "Cut from team hook v1", "Amount spent (USD)": "42.17", Impressions: "3810", Reach: "2950", "Link clicks": "41", "Landing page views": "", Leads: "6",
    Results: "6", "Result indicator": "actions:onsite_conversion.lead_grouped", "Attribution setting": "7-day click or 1-day view", Objective: "OUTCOME_LEADS", "Channel (prospecting/retargeting)": "",
    "Targeting temperature": "cold", Audience: "Parents of HS athletes, US", Creative: "UGC parent testimonial", Format: "video", Hook: "Cut from the team?", Angle: "Second chance", Offer: "placement" }],
};

const metaPeriodReach: ImportKind = {
  kind: "meta_period_reach", source: "meta_ads", label: "Meta Ads — reach for a period (campaign / ad set / ad)",
  description: "Export WITHOUT a day breakdown for one exact date range. Reach and frequency are shown only for that range and level.",
  fields: [
    { key: "level", label: "Level", type: "enum", values: ["campaign", "ad_set", "ad"], required: true },
    S("native_id", "ID", { required: true, aliases: ["Campaign ID", "Ad set ID", "Ad ID"] }),
    { key: "date_start", label: "Reporting starts", type: "date", required: true }, { key: "date_stop", label: "Reporting ends", type: "date", required: true },
    { key: "reach", label: "Reach", type: "int", required: true }, { key: "impressions", label: "Impressions", type: "int" }, { key: "frequency", label: "Frequency", type: "number" },
  ],
  async write(ctx, r) {
    return (await upsert(ctx.tx, "ad_period_reach", { business_id: ctx.businessId, level: r.level, native_id: r.native_id, date_start: r.date_start, date_stop: r.date_stop,
      reach: r.reach, impressions: r.impressions, frequency: r.frequency, import_id: ctx.importId }, ["business_id", "level", "native_id", "date_start", "date_stop"], { returnId: false, meta: ["import_id"] })).op;
  },
  example: [{ Level: "campaign", ID: "120210000000001", "Reporting starts": "2026-12-01", "Reporting ends": "2026-12-07", Reach: "18250", Impressions: "31002", Frequency: "1.70" }],
};

const leadFields = (): FieldDef[] => [
  S("parent_name", "Parent / buyer name", { aliases: ["full_name", "Full name", "name"], pii: true }),
  S("email", "Email", { aliases: ["parent_email", "Email address"], pii: true }),
  S("phone", "Phone", { aliases: ["phone_number", "Phone number"], pii: true }),
  S("athlete_name", "Athlete name", { pii: true }), { key: "grad_year", label: "Grad year", type: "int", aliases: ["graduation year", "class of"] },
  S("sport", "Sport"), S("how_heard", "How did you hear about us?", { aliases: ["how_did_you_hear", "referral source", "source (self-reported)"] }),
  { key: "qualification", label: "Qualified", type: "enum", values: ["qualified", "disqualified", "unknown", "yes", "no"] },
  { key: "qualified_at", label: "Qualified at", type: "datetime", localTime: true }, S("disqualify_reason", "Disqualify reason"),
];
const qual = (q: string | null) => (q === "yes" ? "qualified" : q === "no" ? "disqualified" : q ?? undefined);

async function writeLead(ctx: Ctx, r: Row, sourceSystem: string, nativeId: string, offer: "placement" | "plus", at: Date) {
  const { tx, businessId: b } = ctx;
  const res = await resolveAccount(tx, b, { ref: r.lead_ref, email: r.email, phone: r.phone, name: r.parent_name, role: "parent", create: true });
  const adId = r.ad_id ? await ensureAd(ctx, r) : null;
  const existing = await tx`select external_ref from leads where business_id = ${b} and source_system = ${sourceSystem} and native_lead_id = ${nativeId}`;
  const ref = (existing[0]?.externalRef as string) ?? r.lead_ref ?? opaqueRef("L");
  const ch = channelFromUtm(r.utm_source, r.utm_medium);
  const lead = await upsert(tx, "leads", {
    business_id: b, offer_id: ctx.offers[offer], account_id: res.accountId, person_id: res.personId, external_ref: ref, source_system: sourceSystem, native_lead_id: nativeId,
    form_id: r.form_id ?? null, ad_native_id: r.ad_id ?? null, ad_set_native_id: r.adset_id ?? null, campaign_native_id: r.campaign_id ?? null, ad_id: adId,
    is_organic: r.is_organic ?? null, created_at: at, first_utm_source: r.utm_source ?? null, first_utm_medium: r.utm_medium ?? null, first_utm_campaign: r.utm_campaign ?? null,
    first_utm_content: r.utm_content ?? null, first_link_code: r.link_code ?? null, self_reported_source: r.how_heard ?? null,
    lifecycle_temperature: r.lifecycle_temperature ?? (ch === "email" || ch === "telegram" || ch === "sms" ? "warm" : undefined),
    qualification: qual(r.qualification), qualified_at: r.qualified_at ?? (qual(r.qualification) === "qualified" ? at : undefined), disqualify_reason: r.disqualify_reason ?? undefined,
    import_id: ctx.importId, updated_at: new Date(),
  }, ["business_id", "source_system", "native_lead_id"], { keepExisting: ["account_id", "person_id", "qualified_at", "disqualify_reason"] });
  if (res.status === "ambiguous") await queueReview(tx, b, "lead", lead.id!, "Email and phone match different families", res.candidates);
  if (res.accountId && r.athlete_name) await addPerson(tx, b, res.accountId, "athlete", r.athlete_name, { gradYear: r.grad_year, sport: r.sport });
  if (offer === "placement") await ensurePlacementDeal(ctx, res.accountId, lead.id!, ref, at);
  return lead.op;
}

const metaLeads: ImportKind = {
  kind: "meta_leads", source: "meta_leads", label: "Meta Instant Form leads",
  description: "Lead-level submissions from Instant Forms (Ads Manager → Forms Library → Download, or the Lead Ads API). Keeps the native lead ID and form/ad/ad set/campaign IDs. No website visit required.",
  dateField: "created_time",
  fields: [
    S("lead_id", "Lead ID", { required: true, aliases: ["id"] }), { key: "created_time", label: "Created time", type: "datetime", required: true },
    S("form_id", "Form ID"), S("ad_id", "Ad ID"), S("ad_name", "Ad name"), S("adset_id", "Ad set ID"), S("adset_name", "Ad set name"), S("campaign_id", "Campaign ID"),
    S("campaign_name", "Campaign name"), { key: "is_organic", label: "Is organic", type: "bool" }, S("offer", "Offer"), ...leadFields(),
  ],
  async write(ctx, r) {
    const offer = offerFrom(r.offer ?? r.campaign_name, "placement")!;
    return writeLead(ctx, r, "meta_instant_form", String(r.lead_id), offer, r.created_time);
  },
  example: [{ "Lead ID": "1088812345678901", "Created time": "2026-12-02T18:22:05+0000", "Form ID": "771234567890", "Ad ID": "120210000000111", "Ad name": "Cut from team hook v1",
    "Ad set ID": "120210000000011", "Ad set name": "Prospecting | Parents HS 15-17 | Broad", "Campaign ID": "120210000000001", "Campaign name": "Placement | Leads | Instant Form",
    "Is organic": "false", Offer: "placement", "Parent / buyer name": "Sample Parent", Email: "parent@example.com", Phone: "(555) 010-0000", "Athlete name": "Sample Athlete",
    "Grad year": "2028", Sport: "Baseball", "How did you hear about us?": "Instagram ad", Qualified: "", "Qualified at": "", "Disqualify reason": "" }],
};

const applications: ImportKind = {
  kind: "applications", source: "typeform", label: "Website applications (Typeform or lead sheet)",
  description: "One row per application. Keep the hidden fields: utm_*, link code and lead_ref (opaque ID). Qualification can be filled here or later in Outcomes.",
  dateField: "submitted_at",
  fields: [
    S("response_id", "Response ID", { required: true, aliases: ["Response Id", "#", "token", "Submission ID"] }),
    { key: "submitted_at", label: "Submitted at", type: "datetime", required: true, aliases: ["Submit Date (UTC)", "Submitted At"] },
    S("offer", "Offer", { help: "placement or plus; defaults to placement" }), S("lead_ref", "lead_ref (hidden field)"), ...UTM(), ...leadFields(),
    S("source_system", "Source system", { help: "typeform (default) or lead_sheet" }),
  ],
  async write(ctx, r) {
    return writeLead(ctx, r, r.source_system ?? "typeform", String(r.response_id), offerFrom(r.offer, "placement")!, r.submitted_at);
  },
  example: [{ "Response ID": "tf_8x9a7b", "Submitted at": "2026-12-03T04:10:00Z", Offer: "placement", "lead_ref (hidden field)": "", utm_source: "instagram", utm_medium: "social",
    utm_campaign: "placement-eval", utm_content: "ig-story-20261202-01", "Link / content ID": "ig-story-20261202-01", "Parent / buyer name": "Sample Parent B", Email: "parentb@example.com",
    Phone: "", "Athlete name": "Sample Athlete B", "Grad year": "2027", Sport: "Softball", "How did you hear about us?": "Coach told us", Qualified: "yes", "Qualified at": "2026-12-03 09:00",
    "Disqualify reason": "", "Source system": "typeform" }],
};

const STAGE_VALUES = ["applied", "qualified", "evaluation_sent", "call_booked", "call_attended", "offer_made", "deposit_paid", "committed", "placement_completed", "lost",
  "free_member", "trial_started", "first_payment", "renewed"];
const outcomes: ImportKind = {
  kind: "outcomes", source: "crm", label: "Pipeline outcomes sheet (evaluations, offers, losses)",
  description: "One row per stage change. Identify the deal with lead_ref (preferred) or email. The latest row sets the current stage; every row keeps its timestamp and who changed it.",
  dateField: "occurred_at",
  fields: [
    S("lead_ref", "lead_ref / deal ref"), S("email", "Email", { pii: true }), S("offer", "Offer"),
    { key: "stage", label: "Stage", type: "enum", values: STAGE_VALUES, required: true },
    { key: "occurred_at", label: "Occurred at", type: "datetime", localTime: true, required: true },
    S("changed_by", "Changed by"), S("owner", "Owner"), S("next_action", "Next action"), { key: "next_action_due", label: "Next action due", type: "date" }, S("loss_reason", "Loss reason"),
  ],
  async write(ctx, r) {
    const { tx, businessId: b } = ctx;
    const res = await resolveAccount(tx, b, { ref: r.lead_ref, email: r.email });
    const offer = offerFrom(r.offer, "placement")!;
    let dealId: string | null = null;
    if (r.lead_ref) { const d = await tx`select id from deals where business_id = ${b} and (external_ref = ${r.lead_ref} or lead_id in (select id from leads where external_ref = ${r.lead_ref}))`; dealId = (d[0]?.id as string) ?? null; }
    if (!dealId && res.accountId) {
      const d = await tx`select id from deals where business_id = ${b} and account_id = ${res.accountId} and offer_id = ${ctx.offers[offer]} order by created_at desc`;
      if (d.length > 1) throw new Error("Several deals match this email — add lead_ref");
      dealId = (d[0]?.id as string) ?? null;
    }
    if (!dealId) throw new Error("No deal found for this lead_ref/email — import the application first");
    const by = r.changed_by ?? ctx.user;
    const [before] = await tx`select stage_code, status, owner, next_action, next_action_due, loss_reason from deals where id = ${dealId}`;
    let op: Op = "unchanged";
    if (r.stage !== "lost") {
      const ins = await tx`insert into stage_events (business_id, deal_id, stage_code, occurred_at, source, changed_by) values (${b}, ${dealId}, ${r.stage}, ${r.occurred_at}, 'import:outcomes', ${by})
        on conflict (deal_id, stage_code) do update set occurred_at = least(stage_events.occurred_at, excluded.occurred_at) where stage_events.occurred_at > excluded.occurred_at returning (xmax = 0) as inserted`;
      if (ins.length) op = ins[0].inserted ? "inserted" : "updated";
    }
    const status = r.stage === "lost" ? "lost" : ["deposit_paid", "committed", "placement_completed", "first_payment", "renewed"].includes(r.stage) ? "won" : (before.status as string) === "won" ? "won" : "open";
    const upd = { stage_code: r.stage === "lost" ? before.stageCode : r.stage, status, owner: r.owner ?? before.owner, next_action: r.next_action ?? before.nextAction,
      next_action_due: r.next_action_due ?? before.nextActionDue, loss_reason: r.loss_reason ?? before.lossReason };
    const changed = Object.entries(upd).filter(([k, v]) => String((before as Row)[k.replace(/_([a-z])/g, (_, c) => c.toUpperCase())] ?? "") !== String(v ?? ""));
    if (changed.length) {
      await tx`update deals set stage_code = ${upd.stage_code as string}, status = ${upd.status}, owner = ${upd.owner as string}, next_action = ${upd.next_action as string},
        next_action_due = ${upd.next_action_due as string}, loss_reason = ${upd.loss_reason as string}, updated_at = now(), updated_by = ${by},
        won_at = case when ${status} = 'won' then coalesce(won_at, ${r.occurred_at}) else won_at end,
        lost_at = case when ${status} = 'lost' then coalesce(lost_at, ${r.occurred_at}) else lost_at end where id = ${dealId}`;
      for (const [k, v] of changed) await audit(tx, b, "deals", dealId, k, (before as Row)[k.replace(/_([a-z])/g, (_, c) => c.toUpperCase())], v, by);
      if (op === "unchanged") op = "updated";
    }
    return op;
  },
  example: [{ "lead_ref / deal ref": "L_abc123", Email: "", Offer: "placement", Stage: "evaluation_sent", "Occurred at": "2026-12-04 10:30", "Changed by": "Chase", Owner: "Chase",
    "Next action": "Text to book review call", "Next action due": "2026-12-06", "Loss reason": "" }],
};

const calendly: ImportKind = {
  kind: "calendly", source: "calendly", label: "Calendly bookings (cancellations, reschedules, attendance)",
  description: "One row per invitee. A reschedule marks the old invitee 'rescheduled' and creates the new one, so only one appointment counts. Attendance comes only from an explicit outcome or Calendly's no-show mark; blank stays Unknown.",
  dateField: "start_time",
  fields: [
    S("invitee_id", "Invitee UUID", { required: true, aliases: ["invitee uri", "Invitee ID", "uuid"] }), S("event_type", "Event type", { aliases: ["Event Type Name"] }),
    { key: "booked_at", label: "Booked at", type: "datetime", aliases: ["Invitee Created At", "created_at"] },
    { key: "start_time", label: "Start time", type: "datetime", required: true, aliases: ["Start Date & Time", "Event Start Time"] },
    { key: "status", label: "Status", type: "enum", values: ["active", "scheduled", "canceled", "cancelled", "rescheduled"] },
    { key: "canceled_at", label: "Canceled at", type: "datetime" }, S("rescheduled_to", "Rescheduled to (new invitee UUID)"), S("old_invitee", "Rescheduled from (old invitee UUID)"),
    S("email", "Invitee email", { pii: true, aliases: ["Invitee Email"] }), S("name", "Invitee name", { pii: true, aliases: ["Invitee Name"] }),
    S("lead_ref", "lead_ref", { aliases: ["utm_content", "salesforce_uuid", "Tracking ID"] }),
    { key: "outcome", label: "Outcome", type: "enum", values: ["attended", "no_show", "unknown"], aliases: ["Attendance"] },
    { key: "no_show", label: "Marked as no-show", type: "bool", aliases: ["No Show"] },
    { key: "qualified", label: "Qualified call", type: "bool" }, S("recorded_by", "Outcome recorded by"),
  ],
  async write(ctx, r) {
    const { tx, businessId: b } = ctx;
    const res = await resolveAccount(tx, b, { ref: r.lead_ref, email: r.email, name: r.name });
    let dealId: string | null = null; let leadId: string | null = null;
    if (res.accountId) { const d = await placementDealFor(ctx, res.accountId, r.lead_ref); dealId = d.dealId; }
    if (dealId) { const [d] = await tx`select lead_id from deals where id = ${dealId}`; leadId = (d?.leadId as string) ?? null; }
    const st = r.status === "canceled" || r.status === "cancelled" ? "canceled" : r.status === "rescheduled" || r.rescheduled_to ? "rescheduled" : "scheduled";
    const outcome = r.outcome && r.outcome !== "unknown" ? r.outcome : r.no_show === true ? "no_show" : undefined;
    const ap = await upsert(tx, "appointments", {
      business_id: b, deal_id: dealId, lead_id: leadId, source: "calendly", native_id: String(r.invitee_id), event_type: r.event_type ?? null, booked_at: r.booked_at ?? null,
      scheduled_start: r.start_time, status: st, rescheduled_to_native_id: r.rescheduled_to ?? null, canceled_at: r.canceled_at ?? null,
      outcome, qualified: r.qualified ?? undefined, outcome_recorded_by: outcome ? r.recorded_by ?? ctx.user : undefined, outcome_recorded_at: outcome ? new Date() : undefined, import_id: ctx.importId,
    }, ["business_id", "source", "native_id"], { keepExisting: ["deal_id", "lead_id", "qualified", "outcome_recorded_by", "outcome_recorded_at"] });
    if (r.old_invitee) await tx`update appointments set status = 'rescheduled', rescheduled_to_native_id = ${String(r.invitee_id)} where business_id = ${b} and source = 'calendly' and native_id = ${r.old_invitee} and status <> 'rescheduled'`;
    if (!dealId && st === "scheduled") await queueReview(tx, b, "appointment", ap.id!, res.status === "ambiguous" ? "Invitee matches several families" : "Booking not matched to a placement deal", res.candidates);
    return ap.op;
  },
  example: [{ "Invitee UUID": "inv_8d1f0c", "Event type": "Placement review call", "Booked at": "2026-12-04T19:00:00Z", "Start time": "2026-12-07T01:00:00Z", Status: "active", "Canceled at": "",
    "Rescheduled to (new invitee UUID)": "", "Rescheduled from (old invitee UUID)": "", "Invitee email": "parentb@example.com", "Invitee name": "Sample Parent B", lead_ref: "",
    Outcome: "", "Marked as no-show": "", "Qualified call": "", "Outcome recorded by": "" }],
};

// ------------------------------------------------------------------------------------------------ money

function planFor(ctx: Ctx, r: Row, amountCents: number, offer: "placement" | "plus" | null): PlanRow | undefined {
  if (r.price_id) { const p = ctx.plans.find((x) => x.stripePriceIds.includes(r.price_id)); if (p) return p; }
  if (r.plan) { const p = ctx.plans.find((x) => x.code === r.plan); if (p) return p; }
  const d = String(r.description ?? "").toLowerCase();
  const plusPlans = ctx.plans.filter((p) => p.offerId === ctx.offers.plus);
  if (offer !== "placement") {
    if (/six|6.?month/.test(d)) return plusPlans.find((p) => p.intervalMonths === 6);
    if (/month/.test(d)) return plusPlans.find((p) => p.intervalMonths === 1);
    const byAmt = plusPlans.filter((p) => p.priceCents === amountCents);
    if (byAmt.length === 1) return byAmt[0];
  }
  return undefined;
}

/** Shared payment writer for Stripe CSV, Stripe API and offline entries. */
export async function writePayment(ctx: Ctx, r: Row, source: "stripe" | "offline"): Promise<Op> {
  const { tx, businessId: b } = ctx;
  const amount = r.amount as number;
  const res = await resolveAccount(tx, b, { ref: r.lead_ref, email: r.email, name: r.customer_name, create: source === "stripe" && !!r.email && r.status !== "failed", role: "buyer" });
  let offer = offerFrom(r.offer) ?? offerFrom(r.description);
  let plan = planFor(ctx, r, amount, offer);
  if (!offer && plan) offer = plan.offerId === ctx.offers.plus ? "plus" : "placement";
  if (!offer && amount >= 50000) offer = "placement";
  let dealId: string | null = null; let installmentId: string | null = null; let subId: string | null = null; let match: "matched" | "unmatched" | "review" = res.accountId ? "matched" : "unmatched";
  let kind: string | null = r.kind ?? null;
  if (offer === "placement" && res.accountId) {
    const d = await placementDealFor(ctx, res.accountId, r.lead_ref);
    dealId = d.dealId;
    if (d.ambiguous.length) match = "review";
    if (dealId) {
      const inst = await tx`select i.id, i.seq from installments i join agreements a on a.id = i.agreement_id where a.deal_id = ${dealId}
        and i.status not in ('waived','canceled') and not exists (select 1 from payments p where p.installment_id = i.id and p.status = 'succeeded' and p.superseded_by_payment_id is null and p.native_id <> ${String(r.payment_id)})
        order by i.seq limit 1`;
      installmentId = (inst[0]?.id as string) ?? null;
      if (!kind) {
        const prior = await tx`select 1 from payments where deal_id = ${dealId} and status = 'succeeded' and superseded_by_payment_id is null and native_id <> ${String(r.payment_id)} and paid_at < ${r.paid_at} limit 1`;
        kind = prior.length ? "placement_installment" : "placement_deposit";
      }
    }
  }
  if (offer === "plus") {
    if (r.subscription_id) { const s = await tx`select id from subscriptions where business_id = ${b} and native_id = ${r.subscription_id}`; subId = (s[0]?.id as string) ?? null; }
    if (!subId && res.accountId && plan && r.status !== "failed") {
      // A one-time Plus purchase without a Stripe subscription is a term: renewal terms come from the plan (unknown unless configured).
      const end = new Date(r.paid_at.getTime()); end.setUTCMonth(end.getUTCMonth() + (plan.intervalMonths ?? 1));
      const s = await upsert(tx, "subscriptions", { business_id: b, offer_id: ctx.offers.plus, plan_id: plan.id, account_id: res.accountId, source: "payment", native_id: `pay:${r.payment_id}`,
        price_cents: amount, interval_months: plan.intervalMonths ?? 1, renewal_mode: r.renewal_mode ?? plan.defaultRenewalMode ?? "unknown",
        renewal_mode_source: r.renewal_mode ? "import_field" : plan.defaultRenewalMode && plan.defaultRenewalMode !== "unknown" ? "stripe_price" : "unset",
        status: "active", started_at: r.paid_at, current_period_start: r.paid_at, current_period_end: end, import_id: ctx.importId }, ["business_id", "source", "native_id"]);
      subId = s.id;
    }
    if (!kind) {
      const prior = res.accountId ? await tx`select 1 from payments where business_id = ${b} and account_id = ${res.accountId} and offer_id = ${ctx.offers.plus} and status = 'succeeded' and native_id <> ${String(r.payment_id)} and paid_at < ${r.paid_at} limit 1` : [];
      const isSubscription = !!r.subscription_id;
      kind = isSubscription ? (prior.length ? "sub_renewal" : "sub_first") : prior.length ? "pass_repurchase" : "pass_purchase";
    }
  }
  const p = await upsert(tx, "payments", {
    business_id: b, offer_id: offer ? ctx.offers[offer] : null, account_id: res.accountId, deal_id: dealId, subscription_id: subId, installment_id: installmentId, plan_id: plan?.id ?? null,
    source, native_id: String(r.payment_id), status: r.status ?? "succeeded", kind: kind ?? "other", amount_cents: amount, tax_cents: r.tax ?? 0, fee_cents: r.fee ?? null, paid_at: r.paid_at,
    description: r.description ?? null, customer_email_norm: normEmail(r.email), external_ref: r.lead_ref ?? null, match_status: match, recorded_by: source === "offline" ? r.recorded_by ?? ctx.user : null,
    import_id: ctx.importId,
  }, ["business_id", "source", "native_id"], { keepExisting: ["account_id", "deal_id", "subscription_id", "installment_id", "offer_id", "plan_id"] });
  if (match !== "matched") await queueReview(tx, b, "payment", p.id!, res.status === "ambiguous" ? "Payer matches several families" : match === "review" ? "Several open placement deals for this family" : "Payment not matched to a customer", res.candidates);
  if (source === "stripe" && res.accountId && r.status !== "failed") await reconcileOffline(ctx, p.id!, res.accountId, amount, r.paid_at);
  if (amount > 0 && r.amount_refunded > 0 && source === "stripe") {
    await upsert(tx, "refunds", { business_id: b, payment_id: p.id, source: "stripe", native_id: `${r.payment_id}:refund`, amount_cents: r.amount_refunded, status: "succeeded",
      processed_at: r.refunded_at ?? r.paid_at, import_id: ctx.importId }, ["business_id", "source", "native_id"]);
  }
  return p.op;
}

/** An offline entry for the same account and amount within 10 days is superseded by the imported Stripe charge. */
async function reconcileOffline(ctx: Ctx, stripePaymentId: string, accountId: string, amount: number, at: Date) {
  const c = await ctx.tx`select id from payments where business_id = ${ctx.businessId} and source = 'offline' and account_id = ${accountId} and amount_cents = ${amount}
    and superseded_by_payment_id is null and abs(extract(epoch from paid_at - ${at}::timestamptz)) < 864000`;
  if (c.length === 1) await ctx.tx`update payments set superseded_by_payment_id = ${stripePaymentId} where id = ${c[0].id as string}`;
  else if (c.length > 1) await queueReview(ctx.tx, ctx.businessId, "payment", stripePaymentId, "Several offline entries could be this Stripe charge", c.map((x) => x.id));
}

const stripePayments: ImportKind = {
  kind: "stripe_payments", source: "stripe", label: "Stripe payments (charges)",
  description: "Stripe Dashboard → Payments → Export (all columns), or the API sync. Successful and failed charges; refunded amounts become refund rows. Put lead_ref, offer and plan in Checkout/Payment Link metadata where possible.",
  dateField: "paid_at",
  fields: [
    S("payment_id", "Payment ID", { required: true, aliases: ["id", "Charge ID", "PaymentIntent ID"] }),
    { key: "paid_at", label: "Created (UTC)", type: "datetime", required: true, aliases: ["Created date (UTC)", "Created date", "created"] },
    { key: "amount", label: "Amount", type: "money", required: true }, { key: "amount_refunded", label: "Amount refunded", type: "money" },
    { key: "refunded_at", label: "Refunded date (UTC)", type: "datetime" }, { key: "fee", label: "Fee", type: "money" }, { key: "tax", label: "Tax", type: "money", aliases: ["Taxes", "Tax amount"] },
    { key: "status", label: "Status", type: "enum", values: ["succeeded", "paid", "failed", "refunded", "pending", "canceled"] },
    S("email", "Customer email", { pii: true, aliases: ["Customer Email", "Receipt email"] }), S("customer_name", "Customer name", { pii: true, aliases: ["Customer Description"] }),
    S("description", "Description"), S("invoice_id", "Invoice ID"), S("subscription_id", "Subscription ID", { aliases: ["Subscription"] }), S("price_id", "Price ID"),
    S("lead_ref", "lead_ref (metadata)", { aliases: ["lead_ref", "client_reference_id"] }), S("offer", "offer (metadata)"), S("plan", "plan (metadata)"),
    { key: "kind", label: "Payment kind", type: "enum", values: ["placement_deposit", "placement_installment", "placement_other", "sub_first", "sub_renewal", "pass_purchase", "pass_repurchase", "other"] },
    { key: "renewal_mode", label: "renewal_mode (metadata)", type: "enum", values: ["auto", "fixed", "unknown"] },
  ],
  async write(ctx, r) {
    const status = r.status === "failed" || r.status === "canceled" ? "failed" : r.status === "pending" ? "pending" : "succeeded";
    return writePayment(ctx, { ...r, status, amount_refunded: r.amount_refunded ?? 0 }, "stripe");
  },
  example: [{ "Payment ID": "ch_3Qexample0001", "Created (UTC)": "2026-12-08 21:14:00", Amount: "3000.00", "Amount refunded": "0.00", "Refunded date (UTC)": "", Fee: "87.30", Tax: "0",
    Status: "Paid", "Customer email": "parentb@example.com", "Customer name": "Sample Parent B", Description: "All-In Placement deposit", "Invoice ID": "", "Subscription ID": "",
    "Price ID": "", "lead_ref (metadata)": "", "offer (metadata)": "placement", "plan (metadata)": "placement_standard", "Payment kind": "", "renewal_mode (metadata)": "" }],
};

const offlinePayments: ImportKind = {
  kind: "offline_payments", source: "offline", label: "Authorized offline payments (Zelle, check, cash)",
  description: "Payments that never touch Stripe. If the same payment later arrives from Stripe (same family, amount, within 10 days) the offline entry is superseded so it is never counted twice.",
  dateField: "paid_at",
  fields: [
    S("payment_id", "Entry ID", { required: true }), { key: "paid_at", label: "Paid on", type: "datetime", localTime: true, required: true },
    { key: "amount", label: "Amount", type: "money", required: true }, S("email", "Payer email", { pii: true }), S("lead_ref", "lead_ref"),
    S("offer", "Offer", { required: true }), S("plan", "Plan code"), S("description", "Method / note"), S("recorded_by", "Recorded by", { required: true }),
    { key: "kind", label: "Payment kind", type: "enum", values: ["placement_deposit", "placement_installment", "placement_other", "sub_first", "sub_renewal", "pass_purchase", "pass_repurchase", "other"] },
  ],
  async write(ctx, r) { return writePayment(ctx, { ...r, status: "succeeded" }, "offline"); },
  example: [{ "Entry ID": "off-2026-12-001", "Paid on": "2026-12-09", Amount: "3000", "Payer email": "parentb@example.com", lead_ref: "", Offer: "placement", "Plan code": "",
    "Method / note": "Zelle", "Recorded by": "Chase", "Payment kind": "placement_installment" }],
};

const stripeRefunds: ImportKind = {
  kind: "stripe_refunds", source: "stripe", label: "Stripe refunds",
  description: "Only succeeded refunds reduce cash. Partial refunds are fine; a refund can never remove more than its payment brought in.",
  dateField: "created",
  fields: [S("refund_id", "Refund ID", { required: true, aliases: ["id"] }), S("payment_id", "Charge ID", { required: true, aliases: ["Charge", "charge"] }),
    { key: "amount", label: "Amount", type: "money", required: true }, { key: "created", label: "Created (UTC)", type: "datetime", required: true, aliases: ["Created date (UTC)"] },
    { key: "status", label: "Status", type: "enum", values: ["succeeded", "pending", "failed", "canceled"] }, S("reason", "Reason")],
  async write(ctx, r) {
    const p = await ctx.tx`select id from payments where business_id = ${ctx.businessId} and source = 'stripe' and native_id = ${r.payment_id}`;
    if (!p.length) throw new Error(`Payment ${r.payment_id} not imported yet`);
    // a refund that arrived via the payment export's "amount refunded" is replaced by the real refund row
    await ctx.tx`delete from refunds where business_id = ${ctx.businessId} and source = 'stripe' and native_id = ${r.payment_id + ":refund"}`;
    return (await upsert(ctx.tx, "refunds", { business_id: ctx.businessId, payment_id: p[0].id, source: "stripe", native_id: r.refund_id, amount_cents: r.amount, status: r.status ?? "succeeded",
      processed_at: r.created, reason: r.reason ?? null, import_id: ctx.importId }, ["business_id", "source", "native_id"])).op;
  },
  example: [{ "Refund ID": "re_3Qexample0001", "Charge ID": "ch_3Qexample0001", Amount: "500.00", "Created (UTC)": "2026-12-18 17:00:00", Status: "succeeded", Reason: "requested_by_customer" }],
};

const stripeDisputes: ImportKind = {
  kind: "stripe_disputes", source: "stripe", label: "Stripe disputes",
  description: "Funds withdrawn reduce cash when withdrawn; a won dispute is reported as a reversal when funds are reinstated.",
  fields: [S("dispute_id", "Dispute ID", { required: true, aliases: ["id"] }), S("payment_id", "Charge ID", { required: true }), { key: "amount", label: "Amount", type: "money", required: true },
    { key: "fee", label: "Dispute fee", type: "money" }, { key: "status", label: "Status", type: "enum", values: ["open", "won", "lost", "needs_response", "under_review", "warning_closed"] },
    { key: "opened_at", label: "Created (UTC)", type: "datetime", required: true }, { key: "withdrawn_at", label: "Funds withdrawn at", type: "datetime" },
    { key: "reinstated_at", label: "Funds reinstated at", type: "datetime" }, { key: "closed_at", label: "Closed at", type: "datetime" }],
  async write(ctx, r) {
    const p = await ctx.tx`select id from payments where business_id = ${ctx.businessId} and source = 'stripe' and native_id = ${r.payment_id}`;
    if (!p.length) throw new Error(`Payment ${r.payment_id} not imported yet`);
    const status = r.status === "won" || r.status === "warning_closed" ? "won" : r.status === "lost" ? "lost" : "open";
    return (await upsert(ctx.tx, "disputes", { business_id: ctx.businessId, payment_id: p[0].id, source: "stripe", native_id: r.dispute_id, amount_cents: r.amount, fee_cents: r.fee ?? 0, status,
      opened_at: r.opened_at, funds_withdrawn_at: r.withdrawn_at, funds_reinstated_at: r.reinstated_at, closed_at: r.closed_at, import_id: ctx.importId }, ["business_id", "source", "native_id"])).op;
  },
  example: [{ "Dispute ID": "dp_example01", "Charge ID": "ch_3Qexample0001", Amount: "20.00", "Dispute fee": "15.00", Status: "lost", "Created (UTC)": "2026-12-10 10:00:00",
    "Funds withdrawn at": "2026-12-10 10:00:00", "Funds reinstated at": "", "Closed at": "2026-12-28 10:00:00" }],
};

const stripeSubscriptions: ImportKind = {
  kind: "stripe_subscriptions", source: "stripe", label: "Stripe subscriptions (Plus)",
  description: "Stripe Dashboard → Subscriptions → Export, or API sync. Renewal terms come from an explicit renewal_mode column, else the price mapping on the plan, else the Stripe subscription itself (recurring and not set to cancel at the first period end = auto-renewing).",
  dateField: "created",
  fields: [
    S("subscription_id", "Subscription ID", { required: true, aliases: ["id"] }), S("email", "Customer email", { pii: true, aliases: ["Customer Email"] }), S("customer_name", "Customer name", { pii: true }),
    S("lead_ref", "lead_ref (metadata)"), S("price_id", "Price ID", { aliases: ["Plan ID", "Plan"] }), S("plan", "plan (metadata)"),
    { key: "amount", label: "Amount", type: "money", aliases: ["Plan amount", "Price amount"] }, { key: "interval_months", label: "Interval months", type: "int" },
    S("interval", "Interval", { aliases: ["Plan interval"] }), { key: "interval_count", label: "Interval count", type: "int", aliases: ["Plan interval count"] },
    { key: "quantity", label: "Quantity / seats", type: "int", aliases: ["Quantity"] },
    { key: "status", label: "Status", type: "enum", values: ["trialing", "active", "past_due", "canceled", "unpaid", "incomplete", "incomplete_expired", "paused", "expired"], required: true },
    { key: "created", label: "Created (UTC)", type: "datetime", required: true, aliases: ["Created (UTC)", "Start Date (UTC)", "start_date"] },
    { key: "trial_start", label: "Trial start (UTC)", type: "datetime" }, { key: "trial_end", label: "Trial end (UTC)", type: "datetime" },
    { key: "period_start", label: "Current period start (UTC)", type: "datetime" }, { key: "period_end", label: "Current period end (UTC)", type: "datetime" },
    { key: "cancel_at_period_end", label: "Cancel at period end", type: "bool" }, { key: "cancel_at", label: "Cancel at (UTC)", type: "datetime" },
    { key: "canceled_at", label: "Canceled at (UTC)", type: "datetime" }, { key: "ended_at", label: "Ended at (UTC)", type: "datetime" },
    { key: "renewal_mode", label: "renewal_mode", type: "enum", values: ["auto", "fixed", "unknown"] }, S("replaces", "Replaces subscription ID"),
  ],
  async write(ctx, r) {
    const { tx, businessId: b } = ctx;
    const res = await resolveAccount(tx, b, { ref: r.lead_ref, email: r.email, name: r.customer_name, create: !!r.email, role: "buyer" });
    const months = r.interval_months ?? (r.interval ? (/year/.test(r.interval) ? 12 : /month/.test(r.interval) ? 1 : 1) * (r.interval_count ?? 1) : undefined);
    const plan = (r.price_id && ctx.plans.find((p) => p.stripePriceIds.includes(r.price_id))) || (r.plan && ctx.plans.find((p) => p.code === r.plan)) ||
      ctx.plans.find((p) => p.offerId === ctx.offers.plus && (months ? p.intervalMonths === months : p.priceCents === r.amount));
    if (!plan) throw new Error("Could not identify the Plus plan — add the Stripe price ID to the plan in Settings or a plan column");
    let mode: string; let modeSource: string;
    if (r.renewal_mode) { mode = r.renewal_mode; modeSource = "import_field"; }
    else if (r.price_id && plan.stripePriceIds.includes(r.price_id) && plan.defaultRenewalMode && plan.defaultRenewalMode !== "unknown") { mode = plan.defaultRenewalMode; modeSource = "stripe_price"; }
    else if (r.cancel_at && r.period_end && Math.abs(r.cancel_at.getTime() - r.period_end.getTime()) < 86400000 && !r.canceled_at) { mode = "fixed"; modeSource = "stripe_subscription"; }
    else { mode = "auto"; modeSource = "stripe_subscription"; }
    const status = r.status === "incomplete_expired" ? "expired" : r.status === "paused" ? "past_due" : r.status;
    const s = await upsert(tx, "subscriptions", {
      business_id: b, offer_id: ctx.offers.plus, plan_id: plan.id, account_id: res.accountId, source: "stripe", native_id: r.subscription_id,
      price_cents: r.amount ?? plan.priceCents, interval_months: months ?? plan.intervalMonths ?? 1, renewal_mode: mode, renewal_mode_source: modeSource, seats: r.quantity ?? 1, status,
      trial_start: r.trial_start, trial_end: r.trial_end, started_at: r.created, current_period_start: r.period_start, current_period_end: r.period_end,
      cancel_at_period_end: r.cancel_at_period_end ?? false, cancel_requested_at: r.canceled_at ?? (r.cancel_at_period_end ? r.period_start ?? null : null),
      ended_at: r.ended_at, replaces_native_id: r.replaces ?? null, import_id: ctx.importId, updated_at: new Date(),
    }, ["business_id", "source", "native_id"], { keepExisting: ["account_id"] });
    if (!res.accountId) await queueReview(tx, b, "subscription", s.id!, res.status === "ambiguous" ? "Subscriber matches several families" : "Subscription not matched to a customer", res.candidates);
    if (r.trial_start) await tx`insert into subscription_events (business_id, subscription_id, type, occurred_at) values (${b}, ${s.id!}, 'trial_started', ${r.trial_start}) on conflict do nothing`;
    if (r.ended_at) await tx`insert into subscription_events (business_id, subscription_id, type, occurred_at) values (${b}, ${s.id!}, ${mode === "auto" ? "canceled" : "expired"}, ${r.ended_at}) on conflict do nothing`;
    if (r.status === "past_due" && r.period_start) await tx`insert into subscription_events (business_id, subscription_id, type, occurred_at) values (${b}, ${s.id!}, 'payment_failed', ${r.period_start}) on conflict do nothing`;
    // link existing payments that carry this subscription in their description/invoice
    await tx`update payments set subscription_id = ${s.id!} where business_id = ${b} and subscription_id is null and account_id = ${res.accountId} and offer_id = ${ctx.offers.plus}
      and paid_at >= ${r.created} and native_id in (select native_id from payments where description ilike ${"%" + r.subscription_id + "%"})`;
    return s.op;
  },
  example: [{ "Subscription ID": "sub_1Qexample01", "Customer email": "member@example.com", "Customer name": "Sample Member", "lead_ref (metadata)": "", "Price ID": "price_monthly_example",
    "plan (metadata)": "plus_monthly", Amount: "20.00", "Interval months": "1", Interval: "month", "Interval count": "1", "Quantity / seats": "1", Status: "active",
    "Created (UTC)": "2026-11-01 16:00:00", "Trial start (UTC)": "2026-11-01 16:00:00", "Trial end (UTC)": "2026-11-08 16:00:00", "Current period start (UTC)": "2026-12-08 16:00:00",
    "Current period end (UTC)": "2027-01-08 16:00:00", "Cancel at period end": "false", "Cancel at (UTC)": "", "Canceled at (UTC)": "", "Ended at (UTC)": "", renewal_mode: "", "Replaces subscription ID": "" }],
};

const agreements: ImportKind = {
  kind: "placement_agreements", source: "crm", label: "Placement agreements & installment schedule",
  description: "One row per signed agreement, with the actual signed amount and terms. The conditional installment becomes due on the commitment date.",
  dateField: "signed_at",
  fields: [S("agreement_id", "Agreement ID", { required: true }), S("lead_ref", "lead_ref"), S("email", "Payer email", { pii: true }),
    { key: "signed_at", label: "Signed at", type: "datetime", localTime: true, required: true }, { key: "total", label: "Signed amount", type: "money", required: true },
    { key: "upfront", label: "Upfront installment", type: "money", required: true }, { key: "at_commitment", label: "Installment due at commitment", type: "money" },
    { key: "commitment_at", label: "Commitment date", type: "datetime", localTime: true }, { key: "completed_at", label: "Placement completed", type: "datetime", localTime: true },
    S("terms_note", "Terms note")],
  async write(ctx, r) {
    const { tx, businessId: b } = ctx;
    const res = await resolveAccount(tx, b, { ref: r.lead_ref, email: r.email });
    if (!res.accountId) throw new Error("Family not found — import the application or check the email/lead_ref");
    const d = await placementDealFor(ctx, res.accountId, r.lead_ref);
    if (!d.dealId) throw new Error(d.ambiguous.length ? "Several open deals for this family — use lead_ref" : "No placement deal for this family");
    const a = await upsert(tx, "agreements", { business_id: b, deal_id: d.dealId, account_id: res.accountId, native_id: r.agreement_id, signed_at: r.signed_at, total_cents: r.total,
      terms_note: r.terms_note ?? null, commitment_at: r.commitment_at, placement_completed_at: r.completed_at }, ["business_id", "deal_id"], { meta: [], keepExisting: ["commitment_at", "placement_completed_at"] });
    await upsert(tx, "installments", { business_id: b, agreement_id: a.id, seq: 1, amount_cents: r.upfront, trigger: "upfront" }, ["agreement_id", "seq"], { meta: [] });
    if (r.at_commitment) await upsert(tx, "installments", { business_id: b, agreement_id: a.id, seq: 2, amount_cents: r.at_commitment, trigger: "at_commitment" }, ["agreement_id", "seq"], { meta: [] });
    await tx`update deals set status = 'won', won_at = coalesce(won_at, ${r.signed_at}) where id = ${d.dealId} and status <> 'won'`;
    return a.op;
  },
  example: [{ "Agreement ID": "agr-2026-014", lead_ref: "", "Payer email": "parentb@example.com", "Signed at": "2026-12-08", "Signed amount": "6000", "Upfront installment": "3000",
    "Installment due at commitment": "3000", "Commitment date": "", "Placement completed": "", "Terms note": "Roster-spot and qualifying-injury refund terms per agreement v3" }],
};

const ga4: ImportKind = {
  kind: "ga4_daily", source: "ga4", label: "GA4 traffic by day × source/medium/campaign/content × landing page",
  description: "Aggregate only: cannot identify a family. GA4 Explore or the Data API with these dimensions.", dateField: "date",
  fields: [{ key: "date", label: "Date", type: "date", required: true }, S("source", "Session source", { aliases: ["sessionSource"] }), S("medium", "Session medium", { aliases: ["sessionMedium"] }),
    S("campaign", "Session campaign", { aliases: ["sessionCampaignName"] }), S("content", "Session manual ad content", { aliases: ["sessionManualAdContent", "content"] }),
    S("landing_page", "Landing page", { aliases: ["landingPage", "Landing page + query string"] }), { key: "sessions", label: "Sessions", type: "int", required: true },
    { key: "users", label: "Total users", type: "int", aliases: ["totalUsers", "Users"] }, { key: "engaged", label: "Engaged sessions", type: "int", aliases: ["engagedSessions"] },
    { key: "key_events", label: "Key events", type: "int", aliases: ["keyEvents", "Conversions"] }],
  async write(ctx, r) {
    return (await upsert(ctx.tx, "web_daily", { business_id: ctx.businessId, date: r.date, source: r.source ?? "(direct)", medium: r.medium ?? "(none)", campaign: r.campaign ?? "(not set)",
      content: r.content ?? "(not set)", landing_page: r.landing_page ?? "(not set)", sessions: r.sessions, users: r.users, engaged_sessions: r.engaged, key_events: r.key_events, import_id: ctx.importId },
      ["business_id", "date", "source", "medium", "campaign", "content", "landing_page"], { returnId: false, meta: ["import_id"] })).op;
  },
  example: [{ Date: "2026-12-02", "Session source": "instagram", "Session medium": "social", "Session campaign": "placement-eval", "Session manual ad content": "ig-story-20261202-01",
    "Landing page": "/apply", Sessions: "37", "Total users": "33", "Engaged sessions": "21", "Key events": "3" }],
};

const searchConsole: ImportKind = {
  kind: "search_console", source: "search_console", label: "Search Console queries × pages", dateField: "date",
  description: "Performance report export or API (dimensions date, query, page).",
  fields: [{ key: "date", label: "Date", type: "date", required: true }, S("query", "Query", { aliases: ["Top queries"] }), S("page", "Page", { aliases: ["Top pages"] }),
    { key: "clicks", label: "Clicks", type: "int", required: true }, { key: "impressions", label: "Impressions", type: "int", required: true }, { key: "position", label: "Position", type: "number" }],
  async write(ctx, r) {
    return (await upsert(ctx.tx, "search_daily", { business_id: ctx.businessId, date: r.date, query: r.query ?? "", page: r.page ?? "", clicks: r.clicks, impressions: r.impressions,
      position: r.position, import_id: ctx.importId }, ["business_id", "date", "query", "page"], { returnId: false, meta: ["import_id"] })).op;
  },
  example: [{ Date: "2026-12-02", Query: "college baseball recruiting help", Page: "https://example.com/placement", Clicks: "4", Impressions: "120", Position: "8.3" }],
};

const content: ImportKind = {
  kind: "content_daily", source: "social", label: "Organic posts, emails & SMS — daily insights",
  description: "Instagram/TikTok/X/YouTube insights exports, MailerLite campaign reports or SMS reports. Give each item its tracking link code to connect it to results.", dateField: "date",
  fields: [S("platform", "Platform", { required: true }), S("content_id", "Post / campaign ID", { required: true }),
    { key: "kind", label: "Kind", type: "enum", values: ["post", "story", "reel", "video", "email", "sms", "partner", "other"], required: true }, S("title", "Title / caption"),
    { key: "published_at", label: "Published at", type: "datetime" }, S("link_code", "Link / content ID"), { key: "date", label: "Date", type: "date", required: true },
    { key: "impressions", label: "Impressions", type: "int", aliases: ["Views"] }, { key: "reach", label: "Reach", type: "int" }, { key: "engagements", label: "Engagements", type: "int" },
    { key: "clicks", label: "Clicks", type: "int", aliases: ["Link clicks"] }, { key: "opens", label: "Opens", type: "int" }],
  async write(ctx, r) {
    const p = String(r.platform).toLowerCase();
    const ch = r.kind === "email" ? "email" : r.kind === "sms" ? "sms" : r.kind === "partner" ? "coach_referral" : channelFromUtm(p, "social");
    const item = await upsert(ctx.tx, "content_items", { business_id: ctx.businessId, native_id: r.content_id, kind: r.kind, platform: p, title: r.title ?? null, published_at: r.published_at,
      channel_code: ch, link_code: r.link_code ?? null }, ["business_id", "platform", "native_id"], { meta: [], keepExisting: ["link_code", "title"] });
    return (await upsert(ctx.tx, "content_daily", { business_id: ctx.businessId, content_id: item.id, date: r.date, impressions: r.impressions, reach: r.reach, engagements: r.engagements,
      clicks: r.clicks, opens: r.opens, import_id: ctx.importId }, ["content_id", "date"], { returnId: false, meta: ["import_id"] })).op;
  },
  example: [{ Platform: "instagram", "Post / campaign ID": "17890000000000001", Kind: "story", "Title / caption": "Roster alert: D2 programs still adding", "Published at": "2026-12-02T17:00:00Z",
    "Link / content ID": "ig-story-20261202-01", Date: "2026-12-02", Impressions: "2140", Reach: "1980", Engagements: "88", Clicks: "41", Opens: "" }],
};

const telegram: ImportKind = {
  kind: "telegram_daily", source: "telegram", label: "Telegram member count (aggregate)", dateField: "date",
  description: "Daily member count of the free Recruiting Insider channel. Aggregate only — kept separate from identifiable signups.",
  fields: [{ key: "date", label: "Date", type: "date", required: true }, { key: "member_count", label: "Members", type: "int", required: true }, S("channel_name", "Channel")],
  async write(ctx, r) {
    return (await upsert(ctx.tx, "telegram_daily", { business_id: ctx.businessId, date: r.date, channel_name: r.channel_name ?? "Recruiting Insider", member_count: r.member_count, import_id: ctx.importId },
      ["business_id", "date", "channel_name"], { returnId: false, meta: ["import_id"] })).op;
  },
  example: [{ Date: "2026-12-09", Members: "4210", Channel: "Recruiting Insider" }],
};

const signups: ImportKind = {
  kind: "free_signups", source: "signups", label: "Identifiable free Recruiting Insider signups", dateField: "signed_up_at",
  description: "Bot or web-form signups where a person can be identified (email). Rows without an email are kept but stay unmatched, which lowers match coverage.",
  fields: [S("signup_id", "Signup ID", { required: true }), S("source", "Source", { help: "telegram_bot, web_form, mailerlite" }), { key: "signed_up_at", label: "Signed up at", type: "datetime", required: true },
    S("email", "Email", { pii: true }), S("name", "Name", { pii: true }), ...UTM()],
  async write(ctx, r) {
    const res = await resolveAccount(ctx.tx, ctx.businessId, { email: r.email, name: r.name, create: !!r.email, role: "parent" });
    const s = await upsert(ctx.tx, "free_signups", { business_id: ctx.businessId, account_id: res.accountId, person_id: res.personId, source: r.source ?? "web_form", native_id: r.signup_id,
      signed_up_at: r.signed_up_at, link_code: r.link_code ?? null, utm_source: r.utm_source ?? null, utm_medium: r.utm_medium ?? null, utm_campaign: r.utm_campaign ?? null,
      utm_content: r.utm_content ?? null, match_status: res.accountId ? "matched" : res.status === "ambiguous" ? "review" : "unmatched", import_id: ctx.importId },
      ["business_id", "source", "native_id"], { keepExisting: ["account_id", "person_id"] });
    if (res.status === "ambiguous") await queueReview(ctx.tx, ctx.businessId, "free_signup", s.id!, "Signup matches several families", res.candidates);
    return s.op;
  },
  example: [{ "Signup ID": "tg-55120", Source: "telegram_bot", "Signed up at": "2026-12-01T03:00:00Z", Email: "member@example.com", Name: "Sample Member", utm_source: "telegram", utm_medium: "bot",
    utm_campaign: "", utm_content: "", "Link / content ID": "" }],
};

const costs: ImportKind = {
  kind: "costs", source: "costs", label: "Costs (fulfillment, sales & marketing, overhead)", dateField: "date",
  description: "A shared cost needs an allocation rule (split_by_net_cash, split_even) or stays 'unallocated'.",
  fields: [S("cost_id", "Cost ID", { required: true }), { key: "date", label: "Date", type: "date", required: true },
    { key: "category", label: "Category", type: "enum", values: ["fulfillment", "sales_marketing", "overhead", "other_ads", "software", "other"], required: true },
    S("offer", "Offer (blank = shared)"), { key: "amount", label: "Amount", type: "money", required: true },
    { key: "allocation", label: "Allocation", type: "enum", values: ["direct", "split_by_net_cash", "split_even", "unallocated"] }, S("description", "Description")],
  async write(ctx, r) {
    const offer = offerFrom(r.offer);
    return (await upsert(ctx.tx, "costs", { business_id: ctx.businessId, offer_id: offer ? ctx.offers[offer] : null, category: r.category, incurred_on: r.date, amount_cents: r.amount,
      allocation: r.allocation ?? (offer ? "direct" : "unallocated"), description: r.description ?? null, native_id: r.cost_id, import_id: ctx.importId }, ["business_id", "native_id"])).op;
  },
  example: [{ "Cost ID": "cost-2026-12-01", Date: "2026-12-05", Category: "fulfillment", "Offer (blank = shared)": "placement", Amount: "150", Allocation: "direct", Description: "Video editing for evaluation" }],
};

const touchpoints: ImportKind = {
  kind: "touchpoints", source: "touchpoints", label: "Known touchpoints (email clicks, referrals, outreach)", dateField: "occurred_at",
  description: "Interactions that can be tied to a person: MailerLite subscriber clicks, coach/team referrals, outbound replies. Rows that cannot be matched are rejected rather than guessed.",
  fields: [S("touch_id", "Touch ID", { required: true }), { key: "occurred_at", label: "Occurred at", type: "datetime", required: true }, S("email", "Email", { pii: true }), S("lead_ref", "lead_ref"),
    S("kind", "Kind", { required: true, help: "email_click, sms_click, referral, outbound, social_click, page_visit" }), S("channel", "Channel code"), ...UTM(), S("source", "Observed by")],
  async write(ctx, r) {
    const res = await resolveAccount(ctx.tx, ctx.businessId, { ref: r.lead_ref, email: r.email });
    if (!res.accountId) throw new Error(res.status === "ambiguous" ? "Matches several families" : "No matching family/lead");
    const ch = r.channel ?? channelFromUtm(r.utm_source, r.utm_medium);
    return (await upsert(ctx.tx, "touchpoints", { business_id: ctx.businessId, account_id: res.accountId, person_id: res.personId, occurred_at: r.occurred_at, kind: r.kind, channel_code: ch,
      is_direct: ch === "direct", utm_source: r.utm_source ?? null, utm_medium: r.utm_medium ?? null, utm_campaign: r.utm_campaign ?? null, utm_content: r.utm_content ?? null,
      link_code: r.link_code ?? null, source: r.source ?? "import", native_id: r.touch_id, import_id: ctx.importId }, ["business_id", "source", "native_id"])).op;
  },
  example: [{ "Touch ID": "ml-click-889", "Occurred at": "2026-12-05T16:00:00Z", Email: "parentb@example.com", lead_ref: "", Kind: "email_click", "Channel code": "email", utm_source: "mailerlite",
    utm_medium: "email", utm_campaign: "dec-roster-alerts", utm_content: "em-20261205-01", "Link / content ID": "em-20261205-01", "Observed by": "mailerlite" }],
};

export const KINDS: ImportKind[] = [metaAdsDaily, metaLeads, applications, outcomes, calendly, agreements, stripePayments, stripeSubscriptions, stripeRefunds, stripeDisputes,
  offlinePayments, ga4, searchConsole, content, telegram, signups, touchpoints, costs, metaPeriodReach];
export const kindByKey = (k: string) => KINDS.find((x) => x.kind === k);
