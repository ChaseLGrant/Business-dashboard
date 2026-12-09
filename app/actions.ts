"use server";
// Server actions. Every write runs as the signed-in user inside their business (RLS) and is audited.
// Nothing here changes ad spend or sends outreach.
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db, withBusiness, type Tx } from "@/lib/db";
import { BUSINESS_COOKIE, SESSION_COOKIE, signSession, verifyPassword } from "@/lib/auth";
import { getBusiness, getBusinesses, getSessionUser } from "@/lib/context";
import { audit } from "@/lib/import/upsert";
import { runImport } from "@/lib/import/run";
import { buildLink } from "@/lib/links";
import { CONNECTORS, connectorConfigured } from "@/lib/connectors";
import { addDays, todayLocal } from "@/lib/time";

const s = (f: FormData, k: string) => { const v = f.get(k); return typeof v === "string" && v.trim() !== "" ? v.trim() : null; };

export async function login(_: unknown, f: FormData) {
  const email = (s(f, "email") ?? "").toLowerCase();
  const pw = s(f, "password") ?? "";
  const rows = await db()`select id, password_hash from app_users where email = ${email}`;
  if (!rows.length || !verifyPassword(pw, rows[0].passwordHash as string)) return { error: "Email or password is incorrect." };
  const sess = await signSession(rows[0].id as string);
  (await cookies()).set(SESSION_COOKIE, sess.value, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", maxAge: sess.maxAge, path: "/" });
  redirect("/");
}

export async function logout() {
  const c = await cookies();
  c.delete(SESSION_COOKIE); c.delete(BUSINESS_COOKIE);
  redirect("/login");
}

export async function switchBusiness(f: FormData) {
  const id = s(f, "business");
  const list = await getBusinesses();
  if (id && list.some((b) => b.id === id)) (await cookies()).set(BUSINESS_COOKIE, id, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 365 });
  redirect("/");
}

async function editor(): Promise<{ uid: string; bid: string; who: string; run: <T>(fn: (tx: Tx) => Promise<T>) => Promise<T> }> {
  const uid = await getSessionUser();
  const b = await getBusiness();
  if (b.role === "viewer") throw new Error("Read-only access");
  const [u] = await db()`select coalesce(display_name, email) as who from app_users where id = ${uid}`;
  return { uid, bid: b.id, who: u.who as string, run: (fn) => withBusiness(db(), uid, b.id, fn) };
}

const DEAL_FIELDS = ["owner", "next_action", "next_action_due", "last_contact_at", "loss_reason", "status", "stage_code"] as const;

export async function updateDeal(f: FormData) {
  const e = await editor();
  const id = s(f, "deal_id")!;
  await e.run(async (tx) => {
    const [before] = await tx`select * from deals where id = ${id}`;
    if (!before) throw new Error("Deal not found");
    const next: Record<string, string | null> = {};
    for (const k of DEAL_FIELDS) if (f.has(k)) next[k] = s(f, k);
    const camel = (k: string) => k.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
    for (const [k, v] of Object.entries(next)) {
      const old = before[camel(k)];
      const oldS = old instanceof Date ? old.toISOString().slice(0, 10) : old;
      if (String(oldS ?? "") === String(v ?? "")) continue;
      await tx.unsafe(`update deals set ${k} = $1, updated_at = now(), updated_by = $2 where id = $3`, [v as never, e.who, id]);
      await audit(tx, e.bid, "deals", id, k, oldS, v, e.who);
      if (k === "stage_code" && v) {
        await tx`insert into stage_events (business_id, deal_id, stage_code, occurred_at, source, changed_by) values (${e.bid}, ${id}, ${v}, now(), 'manual', ${e.who}) on conflict (deal_id, stage_code) do nothing`;
      }
      if (k === "status" && v === "won") await tx`update deals set won_at = coalesce(won_at, now()) where id = ${id}`;
      if (k === "status" && v === "lost") await tx`update deals set lost_at = coalesce(lost_at, now()) where id = ${id}`;
    }
  });
  revalidatePath("/", "layout");
}

