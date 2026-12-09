// LABELED SYNTHETIC DEMO DATA. Every name is prefixed "DEMO" and it is written to a separate
// business flagged is_demo, so it can never mix with live numbers. Deterministic (seeded) so screenshots repeat.
import { Builder } from "./builder";
import type { Account, Ad } from "../types";
import { addDays, localDate, startOfLocalDay } from "../time";

function rng(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export function buildDemo(now = new Date(), days = 150): Builder {
  const R = rng(20261209);
  const pick = <T,>(xs: T[]) => xs[Math.floor(R() * xs.length)];
  const chance = (p: number) => R() < p;
  const b = new Builder(true);
  const today = localDate(now);
  const start = addDays(today, -days);
  const at = (date: string, hour = 9 + Math.floor(R() * 10)) => new Date(startOfLocalDay(date).getTime() + hour * 3600000 + Math.floor(R() * 3600000));
  const plusDays = (d: Date, n: number) => new Date(d.getTime() + n * 86400000);
  const past = (d: Date) => d.getTime() < now.getTime();

  // ---------------- Meta structure
  const c1 = b.campaign("[DEMO] Placement | Instant Form | Prospecting", "placement", { nativeId: "demo-c-100" });
  const s1 = b.adSet(c1, "[DEMO] Prospecting | Parents HS 15-17 | Broad", "meta_prospecting", "cold", "Parents of HS athletes, US, broad", { nativeId: "demo-s-110" });
  const c2 = b.campaign("[DEMO] Placement | Website | Retargeting", "placement", { nativeId: "demo-c-200" });
  const s2 = b.adSet(c2, "[DEMO] Retargeting | Site visitors + IG engagers 30d", "meta_retargeting", "warm", "Visitors 30d + IG engagers", { nativeId: "demo-s-210" });
  const c3 = b.campaign("[DEMO] Plus | Roster alerts | Prospecting", "plus", { nativeId: "demo-c-300" });
  const s3 = b.adSet(c3, "[DEMO] Prospecting | Recruiting interest | LAL", "meta_prospecting", "cold", "Lookalike 1% of Plus members", { nativeId: "demo-s-310" });
  const ads: { ad: Ad; offer: "placement" | "plus"; base: number; leadRate: number; qual: number; form: boolean }[] = [
    { ad: b.ad(s1, "[DEMO] Cut from the team?", { nativeId: "demo-a-111", hook: "Cut from the team?", angle: "Second chance", creativeName: "Parent UGC video" }), offer: "placement", base: 2400, leadRate: 0.12, qual: 0.22, form: true },
    { ad: b.ad(s1, "[DEMO] Coaches don't answer emails", { nativeId: "demo-a-112", hook: "Coaches aren't reading your emails", angle: "Insider access", creativeName: "Founder talking head" }), offer: "placement", base: 2000, leadRate: 0.05, qual: 0.55, form: true },
    { ad: b.ad(s2, "[DEMO] Placement results carousel", { nativeId: "demo-a-211", hook: "37 athletes placed", angle: "Proof", creativeName: "Results carousel", creativeFormat: "carousel" }), offer: "placement", base: 900, leadRate: 0.05, qual: 0.6, form: false },
    { ad: b.ad(s3, "[DEMO] Roster spot just opened", { nativeId: "demo-a-311", hook: "A roster spot just opened", angle: "Urgency", creativeName: "Alert screenshot", creativeFormat: "image" }), offer: "plus", base: 1100, leadRate: 0.08, qual: 1, form: false },
  ];

  const families: Account[] = [];
  let famN = 0;
  const newFamily = (d: Date) => { const a = b.account(`DEMO Family ${String(++famN).padStart(3, "0")}`, "family", d); families.push(a); return a; };
  const plusMembers: { acc: Account; since: Date }[] = [];

  const placementFlow = (acc: Account, lead: ReturnType<Builder["lead"]>, created: Date, quality: number) => {
    const deal = b.deal("placement", acc, lead, created, { owner: "Chase" });
    if (lead.qualification !== "qualified") {
      if (lead.qualification === "disqualified") { deal.status = "lost"; deal.lossReason = pick(["Grad year too far out", "Not a fit for program level", "Budget"]); }
      return;
    }
    const evalAt = plusDays(created, 1 + R() * 4);
    if (!past(evalAt) || chance(0.07)) { deal.nextAction = "Send evaluation"; deal.nextActionDue = localDate(plusDays(created, 2)); return; }
    b.stage(deal, "evaluation_sent", evalAt);
    if (chance(0.22)) { deal.nextAction = "Follow up to book review call"; deal.nextActionDue = localDate(plusDays(evalAt, 2)); return; }
    let callAt = plusDays(evalAt, 2 + R() * 5);
    callAt = new Date(callAt.getTime() - (callAt.getTime() % 3600000));
    if (chance(0.15)) { // reschedule once
      const old = b.appt(deal, lead, callAt, { status: "rescheduled" });
      callAt = plusDays(callAt, 2);
      old.rescheduledToNativeId = "resched";
    }
    if (chance(0.05)) { b.appt(deal, lead, callAt, { status: "canceled" }); deal.status = "lost"; deal.lossReason = "Canceled call, unresponsive"; return; }
    const isPast = past(callAt);
    const outcome = !isPast ? "unknown" : now.getTime() - callAt.getTime() < 3 * 86400000 && chance(0.4) ? "unknown" : chance(0.8 * quality + 0.1) ? "attended" : "no_show";
    b.appt(deal, lead, callAt, { outcome, qualified: outcome === "attended" ? chance(0.92) : null });
    if (outcome !== "attended") { if (outcome === "no_show") { deal.nextAction = "Rebook no-show"; deal.nextActionDue = localDate(plusDays(callAt, 1)); } return; }
    b.stage(deal, "offer_made", plusDays(callAt, 0.1));
    if (!chance(0.38 * quality + 0.1)) { if (chance(0.6)) { deal.status = "lost"; deal.lossReason = pick(["Price", "Going with club coach", "Timing", "Chose another service"]); } else { deal.nextAction = "Check in on offer"; deal.nextActionDue = localDate(plusDays(callAt, 4)); } return; }
    const signAt = plusDays(callAt, 1 + R() * 6);
    if (!past(signAt)) return;
    const ag = b.agreement(deal, signAt, 600000);
    const i1 = b.installment(ag, 1, 300000, "upfront");
    const i2 = b.installment(ag, 2, 300000, "at_commitment");
    const dep = b.pay("placement", acc, 300000, plusDays(signAt, 0.05), "placement_deposit", { dealId: deal.id, installmentId: i1.id });
    deal.status = "won"; deal.wonAt = signAt; deal.stageCode = "deposit_paid";
    const commitAt = plusDays(signAt, 35 + R() * 60);
    if (past(commitAt) && chance(0.6)) {
      ag.commitmentAt = commitAt;
      const payAt = plusDays(commitAt, 2 + R() * 20);
      if (past(payAt) && chance(0.75)) b.pay("placement", acc, 300000, payAt, "placement_installment", { dealId: deal.id, installmentId: i2.id });
      if (chance(0.3)) ag.placementCompletedAt = plusDays(commitAt, 20);
    }
    if (chance(0.06)) {
      const rr = b.refundRequest(ag, pick(["roster_spot", "qualifying_injury"]), plusDays(signAt, 20), { amountRequestedCents: 150000 });
      if (chance(0.5)) { rr.outcome = "partially_approved"; rr.decidedBy = "Chase"; rr.decidedAt = plusDays(signAt, 24); const rf = b.refund(dep, 150000, plusDays(signAt, 25), { reason: rr.kind }); rr.refundId = rf.id; }
    }
  };

  // ---------------- day loop
  let tgMembers = 3100;
  for (let d = start; d <= today; d = addDays(d, 1)) {
    const dow = new Date(d + "T12:00:00Z").getUTCDay();
    for (const a of ads) {
      const spend = Math.round(a.base * (0.75 + R() * 0.5) * (dow === 0 || dow === 6 ? 0.85 : 1));
      const impressions = Math.round(spend * (2.2 + R()));
      const clicks = Math.round(impressions * (0.008 + R() * 0.006));
      const leads = Math.floor(spend / 100 * a.leadRate + R());
      b.daily(a.ad, d, spend, { impressions, linkClicks: clicks, dailyReach: Math.round(impressions * 0.82), metaLeads: a.form ? leads : 0, metaResults: leads, metaResultType: a.form ? "leads" : "link_clicks" });
      for (let i = 0; i < leads; i++) {
        const created = at(d);
        if (a.offer === "placement") {
          const fam = newFamily(created);
          const q = chance(a.qual) ? "qualified" : chance(0.5) ? "disqualified" : "unknown";
          const lead = b.lead("placement", fam, created, { sourceSystem: a.form ? "meta_instant_form" : "typeform", adId: a.ad.id, formId: a.form ? "demo-form-1" : null,
            firstUtmSource: a.form ? null : "facebook", firstUtmMedium: a.form ? null : "paid_social", firstUtmContent: a.form ? null : a.ad.nativeId,
            qualification: q as never, lifecycleTemperature: a.ad.adSetId === s2.id ? "warm" : "cold", selfReportedSource: chance(0.5) ? pick(["Instagram ad", "Facebook ad", "Saw an ad"]) : null });
          placementFlow(fam, lead, created, a.ad.hook?.startsWith("Coaches") ? 1 : a.ad.adSetId === s2.id ? 0.9 : 0.55);
        } else if (chance(0.55)) {
          const fam = newFamily(created);
          b.touch(fam, created, "meta_prospecting", { adId: a.ad.id, kind: "ad_click", utmSource: "facebook", utmMedium: "paid_social", source: "checkout_utm", audienceTemperature: "cold" });
          plusPurchase(fam, created, chance(0.5));
        }
      }
    }
    // organic placement applications
    const organic: [string, string, string | null, number][] = [["instagram", "story", "organic_instagram", 0.5], ["x", "post", "organic_x", 0.15], ["google", "organic", "organic_search", 0.35],
      ["coach", "referral", "coach_referral", 0.25], ["team", "referral", "team_referral", 0.08], ["mailerlite", "email", "email", 0.2]];
    for (const [src, med, , p] of organic) {
      if (!chance(p)) continue;
      const created = at(d);
      const fam = newFamily(created);
      const lc = `${src === "instagram" ? "ig-story" : src === "x" ? "x-post" : src === "coach" ? "coach-ramirez" : src === "team" ? "team-socal-elite" : src === "mailerlite" ? "em" : "seo"}-${d.replace(/-/g, "")}-01`;
      const lead = b.lead("placement", fam, created, { sourceSystem: "typeform", firstUtmSource: src, firstUtmMedium: med, firstLinkCode: lc, firstUtmContent: lc,
        qualification: chance(0.5) ? "qualified" : "unknown", lifecycleTemperature: med === "email" ? "warm" : "unknown", selfReportedSource: chance(0.4) ? pick(["Coach told us", "Instagram", "Google", "Friend"]) : null });
      placementFlow(fam, lead, created, med === "referral" ? 1 : 0.75);
    }
    // word of mouth / DMs with self-report only
    if (chance(0.12)) { const c = at(d); const fam = newFamily(c); const l = b.lead("placement", fam, c, { sourceSystem: "lead_sheet", selfReportedSource: "DM'd Chase on Instagram", qualification: "qualified" }); placementFlow(fam, l, c, 0.9); }

    // Plus: free Telegram members (aggregate) and identifiable signups
    tgMembers += Math.round(4 + R() * 9 - (R() < 0.2 ? 6 : 0));
    b.ds.telegramDaily.push({ date: d, channelName: "Recruiting Insider", memberCount: tgMembers });
    const signups = Math.floor(R() * 4);
    for (let i = 0; i < signups; i++) {
      const t = at(d);
      const identifiable = chance(0.6);
      const fam = identifiable ? newFamily(t) : null;
      b.signup(fam, t, { source: "telegram_bot", utmSource: "telegram", utmMedium: "bot" });
      if (fam && chance(0.22)) plusPurchase(fam, plusDays(t, 1 + R() * 10), chance(0.65));
    }
    if (chance(0.35)) { const t = at(d); const fam = newFamily(t); b.touch(fam, t, "organic_search", { utmSource: "google", utmMedium: "organic", source: "checkout_utm" }); plusPurchase(fam, t, false); } // direct paid via search
    if (chance(0.1)) { const t = at(d); const fam = newFamily(t); b.touch(fam, t, "direct", { source: "checkout_utm" }); plusPurchase(fam, t, false); }

    // GA4 aggregate traffic
    for (const [src, med, sessions] of [["(direct)", "(none)", 30], ["instagram", "story", 22], ["facebook", "paid_social", 55], ["google", "organic", 40], ["mailerlite", "email", 12], ["x", "post", 6], ["coach", "referral", 5]] as [string, string, number][]) {
      const s = Math.round(sessions * (0.6 + R() * 0.8));
      b.ds.webDaily.push({ date: d, source: src, medium: med, campaign: med === "paid_social" ? "placement-eval" : "(not set)", content: "(not set)", landingPage: pick(["/apply", "/plus", "/"]),
        sessions: s, users: Math.round(s * 0.9), engagedSessions: Math.round(s * 0.55), keyEvents: Math.round(s * 0.04) });
    }
  }

  function plusPurchase(fam: Account, t: Date, trial: boolean) {
    if (!past(t)) return;
    const r = R();
    if (r < 0.62) { // monthly
      const trialEnd = trial ? plusDays(t, 7) : null;
      const firstPay = trial ? trialEnd! : t;
      const convert = !trial || chance(0.55);
      const sub = b.sub(fam, "plus_monthly", t, { renewalMode: "auto", trialStart: trial ? t : null, trialEnd, status: trial && !past(firstPay) ? "trialing" : "active" });
      if (trial) b.subEvent(sub, "trial_started", t);
      if (!convert || !past(firstPay)) { if (trial && past(firstPay) && !convert) { sub.status = "canceled"; sub.endedAt = firstPay; } return; }
      b.pay("plus", fam, 2000, firstPay, "sub_first", { subscriptionId: sub.id });
      plusMembers.push({ acc: fam, since: firstPay });
      let p = firstPay; let k = 0;
      const life = R() < 0.25 ? 1 : R() < 0.5 ? 3 : 99;
      while (true) {
        const next = new Date(p); next.setUTCMonth(next.getUTCMonth() + 1);
        if (!past(next)) { sub.currentPeriodStart = p; sub.currentPeriodEnd = next; break; }
        k++;
        if (k >= life) { sub.status = "canceled"; sub.cancelRequestedAt = plusDays(next, -5); sub.endedAt = next; sub.currentPeriodEnd = next; b.subEvent(sub, "canceled", next); break; }
        if (chance(0.03)) { sub.status = "past_due"; sub.currentPeriodStart = next; sub.currentPeriodEnd = new Date(next.getTime() + 30 * 86400000); b.subEvent(sub, "payment_failed", next); break; }
        b.pay("plus", fam, 2000, next, "sub_renewal", { subscriptionId: sub.id });
        p = next;
      }
    } else { // six-month: auto / fixed / unknown terms
      const mode = r < 0.8 ? "auto" : r < 0.92 ? "fixed" : "unknown";
      const end = new Date(t); end.setUTCMonth(end.getUTCMonth() + 6);
      const sub = b.sub(fam, "plus_six_month", t, { renewalMode: mode, renewalModeSource: mode === "unknown" ? "unset" : "stripe_price", currentPeriodEnd: end, status: past(end) ? (mode === "auto" ? "active" : "expired") : "active",
        endedAt: past(end) && mode !== "auto" ? end : null });
      b.pay("plus", fam, 7900, t, "pass_purchase", { subscriptionId: sub.id });
      plusMembers.push({ acc: fam, since: t });
      if (past(end) && mode === "auto") { b.pay("plus", fam, 7900, end, "sub_renewal", { subscriptionId: sub.id }); const e2 = new Date(end); e2.setUTCMonth(e2.getUTCMonth() + 6); sub.currentPeriodStart = end; sub.currentPeriodEnd = e2; }
    }
  }

  // Plus members who later buy placement (the upgrade path)
  for (const m of plusMembers.filter(() => chance(0.07))) {
    const created = plusDays(m.since, 10 + R() * 50);
    if (!past(created)) continue;
    const lead = b.lead("placement", m.acc, created, { sourceSystem: "typeform", firstUtmSource: "telegram", firstUtmMedium: "post", qualification: "qualified", lifecycleTemperature: "hot" });
    placementFlow(m.acc, lead, created, 1);
  }

  // Team deal: one purchasing organization, 12 seats
  const team = b.account("DEMO SoCal Elite Travel Team", "organization", at(addDays(today, -40)));
  const ts = b.sub(team, "plus_six_month", at(addDays(today, -40)), { renewalMode: "auto", seats: 12, priceCents: 79000, currentPeriodEnd: plusDays(now, 140) });
  b.pay("plus", team, 79000, at(addDays(today, -40)), "pass_purchase", { subscriptionId: ts.id });
  b.touch(team, at(addDays(today, -45)), "team_referral", { utmSource: "team", utmMedium: "referral", linkCode: "team-socal-elite-01" });

  // An offline payment, an unmatched Stripe payment and fulfillment costs
  const fam0 = families.find((f) => b.ds.agreements.some((a) => a.accountId === f.id));
  if (fam0) b.pay("placement", fam0, 50000, at(addDays(today, -12)), "placement_other", { source: "offline", nativeId: "demo-offline-1" });
  b.pay("plus", null, 2000, at(addDays(today, -3)), "sub_first", { nativeId: "demo-unmatched-1" });
  for (let m = 0; m < 5; m++) {
    const d = addDays(today, -30 * m);
    b.cost("fulfillment", d, 45000 + Math.round(R() * 20000), "placement", "direct", "DEMO evaluation video editing");
    b.cost("software", d, 12900, null, "unallocated", "DEMO software (shared)");
  }
  // Tracking links + content
  const lnk = (code: string, label: string, src: string, med: string, camp: string, ch: string) => b.ds.trackingLinks.push({ id: crypto.randomUUID(), linkCode: code, label, destinationUrl: "https://example.com/apply",
    utmSource: src, utmMedium: med, utmCampaign: camp, utmContent: code, utmTerm: null, channelCode: ch, offerCode: "placement", partnerName: null, createdAt: now });
  lnk(`ig-story-${addDays(today, -2).replace(/-/g, "")}-01`, "DEMO IG story: placement results", "instagram", "story", "placement-eval", "organic_instagram");
  lnk("coach-ramirez-20261101-01", "DEMO Coach Ramirez referral link", "coach-ramirez", "referral", "placement-eval", "coach_referral");
  for (let i = 0; i < 8; i++) {
    const d = addDays(today, -i * 3);
    const id = crypto.randomUUID();
    b.ds.contentItems.push({ id, nativeId: `demo-ig-${i}`, kind: "story", platform: "instagram", title: `DEMO story ${i + 1}: roster alert`, publishedAt: at(d), channelCode: "organic_instagram", linkCode: `ig-story-${d.replace(/-/g, "")}-01` });
    b.ds.contentDaily.push({ contentId: id, date: d, impressions: 1500 + Math.round(R() * 1500), reach: 1300 + Math.round(R() * 1000), engagements: 40 + Math.round(R() * 80), clicks: 15 + Math.round(R() * 40), opens: null });
  }
  // Period reach for the current month-to-date and last 7 days at campaign level (supported grain)
  for (const c of [c1, c2, c3]) {
    const sum = (from: string) => b.ds.adDaily.filter((r) => r.date >= from && b.ds.ads.find((a) => a.id === r.adId && b.ds.adSets.find((s) => s.id === a.adSetId)?.campaignId === c.id)).reduce((a, r) => a + r.impressions, 0);
    for (const from of [today.slice(0, 8) + "01", addDays(today, -6)]) {
      const imp = sum(from);
      b.ds.adPeriodReach.push({ level: "campaign", nativeId: c.nativeId, dateStart: from, dateStop: today, reach: Math.round(imp / 1.9), impressions: imp, frequency: 1.9 });
    }
  }
  // Decision targets so the demo shows rankings
  for (const s of b.ds.decisionSettings) s.acceptableCostCents = b.offer("placement").id === s.offerId ? 20000 : 4000;
  // Monthly goals for the current month
  const ms = today.slice(0, 8) + "01";
  b.ds.goals.push({ id: crypto.randomUUID(), offerId: null, metric: "net_cash", month: ms, target: 3500000 }, { id: crypto.randomUUID(), offerId: null, metric: "qualified_leads", month: ms, target: 60 },
    { id: crypto.randomUUID(), offerId: null, metric: "attended_calls", month: ms, target: 30 }, { id: crypto.randomUUID(), offerId: null, metric: "new_customers", month: ms, target: 40 },
    { id: crypto.randomUUID(), offerId: null, metric: "ad_spend", month: ms, target: 200000 });
  // Realism: placement deals untouched for 45+ days before a deposit are closed out as lost, as a real pipeline would be.
  for (const d of b.ds.deals) {
    const stale = now.getTime() - d.createdAt.getTime() > 45 * 86400000;
    if (d.status === "open" && stale && !["deposit_paid", "committed", "placement_completed"].includes(d.stageCode)) {
      d.status = "lost"; d.lossReason = "Went cold (no reply after follow-ups)"; d.nextAction = null; d.nextActionDue = null;
    }
  }
  return b;
}
