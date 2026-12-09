import Link from "next/link";
import { Suspense } from "react";
import { pageContext, type SP } from "@/lib/context";
import { FilterBar } from "../client";
import { Coverage, Kpi, RateCell, Section, Pill, qs } from "../ui";
import { mrrAt, plusActivity, recurringChurn, renewalRates, subStates, trialToPaid } from "@/lib/metrics/subscriptions";
import { cashSummary } from "@/lib/metrics/money";
import { offerCodeOf } from "@/lib/metrics/index-cache";
import { inRange, rangeEndInstant } from "@/lib/time";
import { usd, num } from "@/lib/format";

export default async function Plus({ searchParams }: { searchParams: Promise<SP> }) {
  const { ds, f } = await pageContext(searchParams, { basis: "cohort" });
  const end = new Date(Math.min(rangeEndInstant(f.range, ds.timezone).getTime() - 1, f.now.getTime()));
  const m = mrrAt(ds, end);
  const mPrev = mrrAt(ds, new Date(rangeEndInstant(f.prior, ds.timezone).getTime() - 1));
  const act = plusActivity(ds, f.range, f.now);
  const churn = recurringChurn(ds, f.range, f.now);
  const cash = cashSummary(ds, f.range, { offerCode: "plus" });
  const window = ds.settings.trialConversionWindowDays;
  const t2p = trialToPaid(ds, f.range, f.now, window);
  const ren = renewalRates(ds, f.range, f.now);
  const states = [...subStates(ds).values()].filter((s) => offerCodeOf(ds, s.sub.offerId) === "plus");
  // free signups cohort: identifiable signups in the period; conversion measured only on matched ones whose window elapsed
  const signups = ds.freeSignups.filter((s) => inRange(s.signedUpAt, f.range, ds.timezone));
  const matched = signups.filter((s) => s.accountId);
  const convWindow = 30;
  const eligible = matched.filter((s) => s.signedUpAt.getTime() + convWindow * 86400000 <= f.now.getTime());
  const later = (acc: string, after: Date, pred: (s: (typeof states)[number]) => boolean) => states.some((s) => s.sub.accountId === acc && s.sub.startedAt >= after && s.sub.startedAt.getTime() <= after.getTime() + convWindow * 86400000 && pred(s));
  const toTrial = eligible.filter((s) => later(s.accountId!, s.signedUpAt, (x) => !!x.sub.trialStart));
  const toDirect = eligible.filter((s) => later(s.accountId!, s.signedUpAt, (x) => !x.sub.trialStart && !!x.firstPaidAt));
  const directNoRecord = act.firstPayments.filter((p) => p.accountId && !ds.freeSignups.some((s) => s.accountId === p.accountId) && !states.some((s) => s.sub.accountId === p.accountId && s.sub.trialStart));
  const tg = ds.telegramDaily.filter((t) => t.date <= f.range.end).sort((a, b) => a.date.localeCompare(b.date));
  const tgEnd = tg[tg.length - 1]; const tgStart = tg.filter((t) => t.date < f.range.start).pop();
  const planFilter = f.plan;
  const planRows = [...m.byPlan.entries()].filter(([k]) => !planFilter || k === planFilter);
  const rq = f.query;
  return (
    <>
      <div className="page-head"><div><h1>Recruiting Insider Plus</h1><div className="muted small">{f.range.label} · member counts at end of period · $20/month and $79 per six-month term at actual prices</div></div></div>
      <Suspense><FilterBar show={["range", "plan", "basis"]} basisDefault="cohort" /></Suspense>
      <div className="grid kpis">
        <Kpi label="Active paid members" value={num(m.members)} cur={m.members} prev={mPrev.members} href="/records?type=subscriptions&filter=active" sub={<span>{m.seats} seats incl. team deals</span>} />
        <Kpi label="MRR (confirmed)" value={usd(m.mrrCents, { precise: true })} cur={m.mrrCents} prev={mPrev.mrrCents} href="/records?type=subscriptions&filter=active"
          title="Σ actual price ÷ interval months over active, paid, auto-renewing terms. Full precision; display rounded."
          sub={m.unverified.length ? <Pill kind="warn">{m.unverified.length} unverified six-month terms excluded ({usd(m.unverifiedMonthlyEquivalent, { precise: true })}/mo if they renew)</Pill> : <span>auto-renewing only</span>} />
        <Kpi label="Net cash" value={usd(cash.netCents)} href={`/records${qs(rq, { type: "cash", offer: "plus" })}`} sub={<span>{act.firstPayments.length} first · {act.renewals.length} renewals · {act.passRepurchases.length} repurchases</span>} />
        <Kpi label="Recurring churn" value={churn.base.length ? `${((churn.lost.length / churn.base.length) * 100).toFixed(1)}%` : "N/A"} href="/records?type=subscriptions&filter=churned"
          sub={<span>{churn.lost.length} lost of {churn.base.length} opening auto-renewing accounts</span>} />
        <Kpi label="Trial → first payment" value={t2p.eligible.length ? `${Math.round((t2p.converted.length / t2p.eligible.length) * 100)}%` : "N/A"} href="/records?type=subscriptions&filter=trials"
          sub={<span>{t2p.converted.length}/{t2p.eligible.length} trials past the {window}-day window · {t2p.pending} still open</span>} />
        <Kpi label="Failed payments" value={num(act.failedPayments)} href="/records?type=subscriptions&filter=past_due" sub={<span>{act.cancellationsScheduled.length} cancellations scheduled · {act.cancellationsEffective.length} effective · {act.expirations.length} pass expirations</span>} />
      </div>

      <div className="grid two section">
        <div>
          <h3>Paying accounts by plan (end of period)</h3>
          <div className="tablewrap"><table>
            <thead><tr><th>Plan</th><th className="num">Accounts</th><th className="num">Seats</th><th className="num">Auto</th><th className="num">Fixed term</th><th className="num">Unknown terms</th><th className="num">MRR</th></tr></thead>
            <tbody>{planRows.map(([k, v]) => <tr key={k}><td>{k}</td><td className="num">{v.members}</td><td className="num">{v.seats}</td><td className="num">{v.auto}</td><td className="num">{v.fixed}</td><td className="num">{v.unknown ? <span className="warn">{v.unknown}</span> : 0}</td><td className="num">{usd(v.mrrCents, { precise: true })}</td></tr>)}
              <tr className="total"><td>Total</td><td className="num">{m.members}</td><td className="num">{m.seats}</td><td colSpan={3}></td><td className="num">{usd(m.mrrCents, { precise: true })}</td></tr></tbody>
          </table></div>
          <div className="note">A team purchase counts as one account; its seats are shown separately. Overlapping terms after a plan change or retry count once ({m.duplicates.length} overlaps removed). {m.pastDue.length} past-due accounts are shown as at risk, not in MRR.</div>
        </div>
        <div>
          <h3>Retention (terms that came due in the period)</h3>
          <div className="card"><table><tbody>
            <tr><td>Monthly renewal rate</td><td className="num"><RateCell num={ren.monthly.renewed} den={ren.monthly.eligible} basis="monthly terms that came due in period and are past the 14-day grace" /></td></tr>
            <tr><td>Six-month renewal rate (auto-renewing)</td><td className="num"><RateCell num={ren.sixMonth.renewed} den={ren.sixMonth.eligible} basis="six-month auto terms that came due" /></td></tr>
            <tr><td>Pass repurchase rate (fixed term)</td><td className="num"><RateCell num={ren.passes.repurchased} den={ren.passes.eligible} basis="expiring fixed passes repurchased within grace" /></td></tr>
            <tr><td>Unknown-term renewals</td><td className="num"><RateCell num={ren.unknownTerms.renewed} den={ren.unknownTerms.eligible} basis="six-month terms with unverified renewal terms" /></td></tr>
            <tr><td>New paying accounts</td><td className="num">{act.newAccounts.length}</td></tr>
            <tr><td>Reactivated accounts</td><td className="num">{act.reactivated.length}</td></tr>
          </tbody></table></div>
        </div>
      </div>

      <Section title="Free → paid" note={`Rates use matched (identifiable) free signups in the period whose ${convWindow}-day window has elapsed. Telegram member counts are aggregate and are never used as a denominator.`}>
        <div className="grid kpis">
          <Kpi label="Telegram members (aggregate)" value={tgEnd ? num(tgEnd.memberCount) : "Not connected"} sub={tgEnd && tgStart ? <span>{tgEnd.memberCount - tgStart.memberCount >= 0 ? "+" : ""}{tgEnd.memberCount - tgStart.memberCount} in period</span> : undefined} href="/acquisition#telegram" />
          <Kpi label="Identifiable free signups" value={num(signups.length)} sub={<Coverage label="Matchable" n={matched.length} d={signups.length} />} href={`/records${qs(rq, { type: "signups" })}`} />
          <Kpi label="Free → trial" value={eligible.length ? `${Math.round((toTrial.length / eligible.length) * 100)}%` : "N/A"} sub={<span>{toTrial.length}/{eligible.length} eligible matched signups</span>} />
          <Kpi label="Free → direct paid" value={eligible.length ? `${Math.round((toDirect.length / eligible.length) * 100)}%` : "N/A"} sub={<span>{toDirect.length}/{eligible.length} eligible matched signups</span>} />
          <Kpi label="Direct paid, no trial or Telegram record" value={num(directNoRecord.length)} sub={<span>first payments in period</span>} href={`/records${qs(rq, { type: "payments", offer: "plus", filter: "first" })}`} />
        </div>
      </Section>

      <Section title="Unverified renewal terms" note="Six-month payments whose renewal terms are not confirmed by the Stripe price/subscription or an explicit import field. They count as cash and paid access, and are excluded from confirmed MRR until reviewed.">
        <div className="tablewrap"><table>
          <thead><tr><th>Account</th><th>Started</th><th className="num">Price</th><th>Renewal source</th><th>Paid through</th></tr></thead>
          <tbody>{m.unverified.length === 0 && <tr><td colSpan={5} className="muted">None.</td></tr>}
            {m.unverified.slice(0, 25).map((t) => <tr key={t.st.sub.id}><td>{ds.accounts.find((a) => a.id === t.st.sub.accountId)?.name ?? "—"}</td><td>{t.st.sub.startedAt.toISOString().slice(0, 10)}</td><td className="num">{usd(t.st.sub.priceCents)}</td><td>{t.st.sub.renewalModeSource}</td><td>{t.st.sub.currentPeriodEnd?.toISOString().slice(0, 10) ?? "—"}</td></tr>)}</tbody>
        </table></div>
        <div className="note">Fix at the source: add the Stripe price IDs and their renewal behavior to the plan in <Link href="/settings#plans">Settings</Link>, or import a renewal_mode column.</div>
      </Section>
    </>
  );
}