export async function addStageEvent(f: FormData) {
  const e = await editor();
  const deal = s(f, "deal_id")!; const stage = s(f, "stage")!; const at = s(f, "at");
  await e.run(async (tx) => {
    const when = at ? new Date(at) : new Date();
    await tx`insert into stage_events (business_id, deal_id, stage_code, occurred_at, source, changed_by) values (${e.bid}, ${deal}, ${stage}, ${when}, 'manual', ${e.who})
      on conflict (deal_id, stage_code) do update set occurred_at = excluded.occurred_at, changed_by = excluded.changed_by, recorded_at = now()`;
    const [d] = await tx`select stage_code from deals where id = ${deal}`;
    await tx`update deals set stage_code = ${stage}, updated_at = now(), updated_by = ${e.who} where id = ${deal}`;
    await audit(tx, e.bid, "deals", deal, "stage_code", d?.stageCode, stage, e.who);
  });
  revalidatePath("/", "layout");
}

export async function recordOutcome(f: FormData) {
  const e = await editor();
  const id = s(f, "appointment_id")!; const outcome = s(f, "outcome") ?? "unknown"; const q = s(f, "qualified");
  await e.run(async (tx) => {
    const [before] = await tx`select outcome, qualified from appointments where id = ${id}`;
    const qualified = q === "yes" ? true : q === "no" ? false : null;
    await tx`update appointments set outcome = ${outcome}, qualified = ${qualified}, outcome_recorded_by = ${e.who}, outcome_recorded_at = now() where id = ${id}`;
    await audit(tx, e.bid, "appointments", id, "outcome", before?.outcome, outcome, e.who);
    await audit(tx, e.bid, "appointments", id, "qualified", before?.qualified, qualified, e.who);
  });
  revalidatePath("/", "layout");
}

export async function setQualification(f: FormData) {
  const e = await editor();
  const id = s(f, "lead_id")!; const q = s(f, "qualification") ?? "unknown";
  await e.run(async (tx) => {
    const [before] = await tx`select qualification from leads where id = ${id}`;
    await tx`update leads set qualification = ${q}, qualified_at = case when ${q} = 'qualified' then coalesce(qualified_at, now()) else qualified_at end, updated_at = now() where id = ${id}`;
    await audit(tx, e.bid, "leads", id, "qualification", before?.qualification, q, e.who);
  });
  revalidatePath("/", "layout");
}

export async function setCommitment(f: FormData) {
  const e = await editor();
  const id = s(f, "agreement_id")!; const at = s(f, "commitment_at"); const done = s(f, "placement_completed_at");
  await e.run(async (tx) => {
    const [before] = await tx`select commitment_at, placement_completed_at from agreements where id = ${id}`;
    await tx`update agreements set commitment_at = ${at ? new Date(at + "T12:00:00") : null}, placement_completed_at = ${done ? new Date(done + "T12:00:00") : null} where id = ${id}`;
    await audit(tx, e.bid, "agreements", id, "commitment_at", before?.commitmentAt, at, e.who);
    await audit(tx, e.bid, "agreements", id, "placement_completed_at", before?.placementCompletedAt, done, e.who);
  });
  revalidatePath("/", "layout");
}

export async function decideRefundRequest(f: FormData) {
  const e = await editor();
  const id = s(f, "request_id")!; const outcome = s(f, "outcome")!;
  await e.run(async (tx) => {
    const [before] = await tx`select outcome from refund_requests where id = ${id}`;
    await tx`update refund_requests set outcome = ${outcome}, decided_at = now(), decided_by = ${e.who} where id = ${id}`;
    await audit(tx, e.bid, "refund_requests", id, "outcome", before?.outcome, outcome, e.who);
  });
  revalidatePath("/", "layout");
}

export async function addRefundRequest(f: FormData) {
  const e = await editor();
  await e.run((tx) => tx`insert into refund_requests (business_id, agreement_id, kind, requested_at, amount_requested_cents, note)
    values (${e.bid}, ${s(f, "agreement_id")!}, ${s(f, "kind")!}, now(), ${Math.round(Number(s(f, "amount") ?? 0) * 100) || null}, ${s(f, "note")})`);
  revalidatePath("/", "layout");
}

