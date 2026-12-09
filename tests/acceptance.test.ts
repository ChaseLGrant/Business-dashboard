// Acceptance cases 1–4 and 6 from the brief, run against the real metric engine.
// Case 5 (repeat imports, webhook replay, reschedules, reconciliation) runs against Postgres in tests/import.test.ts.
import { describe, expect, it } from "vitest";
import { Builder, D } from "../lib/fixtures/builder";
import { cashSummary } from "../lib/metrics/money";
import { newCustomers, payingAccounts, offersPurchased } from "../lib/metrics/customers";
import { mrrAt, trialToPaid } from "../lib/metrics/subscriptions";
import { agreementSummary, installmentStates, showRate, qacForLeads } from "../lib/metrics/placement";
import { creditedAcquisitions, creditedCash, attribute } from "../lib/metrics/attribution";
import { channelTable, metaTree, leadsInRange } from "../lib/metrics/acquisition";
import { needsAttention } from "../lib/metrics/insights";
import { funnel } from "../lib/metrics/funnel";

const DEC = { start: "2026-12-01", end: "2026-12-31" };
const ALL = { start: "2000-01-01", end: "2030-12-31" };
const NOW = D("2026-12-20");

describe("1. Meta Instant Form lead → paid campaign → attended call → payment", () => {
  function build(outcome: "attended" | "unknown") {
    const b = new Builder();
    const c = b.campaign("Placement | Instant Form | Cold", "placement", { nativeId: "120000001" });
    const s = b.adSet(c, "Parents of HS juniors", "meta_prospecting", "cold", "Lookalike 1% applicants", { nativeId: "120000002" });
    const ad = b.ad(s, "Coach-cut story", { nativeId: "120000003", hook: "Cut from the team?", angle: "Second chance" });
    b.daily(ad, "2026-12-02", 15000, { metaLeads: 1 });
    const fam = b.account("Rivera family");
    // Instant Form lead: native lead ID + ad ID, no website session, no UTM
    const lead = b.lead("placement", fam, D("2026-12-02"), { sourceSystem: "meta_instant_form", nativeLeadId: "987654321", formId: "555", adNativeId: "120000003", qualification: "qualified" });
    const deal = b.deal("placement", fam, lead, D("2026-12-02"));
    b.appt(deal, lead, D("2026-12-05"), { outcome });
    if (outcome === "attended") b.pay("placement", fam, 300000, D("2026-12-08"), "placement_deposit", { dealId: deal.id });
    return { b, lead, c };
  }
  it("traces the lead to campaign, attended call and payment", () => {
    const { b, c } = build("attended");
    const ds = b.ds;
    const node = metaTree(ds, DEC, NOW).find((n) => n.id === c.id)!;
    expect(node.outcomes.leads).toHaveLength(1);
    expect(node.outcomes.qualifiedAttended).toBe(1);
    expect(node.outcomes.newPayers).toBe(1);
    expect(node.outcomes.netCashCents).toBe(300000);
    const acq = creditedAcquisitions(ds, DEC, "placement", "first_touch", 30);
    expect(acq[0].credit.channelCode).toBe("meta_prospecting");
    expect(acq[0].credit.campaignId).toBe(c.id);
  });
  it("keeps the call unknown when attendance is missing", () => {
    const { b, lead } = build("unknown");
    const sr = showRate(b.ds, DEC, NOW);
    expect(sr.unknown).toHaveLength(1);
    expect(sr.attended).toHaveLength(0);
    const q = qacForLeads(b.ds, [lead], NOW);
    expect(q.qualifiedAttended).toBe(0);
    expect(q.attendanceCoverage).toEqual({ num: 0, den: 1 });
    expect(needsAttention(b.ds, NOW).find((i) => i.key === "unknown_attendance")?.count).toBe(1);
  });
});

