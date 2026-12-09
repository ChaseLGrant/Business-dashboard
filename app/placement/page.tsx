import Link from "next/link";
import { Suspense } from "react";
import { pageContext, type SP } from "@/lib/context";
import { FilterBar } from "../client";
import { Funnel } from "../funnel";
import { Coverage, Kpi, RateCell, Section, qs } from "../ui";
import { funnel, effectiveEvents } from "@/lib/metrics/funnel";
import { agreementSummary, agreementLedger, showRate, closeRate, qacForLeads } from "@/lib/metrics/placement";
import { cashSummary } from "@/lib/metrics/money";
import { leadsInRange, spendByChannel } from "@/lib/metrics/acquisition";
import { newCustomers } from "@/lib/metrics/customers";
import { diffDays, median } from "@/lib/time";
import { idx } from "@/lib/metrics/index-cache";
import { usd, num, shortDate } from "@/lib/format";

export default async function Placement({ searchParams }: { searchParams: Promise<SP> }) {
  const { ds, f } = await pageContext(searchParams, { basis: "cohort" });
  const rows = funnel(ds, "placement", f.range, f.basis, f.now);
  const ag = agreementSummary(ds, f.range, f.today);
  const cash = cashSummary(ds, f.range, { offerCode: "placement" });
  const sr = showRate(ds, f.range, f.now);
  const cr = closeRate(ds, f.range);
  const leads = leadsInRange(ds, f.range, "placement");
  const q = qacForLeads(ds, leads, f.now);
  const spend = [...spendByChannel(ds, f.range, "placement").values()].reduce((a, b) => a + b, 0);
  const ev = effectiveEvents(ds);
  const offerId = idx(ds).offerByCode.get("placement")!.id;
  const deals = ds.deals.filter((d) => d.offerId === offerId);
  const tte = deals.map((d) => { const a = ev.get(d.id)?.get("qualified")?.at; const b = ev.get(d.id)?.get("evaluation_sent")?.at; return a && b && b >= a && (f.basis === "cohort" ? leads.some((l) => l.id === d.leadId) : b >= new Date(0)) ? diffDays(a, b) : null; }).filter((x): x is number => x != null);
  const evalSent = deals.filter((d) => { const e = ev.get(d.id)?.get("evaluation_sent")?.at; return e && (f.basis === "cohort" ? leads.some((l) => l.id === d.leadId) : true) && diffDays(e, f.now) > 7; });
  const evalHeld = evalSent.filter((d) => ds.appointments.some((a) => a.dealId === d.id && a.status === "scheduled" && a.outcome === "attended"));
  const ledger = agreementLedger(ds, f.today);
  const nc = newCustomers(ds, f.range, "placement");
  const rq = f.query;
  return (
    <>
      <div className="page-head"><div><h1>All-In Placement</h1><div className="muted small">{f.range.label} · funnel basis: {f.basis === "cohort" ? "outcomes to date of leads who applied in the period" : "activity: everything that happened in the period"}</div></div>
        <Link href="/settings#stages" className="small">Edit stages & targets</Link></div>
      <Suspense><FilterBar show={["range", "basis"]} basisDefault="cohort" /></Suspense>
      <div className="grid kpis">
        <Kpi label="Net cash" value={usd(cash.netCents)} href={`/records${qs(rq, { type: "cash", offer: "placement" })}`} sub={<span>gross {usd(cash.grossCents)} · refunds {usd(cash.refundsCents)} · fees {usd(cash.feesCents)}</span>} />
        <Kpi label="Signed value" value={usd(ag.signedValueCents)} href={`/records${qs(rq, { type: "agreements" })}`} sub={<span>{ag.signed.length} agreements · value ≠ cash</span>} />
        <Kpi label="Deposits received" value={usd(ag.depositsCents)} href={`/records${qs(rq, { type: "payments", filter: "placement_deposit" })}`} sub={<span>{nc.length} new customers</span>} />
        <Kpi label="Final payments due now" value={usd(ag.dueCents)} href="/records?type=installments&filter=due" sub={<span>{ag.overdue.length} overdue · conditional {usd(ag.conditionalCents)}</span>} />
        <Kpi label="Show rate" value={sr.attended.length + sr.noShow.length ? `${Math.round((sr.attended.length / (sr.attended.length + sr.noShow.length)) * 100)}%` : "N/A"} href={`/records${qs(rq, { type: "appointments" })}`}
          sub={<span>{sr.attended.length} attended / {sr.attended.length + sr.noShow.length} with outcome · {sr.unknown.length} unknown · {sr.upcoming.length} upcoming</span>} title="attended ÷ (attended + no-show), past non-canceled appointments; canceled/rescheduled excluded" />
        <Kpi label="Close rate" value={cr.won.length + cr.lost.length ? `${Math.round((cr.won.length / (cr.won.length + cr.lost.length)) * 100)}%` : "N/A"} href={`/records${qs(rq, { type: "deals", offer: "placement" })}`}
          sub={<span>{cr.won.length} won / {cr.won.length + cr.lost.length} resolved · {cr.open.length} still open (deals created in period)</span>} />
        <Kpi label="Cost per qualified attended call" value={q.qualifiedAttended ? usd(spend / q.qualifiedAttended) : "N/A"} href={`/meta${qs(rq, { offer: "placement" })}`}
          sub={<span>{usd(spend)} / {q.qualifiedAttended} opportunities (leads acquired in period)</span>} />
      </div>
      <div className="split small" style={{ marginTop: 8 }}>
        <Coverage label="Attendance recorded" n={q.attendanceCoverage.num} d={q.attendanceCoverage.den} />
        <Coverage label="Qualification recorded" n={q.qualificationCoverage.num} d={q.qualificationCoverage.den} />
      </div>

      <div className="grid two section">
        <div><h3>Funnel</h3><Funnel rows={rows} offer="placement" basis={f.basis === "cohort" ? "deals whose application is in the period, outcomes to date" : "all deals; 'reached' counts every deal ever at that stage"} /></div>
        <div>
          <h3>Highlights</h3>
          <div className="card"><table><tbody>
            <tr><td>Median time to evaluation (qualified → sent)</td><td className="num">{median(tte) == null ? "N/A" : `${median(tte)!.toFixed(1)} days`}</td><td className="small muted">n = {tte.length}</td></tr>
            <tr><td>Evaluation → held call</td><td className="num"><RateCell num={evalHeld.length} den={evalSent.length} basis="evaluations sent more than 7 days ago that later had an attended call" /></td><td></td></tr>
            <tr><td>Deposit-paying families awaiting commitment</td><td className="num"><Link href="/records?type=agreements&filter=awaiting_commitment">{ag.awaitingCommitment.length}</Link></td><td className="small muted">{usd(ag.awaitingCommitment.reduce((a, x) => a + x.totalCents / 2, 0))} conditional</td></tr>
            <tr><td>Commitments with a balance due</td><td className="num"><Link href="/records?type=installments&filter=due">{ag.commitmentsWithBalance.length}</Link></td><td className="small muted">{usd(ag.dueCents)} due</td></tr>
            <tr><td>Placements completed in period</td><td className="num">{ag.completed.length}</td><td></td></tr>
            <tr><td>Refund requests pending</td><td className="num"><Link href="/records?type=refund_requests&filter=pending">{ds.refundRequests.filter((r) => r.outcome === "pending").length}</Link></td><td className="small muted">only processed refunds reduce cash</td></tr>
          </tbody></table></div>
        </div>
      </div>

      <Section title="Agreements" note="Signed amount, conditional future installment, amount due now, cash collected and refunds are tracked separately, using the terms on each agreement.">
        <div className="tablewrap"><table>
          <thead><tr><th>Family</th><th>Signed</th><th className="num">Signed amount</th><th className="num">Collected</th><th className="num">Refunded</th><th className="num">Due now</th><th className="num">Conditional</th><th>Commitment</th><th>Refund requests</th></tr></thead>
          <tbody>{ledger.sort((a, b) => +b.agreement.signedAt - +a.agreement.signedAt).slice(0, 40).map((l) => {
            const acc = ds.accounts.find((a) => a.id === l.agreement.accountId);
            return (<tr key={l.agreement.id}>
              <td><Link prefetch={false} href={`/deal/${l.agreement.dealId}`}>{acc?.name ?? "—"}</Link></td><td>{shortDate(l.agreement.signedAt)}</td><td className="num">{usd(l.signedCents)}</td><td className="num">{usd(l.collectedCents)}</td>
              <td className="num">{l.refundedCents ? usd(l.refundedCents) : "—"}</td><td className="num">{l.dueNowCents ? <span className="warn">{usd(l.dueNowCents)}</span> : "—"}</td><td className="num">{l.conditionalCents ? usd(l.conditionalCents) : "—"}</td>
              <td>{l.agreement.commitmentAt ? shortDate(l.agreement.commitmentAt) : <span className="faint">awaiting</span>}</td>
              <td className="small">{l.requests.map((r) => `${r.kind.replace("_", " ")}: ${r.outcome}`).join(", ") || "—"}</td>
            </tr>);
          })}</tbody>
        </table></div>
        <div className="note"><Link href="/records?type=agreements">All {num(ledger.length)} agreements →</Link></div>
      </Section>
    </>
  );
}