export async function addOfflinePayment(f: FormData) {
  const e = await editor();
  const row = { payment_id: `manual-${Date.now()}`, paid_at: new Date((s(f, "paid_on") ?? todayLocal()) + "T12:00:00-08:00"), amount: Math.round(Number(s(f, "amount")) * 100),
    email: s(f, "email"), lead_ref: s(f, "lead_ref"), offer: s(f, "offer"), plan: s(f, "plan"), description: s(f, "note"), recorded_by: e.who, kind: s(f, "kind"), status: "succeeded" };
  if (!row.amount || row.amount <= 0) throw new Error("Amount is required");
  await e.run((tx) => runImport(tx, e.bid, e.who, "offline_payments", { rows: [row], method: "manual" }));
  revalidatePath("/", "layout");
}

export async function resolveReview(f: FormData) {
  const e = await editor();
  const id = s(f, "review_id")!; const action = s(f, "action")!; const accountId = s(f, "account_id");
  await e.run(async (tx) => {
    const [r] = await tx`select * from match_reviews where id = ${id}`;
    if (!r) return;
    if (action === "assign" && accountId) {
      const table = ({ payment: "payments", free_signup: "free_signups", appointment: "appointments", lead: "leads", subscription: "subscriptions" } as Record<string, string>)[r.entityType as string];
      if (table === "appointments") {
        const d = await tx`select id, lead_id from deals where account_id = ${accountId} and status <> 'lost' order by created_at desc limit 1`;
        if (d.length) await tx`update appointments set deal_id = ${d[0].id as string}, lead_id = ${d[0].leadId as string} where id = ${r.entityId as string}`;
      } else if (table === "payments") {
        await tx`update payments set account_id = ${accountId}, match_status = 'matched' where id = ${r.entityId as string}`;
        const d = await tx`select id from deals where account_id = ${accountId} and offer_id = (select offer_id from payments where id = ${r.entityId as string}) and status <> 'lost' order by created_at desc limit 1`;
        if (d.length) await tx`update payments set deal_id = coalesce(deal_id, ${d[0].id as string}) where id = ${r.entityId as string}`;
      } else if (table === "free_signups") await tx`update free_signups set account_id = ${accountId}, match_status = 'matched' where id = ${r.entityId as string}`;
      else if (table) await tx.unsafe(`update ${table} set account_id = $1 where id = $2`, [accountId, r.entityId as string]);
      await audit(tx, e.bid, r.entityType as string, r.entityId as string, "account_id", null, accountId, e.who);
    }
    await tx`update match_reviews set status = ${action === "dismiss" ? "dismissed" : "resolved"}, resolved_by = ${e.who}, resolved_at = now(), resolution = ${JSON.stringify({ action, accountId })}::jsonb where id = ${id}`;
  });
  revalidatePath("/", "layout");
}

export async function createLink(f: FormData) {
  const e = await editor();
  const l = buildLink({ destination: s(f, "destination")!, channel: s(f, "channel")!, campaign: s(f, "campaign")!, date: s(f, "date") ?? todayLocal(), seq: Number(s(f, "seq") ?? 1),
    partner: s(f, "partner"), offer: s(f, "offer"), adId: s(f, "ad_id") });
  await e.run((tx) => tx`insert into tracking_links (business_id, link_code, label, destination_url, utm_source, utm_medium, utm_campaign, utm_content, utm_term, channel_code, offer_code, partner_name)
    values (${e.bid}, ${l.linkCode}, ${s(f, "label") ?? l.linkCode}, ${l.url}, ${l.utm.utm_source}, ${l.utm.utm_medium}, ${l.utm.utm_campaign}, ${l.utm.utm_content}, ${l.utm.utm_term ?? null}, ${l.channelCode}, ${s(f, "offer")}, ${s(f, "partner")})
    on conflict (business_id, link_code) do nothing`);
  revalidatePath("/links");
}

