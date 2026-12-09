// Case 5 + case 1 through the real import pipeline and Postgres:
// repeat imports, webhook replay, reschedules, offline/Stripe reconciliation, file reconciliation and RLS isolation.
// Requires a local Postgres: TEST_DATABASE_URL (default postgres://postgres@localhost:5432/postgres).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import postgres from "postgres";
import { makeDb, withBusiness, type Tx } from "../lib/db";
import { migrate } from "../scripts/migrate";
import { createBusiness } from "../lib/business";
import { runImport } from "../lib/import/run";
import { loadDataset } from "../lib/dataset";
import { cashSummary } from "../lib/metrics/money";
import { metaTree } from "../lib/metrics/acquisition";
import { showRate } from "../lib/metrics/placement";
import { newCustomers } from "../lib/metrics/customers";
import { handleStripeEvent, verifyStripeSignature } from "../lib/connectors/stripe";
import { reconcileCash, reconcileFile } from "../lib/reconcile";

const root = process.env.TEST_DATABASE_URL ?? "postgres://postgres@localhost:5432/postgres";
const dbName = `tam_test_${Date.now()}`;
const url = root.replace(/\/[^/]*$/, `/${dbName}`);
let sql: Tx; let b: string; let other: string;
const DEC = { start: "2026-12-01", end: "2026-12-31" };

const ADS = `Day,Campaign ID,Campaign name,Ad set ID,Ad set name,Ad ID,Ad name,Amount spent (USD),Impressions,Reach,Link clicks,Leads,Attribution setting
2026-12-01,c1,Placement | Instant Form,s1,Prospecting | Parents | Broad,a1,Cut hook,100.00,4000,3000,0,2,7-day click or 1-day view
2026-12-02,c1,Placement | Instant Form,s1,Prospecting | Parents | Broad,a1,Cut hook,50.50,2000,1700,0,1,7-day click or 1-day view
2026-12-02,c2,Plus | Retargeting,s2,Retargeting | Site visitors 30d,a2,Roster alert,25.00,900,600,30,0,7-day click`;
const LEADS = `Lead ID,Created time,Form ID,Ad ID,Ad set ID,Campaign ID,Campaign name,Full name,Email,Phone number,Athlete name,Grad year,How did you hear about us?
900001,2026-12-01T18:00:00+0000,f1,a1,s1,c1,Placement | Instant Form,Pat Rivera,pat@example.com,555-201-0001,Sam Rivera,2028,Instagram
900002,2026-12-02T18:00:00+0000,f1,a1,s1,c1,Placement | Instant Form,Lee Chen,lee@example.com,555-201-0002,Jo Chen,2027,`;
const CAL1 = `Invitee UUID,Event type,Booked at,Start time,Status,Invitee email,Rescheduled from (old invitee UUID)
inv1,Placement review call,2026-12-02T20:00:00Z,2026-12-04T20:00:00Z,active,pat@example.com,`;
const CAL2 = `Invitee UUID,Event type,Booked at,Start time,Status,Invitee email,Rescheduled from (old invitee UUID),Outcome,Qualified call
inv1,Placement review call,2026-12-02T20:00:00Z,2026-12-04T20:00:00Z,canceled,pat@example.com,,,
inv2,Placement review call,2026-12-03T20:00:00Z,2026-12-05T20:00:00Z,active,pat@example.com,inv1,attended,yes`;
const STRIPE = `id,Created date (UTC),Amount,Amount Refunded,Fee,Status,Customer Email,Description,offer (metadata)
ch_1,2026-12-08 20:00:00,3000.00,0,87.30,Paid,pat@example.com,All-In Placement deposit,placement
ch_2,2026-12-09 20:00:00,20.00,0,0.88,Failed,someone@example.com,Insider Plus monthly,plus`;