describe("2. $6,000 placement agreement with $3,000 deposit", () => {
  const b = new Builder();
  const fam = b.account("Chen family");
  const lead = b.lead("placement", fam, D("2026-11-20"), { qualification: "qualified" });
  const deal = b.deal("placement", fam, lead, D("2026-11-20"));
  const ag = b.agreement(deal, D("2026-12-03"), 600000);
  const i1 = b.installment(ag, 1, 300000, "upfront");
  const i2 = b.installment(ag, 2, 300000, "at_commitment");
  const dep = b.pay("placement", fam, 300000, D("2026-12-03"), "placement_deposit", { dealId: deal.id, installmentId: i1.id });

  it("one new customer, $6,000 signed, $3,000 collected, second installment conditional", () => {
    expect(newCustomers(b.ds, DEC, "placement")).toHaveLength(1);
    const s = agreementSummary(b.ds, DEC, "2026-12-10");
    expect(s.signedValueCents).toBe(600000);
    expect(s.depositsCents).toBe(300000);
    expect(s.conditionalCents).toBe(300000);
    expect(s.dueCents).toBe(0);
    expect(cashSummary(b.ds, DEC).netCents).toBe(300000);
  });
  it("installment becomes due at commitment; collecting it raises cash, not customers", () => {
    ag.commitmentAt = D("2026-12-12");
    const st = installmentStates(b.ds, "2026-12-12").find((x) => x.inst.id === i2.id)!;
    expect(st.status).toBe("due");
    expect(st.dueOn).toBe("2026-12-12");
    expect(needsAttention(b.ds, D("2026-12-13")).find((x) => x.key === "installments_due")?.cents).toBe(300000);
    b.pay("placement", fam, 300000, D("2026-12-15"), "placement_installment", { dealId: deal.id, installmentId: i2.id });
    // fresh dataset object so per-dataset caches rebuild
    const ds = { ...b.ds };
    expect(cashSummary(ds, DEC).netCents).toBe(600000);
    expect(newCustomers(ds, DEC, "placement")).toHaveLength(1);
    expect(newCustomers(ds, DEC)).toHaveLength(1);
    expect(installmentStates(ds, "2026-12-16").find((x) => x.inst.id === i2.id)!.status).toBe("paid");
  });
  it("a partial refund reduces net cash once, even if a lost dispute is also recorded", () => {
    b.refund(dep, 50000, D("2026-12-18"));
    const ds1 = { ...b.ds };
    expect(cashSummary(ds1, DEC).netCents).toBe(550000);
    expect(cashSummary(ds1, DEC).refundsCents).toBe(50000);
    // Overlapping dispute for the full deposit can only remove what's left of that payment
    b.dispute(dep, 300000, { openedAt: D("2026-12-19"), status: "lost", fundsWithdrawnAt: D("2026-12-19") });
    const ds2 = { ...b.ds };
    const s = cashSummary(ds2, DEC);
    expect(s.refundsCents + s.disputesCents).toBe(300000);
    expect(s.netCents).toBe(300000);
  });
});