export async function saveGoal(f: FormData) {
  const e = await editor();
  const offer = s(f, "offer");
  await e.run(async (tx) => {
    const oid = offer ? ((await tx`select id from offers where code = ${offer}`)[0]?.id as string) : null;
    const target = Number(s(f, "target"));
    const metric = s(f, "metric")!;
    const isMoney = ["net_cash", "ad_spend", "paid_cac"].includes(metric);
    await tx`insert into goals (business_id, offer_id, metric, month, target) values (${e.bid}, ${oid}, ${metric}, ${s(f, "month")! + "-01"}, ${isMoney ? Math.round(target * 100) : target})
      on conflict (business_id, offer_id, metric, month) do update set target = excluded.target`;
  });
  revalidatePath("/", "layout");
}

export async function saveDecisionSettings(f: FormData) {
  const e = await editor();
  const cost = s(f, "acceptable_cost");
  await e.run((tx) => tx`update decision_settings set acceptable_cost_cents = ${cost ? Math.round(Number(cost) * 100) : null}, min_sample = ${Number(s(f, "min_sample") ?? 5)},
    maturity_days = ${Number(s(f, "maturity_days") ?? 60)}, follow_up_days = ${Number(s(f, "follow_up_days") ?? 2)}, evaluation_sla_days = ${Number(s(f, "evaluation_sla_days") ?? 3)},
    renewal_warning_days = ${Number(s(f, "renewal_warning_days") ?? 14)} where id = ${s(f, "id")!}`);
  revalidatePath("/", "layout");
}

export async function saveAppSettings(f: FormData) {
  const e = await editor();
  const oh = s(f, "overhead");
  await e.run((tx) => tx`update app_settings set attribution_model = ${s(f, "attribution_model") ?? "first_touch"}, lookback_days = ${Number(s(f, "lookback_days") ?? 30)},
    trial_conversion_window_days = ${Number(s(f, "trial_window") ?? 14)}, overhead_monthly_cents = ${oh ? Math.round(Number(oh) * 100) : null}, updated_at = now()`);
  revalidatePath("/", "layout");
}

export async function saveStage(f: FormData) {
  const e = await editor();
  const id = s(f, "id");
  await e.run(async (tx) => {
    if (s(f, "delete") && id) { await tx`delete from funnel_stages where id = ${id}`; return; }
    if (id) await tx`update funnel_stages set name = ${s(f, "name")!}, ordinal = ${Number(s(f, "ordinal"))}, stall_after_days = ${Number(s(f, "stall"))} where id = ${id}`;
    else await tx`insert into funnel_stages (business_id, offer_id, code, name, ordinal, stall_after_days) values (${e.bid}, ${s(f, "offer_id")!}, ${s(f, "code")!.toLowerCase().replace(/\W+/g, "_")}, ${s(f, "name")!}, ${Number(s(f, "ordinal"))}, ${Number(s(f, "stall") ?? 7)})`;
  });
  revalidatePath("/", "layout");
}

export async function savePlan(f: FormData) {
  const e = await editor();
  const ids = (s(f, "stripe_price_ids") ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  await e.run((tx) => tx`update plans set stripe_price_ids = ${ids}, default_renewal_mode = ${s(f, "default_renewal_mode")}, name = ${s(f, "name")!} where id = ${s(f, "id")!}`);
  revalidatePath("/", "layout");
}

export async function runSync(f: FormData) {
  const e = await editor();
  const source = s(f, "source")!;
  const c = CONNECTORS.find((x) => x.source === source);
  if (!c?.run || !connectorConfigured(c)) throw new Error("Connector is not configured on the server");
  const today = todayLocal();
  const range = { start: s(f, "from") ?? addDays(today, -7), end: today };
  try {
    await e.run((tx) => c.run!(tx, e.bid, range, today));
  } catch (err) {
    await e.run((tx) => tx`update source_connections set status = 'error', last_attempt_at = now(), last_error = ${String(err instanceof Error ? err.message : err).slice(0, 500)} where source = ${source}`);
  }
  revalidatePath("/", "layout");
}