beforeAll(async () => {
  const admin = postgres(root, { max: 1, onnotice: () => {} });
  await admin.unsafe(`create database ${dbName}`);
  await admin.end();
  await migrate(url);
  sql = makeDb(url);
  b = await sql.begin((tx) => createBusiness(tx as unknown as Tx, "Test biz", false)) as string;
  other = await sql.begin((tx) => createBusiness(tx as unknown as Tx, "Other biz", false)) as string;
});
afterAll(async () => {
  await (sql as unknown as postgres.Sql).end();
  const admin = postgres(root, { max: 1, onnotice: () => {} });
  await admin.unsafe(`drop database if exists ${dbName} with (force)`);
  await admin.end();
});

const imp = (kind: string, text: string, fileName = kind + ".csv") => sql.begin((tx) => runImport(tx as unknown as Tx, b, "test", kind, { text, fileName }));
const ds = () => sql.begin((tx) => loadDataset(tx as unknown as Tx, b));

describe("case 1 + 5 through imports", () => {
  it("imports Meta spend twice without duplicating spend", async () => {
    const first = await imp("meta_ads_daily", ADS);
    expect(first.errors).toEqual([]);
    expect(first.inserted).toBe(3);
    const again = await imp("meta_ads_daily", ADS);
    expect(again.inserted).toBe(0);
    expect(again.unchanged).toBe(3);
    expect(again.duplicateFileOf).toBe(first.importId);
    const d = await ds();
    expect(d.adDaily.reduce((a, r) => a + r.spendCents, 0)).toBe(17550);
    expect(d.adSets.find((s) => s.nativeId === "s2")!.channelCode).toBe("meta_retargeting");
    expect(d.adSets.find((s) => s.nativeId === "s1")!.targetingTemperature).toBe("cold");
  });
  it("imports Instant Form leads (no website session) and creates placement deals", async () => {
    const r = await imp("meta_leads", LEADS);
    expect(r.errors).toEqual([]);
    await imp("meta_leads", LEADS);
    const d = await ds();
    expect(d.leads).toHaveLength(2);
    expect(d.deals).toHaveLength(2);
    expect(d.leads[0].adNativeId).toBe("a1");
  });
  it("a reschedule leaves exactly one countable appointment and keeps outcome explicit", async () => {
    await imp("calendly", CAL1);
    let d = await ds();
    expect(showRate(d, DEC, new Date("2026-12-20")).unknown).toHaveLength(1);
    await imp("calendly", CAL2);
    await imp("calendly", CAL2);
    d = await ds();
    expect(d.appointments).toHaveLength(2);
    const live = d.appointments.filter((a) => a.status === "scheduled");
    expect(live).toHaveLength(1);
    expect(live[0].outcome).toBe("attended");
    expect(d.appointments.find((a) => a.nativeId === "inv1")!.status).toBe("rescheduled");
    const sr = showRate(d, DEC, new Date("2026-12-20"));
    expect(sr.attended).toHaveLength(1);
    expect(sr.unknown).toHaveLength(0);
  });
  it("a Stripe payment imported twice counts once; failed charges never count", async () => {
    await imp("stripe_payments", STRIPE);
    await imp("stripe_payments", STRIPE);
    const d = await ds();
    expect(d.payments).toHaveLength(2);
    const cs = cashSummary(d, DEC);
    expect(cs.netCents).toBe(300000);
    expect(cs.feesCents).toBe(8730);
    expect(newCustomers(d, DEC, "placement")).toHaveLength(1);
    // case 1: traced from campaign through attended call to payment
    const node = metaTree(d, DEC, new Date("2026-12-20")).find((n) => n.nativeId === "c1")!;
    expect(node.outcomes.leads).toHaveLength(2);
    expect(node.outcomes.qualifiedAttended).toBe(1);
    expect(node.outcomes.newPayers).toBe(1);
    expect(node.outcomes.netCashCents).toBe(300000);
    expect(node.delivery.spendCents).toBe(15050);
  });
  it("offline entry later imported from Stripe is counted once", async () => {
    await imp("offline_payments", `Entry ID,Paid on,Amount,Payer email,Offer,Recorded by,Payment kind
off-1,2026-12-15,3000,lee@example.com,placement,Chase,placement_deposit`);
    let d = await ds();
    expect(cashSummary(d, DEC).netCents).toBe(600000);
    await imp("stripe_payments", `id,Created date (UTC),Amount,Fee,Status,Customer Email,offer (metadata)
ch_3,2026-12-16 18:00:00,3000.00,87.30,Paid,lee@example.com,placement`);
    d = await ds();
    expect(d.payments.find((p) => p.nativeId === "off-1")!.supersededByPaymentId).toBeTruthy();
    expect(cashSummary(d, DEC).netCents).toBe(600000);
  });
  it("replayed Stripe webhook events are processed once", async () => {
    const event = { id: "evt_1", type: "charge.refunded", created: 1797444000, data: { object: { id: "ch_1", refunds: { data: [{ id: "re_1", charge: "ch_1", amount: 50000, created: 1797444000, status: "succeeded" }] } } } };
    const first = await sql.begin((tx) => handleStripeEvent(tx as unknown as Tx, b, event));
    const replay = await sql.begin((tx) => handleStripeEvent(tx as unknown as Tx, b, event));
    expect(first).toBe("processed");
    expect(replay).toBe("duplicate");
    const d = await ds();
    expect(d.refunds).toHaveLength(1);
    expect(cashSummary(d, DEC).netCents).toBe(550000);
  });
  it("verifies Stripe webhook signatures", () => {
    const payload = `{"id":"evt_x"}`; const t = 1797444000; const secret = "whsec_test";
    const sig = createHmac("sha256", secret).update(`${t}.${payload}`).digest("hex");
    expect(verifyStripeSignature(payload, `t=${t},v1=${sig}`, secret, t + 10)).toBe(true);
    expect(verifyStripeSignature(payload, `t=${t},v1=${sig}`, "wrong", t + 10)).toBe(false);
    expect(verifyStripeSignature(payload, `t=${t},v1=${sig}`, secret, t + 1000)).toBe(false);
  });
  it("reconciles a date range against the original exports and explains differences", async () => {
    const d = await ds();
    const rc = reconcileCash(d, DEC);
    expect(rc.unexplainedCents).toBe(0);
    expect(rc.lines.find((l) => l.label.startsWith("= Net"))!.cents).toBe(550000);
    const f = await sql.begin((tx) => reconcileFile(tx as unknown as Tx, b, "stripe_payments", STRIPE, DEC));
    expect(f.missing).toHaveLength(0);
    expect(f.extra.map((x) => x.id)).toEqual(["ch_3"]);  // arrived in a later export
    const changedAds = ADS.replace("100.00", "101.00");
    const fa = await sql.begin((tx) => reconcileFile(tx as unknown as Tx, b, "meta_ads_daily", changedAds, DEC));
    expect(fa.changed).toEqual([{ id: "a1|2026-12-01", fileCents: 10100, storedCents: 10000 }]);
  });
  it("row-level security keeps businesses apart for the runtime role", async () => {
    const admin = postgres(url, { max: 1, onnotice: () => {} });
    await admin.unsafe(`do $$ begin if not exists (select 1 from pg_roles where rolname='dash_login_test') then create role dash_login_test login password 'pw' in role dashboard_app; end if; end $$`);
    await admin.end();
    const app = makeDb(url.replace("postgres@", "dash_login_test:pw@"));
    const uid = "00000000-0000-0000-0000-000000000001";
    const mine = await withBusiness(app, uid, b, (tx) => tx`select count(*)::int as n from payments`);
    const theirs = await withBusiness(app, uid, other, (tx) => tx`select count(*)::int as n from payments`);
    const unscoped = await app.begin((tx) => (tx as unknown as Tx)`select count(*)::int as n from payments`);
    expect(mine[0].n).toBeGreaterThan(0);
    expect(theirs[0].n).toBe(0);
    expect((unscoped as unknown as { n: number }[])[0].n).toBe(0);
    await (app as unknown as postgres.Sql).end();
  });
});
