import Link from "next/link";
import { Suspense } from "react";
import { pageContext, type SP } from "@/lib/context";
import { FilterBar } from "../client";
import { Coverage, Kpi, RateCell, Section, Pill, qs } from "../ui";
import { cashSummary } from "@/lib/metrics/money";
import { spendByChannel } from "@/lib/metrics/acquisition";
import { agreementSummary, installmentStates } from "@/lib/metrics/placement";
import { mrrAt, plusActivity, renewalRates } from "@/lib/metrics/subscriptions";
import { cashCohorts, payback } from "@/lib/metrics/insights";
import { offerCodeOf } from "@/lib/metrics/index-cache";
import { dateInRange, daysBetween, rangeEndInstant } from "@/lib/time";
import { usd, num, shortDate } from "@/lib/format";

export default async function Money({ searchParams }: { searchParams: Promise<SP> }) {
  const { ds, f } = await pageContext(searchParams);
  const r = f.range;
  const offers = ["placement", "plus"] as const;
  const cash = Object.fromEntries(offers.map((o) => [o, cashSummary(ds, r, { offerCode: o })])) as Record<string, ReturnType<typeof cashSummary>>;
  const total = cashSummary(ds, r);
  const spend = Object.fromEntries(offers.map((o) => [o, [...spendByChannel(ds, r, o).values()].reduce((a, b) => a + b, 0)]));
  const totalSpend = [...spendByChannel(ds, r).values()].reduce((a, b) => a + b, 0);
  const unallocatedSpend = totalSpend - spend.placement - spend.plus;
  const costs = ds.costs.filter((c) => dateInRange(c.incurredOn, r));
  const direct = (o: string, cat?: string) => costs.filter((c) => c.allocation === "direct" && offerCodeOf(ds, c.offerId) === o && (!cat || c.category === cat)).reduce((a, c) => a + c.amountCents, 0);
  const shared = costs.filter((c) => c.allocation !== "direct" || !c.offerId);
  const splitByCash = shared.filter((c) => c.allocation === "split_by_net_cash").reduce((a, c) => a + c.amountCents, 0);
  const splitEven = shared.filter((c) => c.allocation === "split_even").reduce((a, c) => a + c.amountCents, 0);
  const unallocated = shared.filter((c) => c.allocation === "unallocated").reduce((a, c) => a + c.amountCents, 0);
  const posCash = Math.max(1, Math.max(0, cash.placement.netCents) + Math.max(0, cash.plus.netCents));
  const alloc = (o: string) => direct(o) + splitEven / 2 + (splitByCash * Math.max(0, cash[o].netCents)) / posCash;
  const contribution = (o: string) => cash[o].netCents - cash[o].feesCents - alloc(o) - spend[o];
  const days = daysBetween(r.start, r.end) + 1;
  const overhead = ds.settings.overheadMonthlyCents != null ? (ds.settings.overheadMonthlyCents * days) / 30.4375 : null;
  const ag = agreementSummary(ds, r, f.today);
  const insts = installmentStates(ds, f.today).filter((s) => s.status === "due" || s.status === "conditional").sort((a, b) => (a.dueOn ?? "9").localeCompare(b.dueOn ?? "9"));
  const end = new Date(Math.min(rangeEndInstant(r, ds.timezone).getTime() - 1, f.now.getTime()));
  const m = mrrAt(ds, end);
  const act = plusActivity(ds, r, f.now);
  const ren = renewalRates(ds, r, f.now);
  const offer = f.offer;
  const cohorts = cashCohorts(ds, f.now, offer);
  const pb = payback(ds, f.now, f.model, f.lookback, offer);
  const feeCov = total.feeCoverage;
  const rq = f.query;
  return (
    <>
      <div className="page-head"><div><h1>Money & retention</h1><div className="muted small">{f.range.label} · cash on the date it was collected; sales tax excluded; fees shown separately</div></div><Link href="/data/reconcile" className="small">Reconcile with source exports →</Link></div>
      <Suspense><FilterBar show={["range", "offer", "model"]} /></Suspense>
      <div className="grid kpis">
        <Kpi label="Gross cash" value={usd(total.grossCents)} href={`/records${qs(rq, { type: "payments" })}`} sub={<span>{total.paymentCount} payments · tax excluded {usd(total.taxExcludedCents)}</span>} />
        <Kpi label="Refunds & disputes" value={usd(total.refundsCents + total.disputesCents - total.reversalsCents)} href={`/records${qs(rq, { type: "refunds" })}`} sub={<span>refunds {usd(total.refundsCents)} · disputes {usd(total.disputesCents)} · reversals {usd(total.reversalsCents)}</span>} />
        <Kpi label="Net cash collected" value={usd(total.netCents)} href={`/records${qs(rq, { type: "cash" })}`} />
        <Kpi label="Processing fees" value={usd(total.feesCents)} sub={<Coverage label="Fee known" n={feeCov.known} d={feeCov.total} />} />
        <Kpi label="Payments received vs. signed this period" value={usd(total.netCents)} sub={<span>Deals signed: {usd(ag.signedValueCents)} of agreement value (not cash)</span>} />
        <Kpi label="Contribution after ads" value={usd(contribution("placement") + contribution("plus") - unallocatedSpend)} sub={<span>{unallocated ? `${usd(unallocated)} shared costs unallocated` : "all costs allocated"}{overhead != null ? ` · after overhead ${usd(contribution("placement") + contribution("plus") - unallocatedSpend - unallocated - overhead)}` : ""}</span>} />
      </div>

      <Section title="Contribution by offer" note="Net cash − processing fees − entered direct fulfillment costs − allocated ad spend (by the campaign's offer). Shared costs follow their allocation rule; 'unallocated' stays in its own bucket.">
        <div className="tablewrap"><table>
          <thead><tr><th></th><th className="num">All-In Placement</th><th className="num">Insider Plus</th><th className="num">Unallocated</th><th className="num">Total</th></tr></thead>
          <tbody>
            <tr><td>Net cash</td><td className="num">{usd(cash.placement.netCents)}</td><td className="num">{usd(cash.plus.netCents)}</td><td className="num">{usd(total.netCents - cash.placement.netCents - cash.plus.netCents)}</td><td className="num">{usd(total.netCents)}</td></tr>
            <tr><td>− Processing fees</td><td className="num">{usd(cash.placement.feesCents)}</td><td className="num">{usd(cash.plus.feesCents)}</td><td></td><td className="num">{usd(total.feesCents)}</td></tr>
            <tr><td>− Direct fulfillment</td><td className="num">{usd(direct("placement", "fulfillment"))}</td><td className="num">{usd(direct("plus", "fulfillment"))}</td><td></td><td className="num">{usd(direct("placement", "fulfillment") + direct("plus", "fulfillment"))}</td></tr>
            <tr><td>− Other direct & allocated shared costs</td><td className="num">{usd(alloc("placement") - direct("placement", "fulfillment"))}</td><td className="num">{usd(alloc("plus") - direct("plus", "fulfillment"))}</td><td className="num">{usd(unallocated)}</td><td className="num">{usd(costs.reduce((a, c) => a + c.amountCents, 0) - direct("placement", "fulfillment") - direct("plus", "fulfillment"))}</td></tr>
            <tr><td>− Ad spend</td><td className="num">{usd(spend.placement)}</td><td className="num">{usd(spend.plus)}</td><td className="num">{usd(unallocatedSpend)}</td><td className="num">{usd(totalSpend)}</td></tr>
            <tr className="total"><td>Contribution after ads</td><td className="num">{usd(contribution("placement"))}</td><td className="num">{usd(contribution("plus"))}</td><td className="num">{usd(-unallocated - unallocatedSpend)}</td><td className="num">{usd(contribution("placement") + contribution("plus") - unallocated - unallocatedSpend)}</td></tr>
            {overhead != null && <tr><td>Optional overhead ({days} days of {usd(ds.settings.overheadMonthlyCents)}/mo)</td><td colSpan={3}></td><td className="num">{usd(-overhead)}</td></tr>}
          </tbody>
        </table></div>
        <div className="note">Cost coverage: {costs.length ? `${costs.length} cost entries in range` : <Pill kind="warn">no costs entered for this period — contribution is before fulfillment costs</Pill>} · <Link href="/data/import?kind=costs">add costs</Link></div>
      </Section>

      <div className="grid two section">
        <div>
          <h3>Upcoming & overdue placement installments</h3>
          <div className="tablewrap"><table>
            <thead><tr><th>Family</th><th>Status</th><th>Due</th><th className="num">Outstanding</th></tr></thead>
            <tbody>{insts.length === 0 && <tr><td colSpan={4} className="muted">None.</td></tr>}
              {insts.slice(0, 30).map((s) => <tr key={s.inst.id}><td><Link prefetch={false} href={`/deal/${s.agreement.dealId}`}>{ds.accounts.find((a) => a.id === s.agreement.accountId)?.name ?? "—"}</Link></td>
                <td>{s.status === "due" ? <Pill kind={s.dueOn && s.dueOn < f.today ? "bad" : "warn"}>{s.dueOn && s.dueOn < f.today ? "overdue" : "due"}</Pill> : <Pill>conditional: at commitment</Pill>}</td><td>{s.dueOn ?? "on commitment"}</td><td className="num">{usd(s.outstandingCents)}</td></tr>)}</tbody>
          </table></div>
        </div>
        <div>
          <h3>Insider Plus activity</h3>
          <div className="card"><table><tbody>
            <tr><td>Active paid access (end of period)</td><td className="num">{m.members} accounts · {m.seats} seats</td></tr>
            <tr><td>Paying accounts by plan</td><td className="num">{[...m.byPlan.entries()].map(([k, v]) => `${k.replace("plus_", "")} ${v.members}`).join(" · ") || "—"}</td></tr>
            <tr><td>MRR (confirmed, auto-renewing)</td><td className="num">{usd(m.mrrCents, { precise: true })}</td></tr>
            <tr><td>New / reactivated accounts</td><td className="num">{act.newAccounts.length} / {act.reactivated.length}</td></tr>
            <tr><td>First payments</td><td className="num">{act.firstPayments.length}</td></tr>
            <tr><td>Recurring renewals · pass repurchases</td><td className="num">{act.renewals.length} · {act.passRepurchases.length}</td></tr>
            <tr><td>Failed payments</td><td className="num">{act.failedPayments}</td></tr>
            <tr><td>Cancellations scheduled · effective</td><td className="num">{act.cancellationsScheduled.length} · {act.cancellationsEffective.length}</td></tr>
            <tr><td>Fixed-term expirations</td><td className="num">{act.expirations.length}</td></tr>
            <tr><td>Monthly renewal rate</td><td className="num"><RateCell num={ren.monthly.renewed} den={ren.monthly.eligible} basis="eligible monthly renewals due in period" /></td></tr>
            <tr><td>Six-month renewal rate</td><td className="num"><RateCell num={ren.sixMonth.renewed} den={ren.sixMonth.eligible} basis="six-month terms that came due" /></td></tr>
            <tr><td>Pass repurchase rate</td><td className="num"><RateCell num={ren.passes.repurchased} den={ren.passes.eligible} basis="expiring fixed passes" /></td></tr>
          </tbody></table></div>
        </div>
      </div>

      <Section title="Observed cash per acquired customer" note="Net cash collected within 30/60/90 days of each customer's first payment, by first-payment month. A cell stays blank until the whole cohort is old enough.">
        <div className="tablewrap"><table>
          <thead><tr><th>Cohort</th><th className="num">Customers</th><th className="num">30 days</th><th className="num">60 days</th><th className="num">90 days</th></tr></thead>
          <tbody>{cohorts.slice(-8).map((c) => <tr key={c.month}><td>{c.month}</td><td className="num">{c.customers}</td>{[c.d30, c.d60, c.d90].map((v, i) => <td key={i} className="num">{v == null ? <span className="faint">not mature</span> : usd(v)}</td>)}</tr>)}</tbody>
        </table></div>
      </Section>
      <Section title="Payback (paid-acquired customers)" note={`Cumulative realized contribution before acquisition cost (net cash − fees) from customers credited to Meta under ${f.model.replace(/_/g, " ")} vs. that month's Meta spend. Payback month = first month the cohort covers its spend.`}>
        <div className="tablewrap"><table>
          <thead><tr><th>Cohort</th><th className="num">Customers</th><th className="num">Ad spend</th><th className="num">Cumulative to date</th><th>Payback</th></tr></thead>
          <tbody>{pb.slice(-8).map((c) => <tr key={c.month}><td>{c.month}</td><td className="num">{num(c.customers)}</td><td className="num">{usd(c.spendCents)}</td><td className="num">{usd(c.cumulative[c.cumulative.length - 1] ?? 0)}</td>
            <td>{c.paybackMonth == null ? <span className="faint">not yet</span> : c.paybackMonth === 0 ? "same month" : `month ${c.paybackMonth}`}</td></tr>)}</tbody>
        </table></div>
        <div className="note">As of {shortDate(f.today)}. Payback compares observed cash only; it is not a forecast.</div>
      </Section>
    </>
  );
}