describe("3. Recruiting Insider Plus", () => {
  it("trial → $20/mo → one renewal: $40 cash, $20 MRR, one paying member; trial adds nothing", () => {
    const b = new Builder();
    const fam = b.account("Okafor family");
    const sub = b.sub(fam, "plus_monthly", D("2026-10-01"), { renewalMode: "auto", trialStart: D("2026-10-01"), trialEnd: D("2026-10-08"), currentPeriodStart: D("2026-11-08"), currentPeriodEnd: D("2026-12-08") });
    // during trial: no cash, no MRR, no member
    expect(mrrAt(b.ds, D("2026-10-05")).mrrCents).toBe(0);
    expect(mrrAt(b.ds, D("2026-10-05")).members).toBe(0);
    b.pay("plus", fam, 2000, D("2026-10-08"), "sub_first", { subscriptionId: sub.id });
    b.pay("plus", fam, 2000, D("2026-11-08"), "sub_renewal", { subscriptionId: sub.id });
    const ds = { ...b.ds };
    expect(cashSummary(ds, { start: "2026-10-01", end: "2026-11-30" }).netCents).toBe(4000);
    const m = mrrAt(ds, D("2026-11-20"));
    expect(m.mrrCents).toBe(2000);
    expect(m.members).toBe(1);
    expect(newCustomers(ds, { start: "2026-10-01", end: "2026-11-30" }, "plus")).toHaveLength(1);
    const t = trialToPaid(ds, { start: "2026-10-01", end: "2026-10-31" }, NOW, 14);
    expect(t.converted).toHaveLength(1);
    expect(t.eligible).toHaveLength(1);
  });

  const sixMonth = (mode: "auto" | "fixed" | "unknown") => {
    const b = new Builder();
    const fam = b.account("Six-month family");
    const sub = b.sub(fam, "plus_six_month", D("2026-12-01"), { renewalMode: mode, currentPeriodEnd: D("2027-06-01") });
    b.pay("plus", fam, 7900, D("2026-12-01"), "sub_first", { subscriptionId: sub.id });
    return b;
  };
  it("$79 six-month auto-renewing: $79 cash, ≈$13.17 MRR", () => {
    const b = sixMonth("auto");
    expect(cashSummary(b.ds, DEC).netCents).toBe(7900);
    const m = mrrAt(b.ds, NOW);
    expect(m.mrrCents).toBeCloseTo(7900 / 6, 10);
    expect((Math.round(m.mrrCents) / 100).toFixed(2)).toBe("13.17");
  });
  it("$79 fixed-term: $79 cash, paid access through expiry, $0 MRR", () => {
    const b = sixMonth("fixed");
    expect(cashSummary(b.ds, DEC).netCents).toBe(7900);
    const m = mrrAt(b.ds, NOW);
    expect(m.mrrCents).toBe(0);
    expect(m.members).toBe(1);
    expect(mrrAt(b.ds, D("2027-06-02")).members).toBe(0);
  });
  it("$79 unknown renewal terms: $79 cash, paid access, flagged for review, excluded from confirmed MRR", () => {
    const b = sixMonth("unknown");
    expect(cashSummary(b.ds, DEC).netCents).toBe(7900);
    const m = mrrAt(b.ds, NOW);
    expect(m.mrrCents).toBe(0);
    expect(m.members).toBe(1);
    expect(m.unverified).toHaveLength(1);
    expect(needsAttention(b.ds, NOW).find((x) => x.key === "unknown_terms")?.count).toBe(1);
  });
  it("three active auto-renewing $79 plans contribute exactly $39.50 MRR", () => {
    const b = new Builder();
    for (let i = 0; i < 3; i++) {
      const f = b.account(`F${i}`);
      const s = b.sub(f, "plus_six_month", D("2026-12-01"), { renewalMode: "auto", currentPeriodEnd: D("2027-06-01") });
      b.pay("plus", f, 7900, D("2026-12-01"), "sub_first", { subscriptionId: s.id });
    }
    expect(mrrAt(b.ds, NOW).mrrCents).toBe(3950);
  });
  it("Plus $20 + $3,000 placement deposit in the same period: $3,020 cash, 1 distinct customer, 2 offers, $20 MRR", () => {
    const b = new Builder();
    const fam = b.account("Both-offers family");
    const sub = b.sub(fam, "plus_monthly", D("2026-12-02"), { renewalMode: "auto", currentPeriodEnd: D("2027-01-02") });
    b.pay("plus", fam, 2000, D("2026-12-02"), "sub_first", { subscriptionId: sub.id });
    const deal = b.deal("placement", fam, null, D("2026-12-04"));
    b.pay("placement", fam, 300000, D("2026-12-10"), "placement_deposit", { dealId: deal.id });
    expect(cashSummary(b.ds, DEC).netCents).toBe(302000);
    expect(payingAccounts(b.ds, DEC).size).toBe(1);
    expect(newCustomers(b.ds, DEC)).toHaveLength(1);
    expect(newCustomers(b.ds, DEC, "plus")).toHaveLength(1);
    expect(newCustomers(b.ds, DEC, "placement")).toHaveLength(1);
    expect(offersPurchased(b.ds, DEC).get(fam.id)?.size).toBe(2);
    expect(mrrAt(b.ds, NOW).mrrCents).toBe(2000);
  });
  it("plan change does not double-count members or MRR", () => {
    const b = new Builder();
    const fam = b.account("Upgrader");
    const m1 = b.sub(fam, "plus_monthly", D("2026-10-01"), { renewalMode: "auto", status: "canceled", endedAt: D("2026-12-01") });
    b.pay("plus", fam, 2000, D("2026-10-01"), "sub_first", { subscriptionId: m1.id });
    const s6 = b.sub(fam, "plus_six_month", D("2026-12-01"), { renewalMode: "auto", replacesNativeId: m1.nativeId, currentPeriodEnd: D("2027-06-01") });
    b.pay("plus", fam, 7900, D("2026-12-01"), "sub_first", { subscriptionId: s6.id });
    const m = mrrAt(b.ds, NOW);
    expect(m.members).toBe(1);
    expect(m.mrrCents).toBeCloseTo(7900 / 6, 10);
    expect(newCustomers(b.ds, ALL, "plus")).toHaveLength(1);
  });
});

describe("4. Attribution: one credit per purchase; unmatched sales reconcile via Unknown", () => {
  const b = new Builder();
  const fam = b.account("Returning email visitor");
  b.touch(fam, D("2026-11-01"), "organic_instagram", { utmSource: "instagram", utmMedium: "social", linkCode: "ig-post-1101" });
  b.lead("plus", fam, D("2026-11-01"), { firstUtmSource: "instagram", firstUtmMedium: "social" });
  b.touch(fam, D("2026-12-05"), "email", { utmSource: "mailerlite", utmMedium: "email", linkCode: "em-1205" });
  b.touch(fam, D("2026-12-06"), "direct");
  const sub = b.sub(fam, "plus_monthly", D("2026-12-06"), { renewalMode: "auto" });
  b.pay("plus", fam, 2000, D("2026-12-06"), "sub_first", { subscriptionId: sub.id });
  b.pay("plus", null, 7900, D("2026-12-07"), "pass_purchase"); // unmatched sale

  it("first-touch credits Instagram once; last non-direct credits email once", () => {
    const ft = creditedAcquisitions(b.ds, DEC, "plus", "first_touch", 30).filter((a) => a.accountId === fam.id);
    expect(ft).toHaveLength(1);
    expect(ft[0].credit.channelCode).toBe("organic_instagram");
    const ln = creditedAcquisitions(b.ds, DEC, "plus", "last_non_direct", 30).filter((a) => a.accountId === fam.id);
    expect(ln).toHaveLength(1);
    expect(ln[0].credit.channelCode).toBe("email");
    // with a 1-day lookback the email touch (25h earlier) is outside the window → only the direct visit remains
    expect(attribute(b.ds, fam.id, D("2026-12-06T20:00:00Z"), "last_non_direct", 1).channelCode).toBe("direct");
  });
  it("unmatched sale appears in Unknown and channels reconcile to total cash", () => {
    for (const model of ["first_touch", "last_non_direct", "self_reported"] as const) {
      const rows = channelTable(b.ds, DEC, model, 30);
      const total = rows.reduce((a, r) => a + r.netCashCents, 0);
      expect(total).toBe(cashSummary(b.ds, DEC).netCents);
      expect(rows.find((r) => r.channel === "unknown")!.netCashCents).toBeGreaterThanOrEqual(7900);
      expect(rows.reduce((a, r) => a + r.newCustomers, 0)).toBe(2);
    }
    expect(creditedCash(b.ds, DEC, null, "first_touch", 30).length).toBe(2);
  });
});

describe("6. Cheap leads vs. expensive leads", () => {
  const b = new Builder();
  const mk = (name: string, leads: number, qac: number, payers: number) => {
    const c = b.campaign(name, "placement");
    const s = b.adSet(c, name + " set", "meta_prospecting", "cold");
    const ad = b.ad(s, name + " ad");
    b.daily(ad, "2026-12-01", 15000); b.daily(ad, "2026-12-02", 15000);
    for (let i = 0; i < leads; i++) {
      const fam = b.account(`${name} fam ${i}`);
      const lead = b.lead("placement", fam, D("2026-12-02"), { adId: ad.id, sourceSystem: "meta_instant_form", qualification: i < qac ? "qualified" : "unknown" });
      if (i < qac) {
        const deal = b.deal("placement", fam, lead, D("2026-12-02"));
        b.appt(deal, lead, D("2026-12-06"), { outcome: "attended", qualified: true });
        if (i < payers) b.pay("placement", fam, 300000, D("2026-12-12"), "placement_deposit", { dealId: deal.id });
      }
    }
    return c;
  };
  const A = mk("Campaign A", 100, 3, 0);
  const B = mk("Campaign B", 40, 8, 2);
  it("A: $3/lead, $100/qualified attended call · B: $7.50/lead, $37.50/qualified attended call", () => {
    const tree = metaTree(b.ds, DEC, NOW);
    const a = tree.find((n) => n.id === A.id)!; const bb = tree.find((n) => n.id === B.id)!;
    expect(a.delivery.spendCents).toBe(30000);
    expect(a.delivery.spendCents / a.outcomes.leads.length).toBe(300);
    expect(a.delivery.spendCents / a.outcomes.qualifiedAttended).toBe(10000);
    expect(bb.delivery.spendCents / bb.outcomes.leads.length).toBe(750);
    expect(bb.delivery.spendCents / bb.outcomes.qualifiedAttended).toBe(3750);
    // eventual cash: A generated none, B generated $6,000 from two deposits on $300 spend
    expect(a.outcomes.netCashCents).toBe(0);
    expect(bb.outcomes.netCashCents).toBe(600000);
    expect(bb.outcomes.netCashCents / bb.delivery.spendCents).toBe(20);
  });
  it("spend is never multiplied by joining to leads", () => {
    const rows = channelTable(b.ds, DEC, "first_touch", 30);
    expect(rows.find((r) => r.channel === "meta_prospecting")!.spendCents).toBe(60000);
    expect(leadsInRange(b.ds, DEC).length).toBe(140);
  });
  it("funnel counts skips as reaching earlier stages", () => {
    const f = funnel(b.ds, "placement", DEC, "cohort", NOW);
    const byCode = Object.fromEntries(f.map((r) => [r.code, r.reached]));
    expect(byCode.applied).toBe(11);
    expect(byCode.qualified).toBe(11);
    expect(byCode.evaluation_sent).toBe(11); // skipped but reached later stages
    expect(byCode.call_attended).toBe(11);
    expect(byCode.deposit_paid).toBe(2);
  });
});
