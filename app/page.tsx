import Link from "next/link";
import { Suspense } from "react";
import { pageContext, type SP } from "@/lib/context";
import { FilterBar } from "./client";
import { Coverage, Kpi, Pill, RateCell, Section, qs } from "./ui";
import { headline, goalFor, offerPanels, distinctCustomers, channelTable } from "@/lib/metrics/overview";
import { needsAttention, plusToPlacement } from "@/lib/metrics/insights";
import { metaTree } from "@/lib/metrics/acquisition";
import { CHANNEL_LABEL, ago, num, usd, shortDate } from "@/lib/format";
import { SOURCES } from "@/lib/business";

export default async function Overview({ searchParams }: { searchParams: Promise<SP> }) {
  const { ds, f, sp } = await pageContext(searchParams);
  const cur = headline(ds, f.range, f);
  const prev = headline(ds, f.prior, f);
  const panels = offerPanels(ds, f.range, f);
  const dc = distinctCustomers(ds, f.range);
  const rows = channelTable(ds, f.range, f.model, f.lookback);
  const attention = needsAttention(ds, f.now);
  const sort = (sp.sort as string) ?? "severity";
  attention.sort((a, b) => sort === "cents" ? (b.cents ?? -1) - (a.cents ?? -1) : sort === "count" ? b.count - a.count : b.severity - a.severity || (b.cents ?? 0) - (a.cents ?? 0));
  const p2p = plusToPlacement(ds);
  const g = (m: string) => goalFor(ds, m, f.range);
  const rq = f.query;
  const cacN = cur.cac.customers.length;
  const unknownCash = rows.find((r) => r.channel === "unknown")?.netCashCents ?? 0;
  const matchedCust = cur.cac.matched; const allCust = cur.cac.allCustomers.length;
  const camp = metaTree(ds, f.range, f.now).filter((n) => n.level === "campaign" && n.delivery.spendCents > 0);
  const live = ds.sourceConnections;
  const stale = SOURCES.slice(0, 6).map((s) => ({ s, c: live.find((x) => x.source === s.key) }));
  return (
    <>
      <div className="page-head">
        <div>
          <h1>The Athlete Market — Overview</h1>
          <div className="muted small">{f.range.label}: {shortDate(f.range.start)} – {shortDate(f.range.end)} · compared with {f.prior.label.toLowerCase()} ({shortDate(f.prior.start)} – {shortDate(f.prior.end)}) · America/Los_Angeles · attribution: {f.model.replace(/_/g, " ")}{f.model === "last_non_direct" ? `, ${f.lookback}-day lookback` : ""}</div>
        </div>
        <div className="split small">
          {stale.map(({ s, c }) => <span key={s.key} title={c?.lastError ?? ""}><span className={`status-dot ${c?.status ?? ""}`} />{s.label.split(" ")[0]} {c?.status === "not_connected" || !c ? <span className="faint">not connected</span> : <span className="faint">{ago(c.lastSuccessAt)}</span>}</span>)}
          <Link href="/data">Data status →</Link>
        </div>
      </div>
      <Suspense><FilterBar show={["range", "model"]} /></Suspense>

      <div className="grid kpis">
        <Kpi label="Net cash collected" value={usd(cur.cash.netCents)} cur={cur.cash.netCents} prev={prev.cash.netCents} prevLabel={f.prior.label}
          goal={g("net_cash")?.prorated} goalText={g("net_cash")?.label} href={`/money${qs(rq, {})}`}
          sub={<span>Placement {usd(panels.placement.cash.netCents)} · Plus {usd(panels.plus.cash.netCents)}</span>} />
        <Kpi label="Ad spend" value={usd(cur.spend)} cur={cur.spend} prev={prev.spend} invert goal={g("ad_spend")?.prorated} goalText={g("ad_spend")?.label} href={`/meta${qs(rq, {})}`} />
        <Kpi label="Qualified leads" value={num(cur.qualifiedLeads.length)} cur={cur.qualifiedLeads.length} prev={prev.qualifiedLeads.length}
          goal={g("qualified_leads")?.prorated} goalText={g("qualified_leads")?.label} href={`/records${qs(rq, { type: "leads", filter: "qualified" })}`} />
        <Kpi label="Attended sales calls" value={num(cur.attended.length)} cur={cur.attended.length} prev={prev.attended.length}
          goal={g("attended_calls")?.prorated} goalText={g("attended_calls")?.label} href={`/records${qs(rq, { type: "appointments", filter: "attended" })}`} />
        <Kpi label="New paying customers" value={num(cur.newCustomers.length)} cur={cur.newCustomers.length} prev={prev.newCustomers.length}
          goal={g("new_customers")?.prorated} goalText={g("new_customers")?.label} href={`/records${qs(rq, { type: "customers" })}`}
          sub={<span title="Distinct paying accounts in period (company-wide counts a family once)">{dc.distinct} paying · {dc.both} bought both</span>} />
        <Kpi label="Paid-media CAC" value={cacN ? usd(cur.cac.spendCents / cacN) : "N/A"} cur={cacN ? cur.cac.spendCents / cacN : undefined} prev={prev.cac.customers.length ? prev.cac.spendCents / prev.cac.customers.length : undefined} invert
          href={`/acquisition${qs(rq, {})}`} title="Allocated Meta spend ÷ distinct first-time paying customers credited to Meta under the selected model"
          sub={<span>{usd(cur.cac.spendCents)} / {cacN} paid-credited customers</span>} />
      </div>
      <div className="split small" style={{ marginTop: 8 }}>
        <Coverage label="New customers matched to a source" n={matchedCust} d={allCust} />
        <Pill kind={unknownCash ? "warn" : "good"}>Unknown-source net cash {usd(unknownCash)}</Pill>
        <span className="faint">Marketing credit is attributed, not incremental. Reach shown only at Meta-reported grain.</span>
      </div>

      <div className="grid two section">
        <div className="card">
          <div className="section-head"><h2><Link href={`/placement${qs(rq, {})}`}>All-In Placement</Link></h2><span className="small muted">{panels.placement.newCustomers.length} new customers</span></div>
          <table><tbody>
            <tr><td>Signed agreement value</td><td className="num"><Link href={`/records${qs(rq, { type: "agreements" })}`}>{usd(panels.placement.ag.signedValueCents)}</Link></td><td className="small muted">{panels.placement.ag.signed.length} signed</td></tr>
            <tr><td>Deposits received</td><td className="num"><Link href={`/records${qs(rq, { type: "payments", filter: "placement_deposit" })}`}>{usd(panels.placement.ag.depositsCents)}</Link></td><td className="small muted">{panels.placement.ag.deposits.length} deposits</td></tr>
            <tr><td>Commitments</td><td className="num"><Link href={`/records${qs(rq, { type: "agreements", filter: "committed" })}`}>{panels.placement.ag.commitments.length}</Link></td><td className="small muted">{panels.placement.ag.awaitingCommitment.length} deposit families awaiting commitment</td></tr>
            <tr><td>Final payments due now</td><td className="num"><Link href="/records?type=installments&filter=due">{usd(panels.placement.ag.dueCents)}</Link></td><td className="small muted">{panels.placement.ag.overdue.length} overdue · {usd(panels.placement.ag.conditionalCents)} conditional (not yet due)</td></tr>
            <tr className="total"><td>Net cash</td><td className="num"><Link href={`/records${qs(rq, { type: "cash", offer: "placement" })}`}>{usd(panels.placement.cash.netCents)}</Link></td><td className="small muted">refunds {usd(panels.placement.cash.refundsCents)}</td></tr>
          </tbody></table>
        </div>
        <div className="card">
          <div className="section-head"><h2><Link href={`/plus${qs(rq, {})}`}>Recruiting Insider Plus</Link></h2><span className="small muted">at end of period</span></div>
          <table><tbody>
            <tr><td>Active paid members</td><td className="num"><Link href="/records?type=subscriptions&filter=active">{panels.plus.mrr.members}</Link></td>
              <td className="small muted">{[...panels.plus.mrr.byPlan.entries()].map(([k, v]) => `${k.replace("plus_", "")}: ${v.members}`).join(" · ") || "—"}{panels.plus.mrr.seats > panels.plus.mrr.members ? ` · ${panels.plus.mrr.seats} seats` : ""}</td></tr>
            <tr><td>Net new paying members</td><td className="num">{panels.plus.netNew >= 0 ? "+" : ""}{panels.plus.netNew}</td><td className="small muted">{panels.plus.act.firstPayments.length} first payments ({panels.plus.act.reactivated.length} reactivated) − {panels.plus.churn.lost.length} churned − {panels.plus.act.expirations.length} expired</td></tr>
            <tr><td>MRR (confirmed)</td><td className="num"><Link href="/records?type=subscriptions&filter=active">{usd(panels.plus.mrr.mrrCents, { precise: true })}</Link></td>
              <td className="small muted">{panels.plus.mrr.unverified.length ? <Pill kind="warn">{panels.plus.mrr.unverified.length} unverified terms excluded</Pill> : "auto-renewing terms only"}</td></tr>
            <tr><td>Recurring churn</td><td className="num"><RateCell num={panels.plus.churn.lost.length} den={panels.plus.churn.base.length} basis="effective losses / opening auto-renewing paying accounts" digits={1} /></td><td className="small muted">pass expirations shown separately: {panels.plus.act.expirations.length}</td></tr>
            <tr className="total"><td>Net cash</td><td className="num"><Link href={`/records${qs(rq, { type: "cash", offer: "plus" })}`}>{usd(panels.plus.cash.netCents)}</Link></td><td className="small muted">{panels.plus.act.renewals.length} renewals · {panels.plus.act.failedPayments} failed payments</td></tr>
          </tbody></table>
        </div>
      </div>

      <Section title="Needs attention" note="Sorted by urgency. Click a row to open the records." actions={<span className="small">Sort: <Link href={qs(rq, { sort: "severity" })}>urgency</Link> · <Link href={qs(rq, { sort: "cents" })}>dollars</Link> · <Link href={qs(rq, { sort: "count" })}>count</Link></span>}>
        <div className="tablewrap"><table>
          <thead><tr><th>Reason</th><th className="num">Count</th><th className="num">At stake</th><th></th></tr></thead>
          <tbody>
            {attention.length === 0 && <tr><td colSpan={4} className="muted">Nothing needs attention right now.</td></tr>}
            {attention.map((a) => <tr key={a.key}><td><Link href={a.href}>{a.reason}</Link></td><td className="num">{a.count}</td><td className="num">{a.cents != null ? usd(a.cents) : "—"}</td><td><Link href={a.href}>Open →</Link></td></tr>)}
          </tbody>
        </table></div>
      </Section>

      <Section title="Channels" note={`Spend, qualified leads and attended calls: activity in period by the lead's source. New customers, refunds and net cash: credited by ${f.model.replace(/_/g, " ")}. Totals reconcile to company cash.`}>
        <div className="tablewrap"><table>
          <thead><tr><th>Channel</th><th className="num">Spend</th><th className="num">Qualified leads</th><th className="num">Attended calls</th><th className="num">New customers</th><th className="num">Refunds</th><th className="num">Net cash</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.channel}>
                <td><Link href={`/acquisition${qs(rq, { channel: r.channel })}`}>{CHANNEL_LABEL(r.channel, ds.channels)}</Link></td>
                <td className="num">{r.spendCents ? usd(r.spendCents) : <span className="faint">—</span>}</td><td className="num">{r.qualifiedLeads}</td><td className="num">{r.attendedCalls}</td>
                <td className="num">{r.newCustomers}</td><td className="num">{r.refundsCents ? usd(r.refundsCents) : "—"}</td><td className="num">{usd(r.netCashCents)}</td>
              </tr>
            ))}
            <tr className="total"><td>Total</td><td className="num">{usd(rows.reduce((a, r) => a + r.spendCents, 0))}</td><td className="num">{rows.reduce((a, r) => a + r.qualifiedLeads, 0)}</td>
              <td className="num">{rows.reduce((a, r) => a + r.attendedCalls, 0)}</td><td className="num">{rows.reduce((a, r) => a + r.newCustomers, 0)}</td>
              <td className="num">{usd(rows.reduce((a, r) => a + r.refundsCents, 0))}</td><td className="num">{usd(rows.reduce((a, r) => a + r.netCashCents, 0))}</td></tr>
          </tbody>
        </table></div>
      </Section>

      {camp.length > 0 && (
        <Section title="Paid campaigns: cheap leads vs. good leads" note="Leads acquired in this period and what they became so far (CRM + payments). Cost per lead alone can mislead — compare cost per qualified attended call and the cash the cohort has generated.">
          <div className="tablewrap"><table>
            <thead><tr><th>Campaign</th><th className="num">Spend</th><th className="num">Leads</th><th className="num">$/lead</th><th className="num">Qualified attended calls</th><th className="num">$/qualified attended call</th><th className="num">Payers</th><th className="num">Net cash to date</th><th className="num">Cash ROAS</th></tr></thead>
            <tbody>{camp.sort((a, b) => b.delivery.spendCents - a.delivery.spendCents).slice(0, 8).map((c) => (
              <tr key={c.id}>
                <td><Link href={`/meta${qs(rq, { campaign: c.id })}`}>{c.name}</Link></td><td className="num">{usd(c.delivery.spendCents)}</td><td className="num">{c.outcomes.leads.length}</td>
                <td className="num"><RateCell unit="$" num={c.delivery.spendCents} den={c.outcomes.leads.length} basis="spend in period / CRM leads created in period" /></td>
                <td className="num">{c.outcomes.qualifiedAttended}</td>
                <td className="num"><RateCell unit="$" num={c.delivery.spendCents} den={c.outcomes.qualifiedAttended} basis="spend / unique opportunities with a qualified attended call (acquisition cohort)" /></td>
                <td className="num">{c.outcomes.newPayers}</td><td className="num">{usd(c.outcomes.netCashCents)}</td>
                <td className="num">{c.delivery.spendCents ? (c.outcomes.netCashCents / c.delivery.spendCents).toFixed(2) + "×" : "N/A"}</td>
              </tr>))}</tbody>
          </table></div>
          <div className="small" style={{ marginTop: 6 }}>
            <Coverage label="Call attendance recorded" n={camp.reduce((a, c) => a + c.outcomes.attendanceCoverage.num, 0)} d={camp.reduce((a, c) => a + c.outcomes.attendanceCoverage.den, 0)} />{" "}
            <Coverage label="Qualification recorded" n={camp.reduce((a, c) => a + c.outcomes.qualificationCoverage.num, 0)} d={camp.reduce((a, c) => a + c.outcomes.qualificationCoverage.den, 0)} />
          </div>
        </Section>
      )}

      <Section title="Plus → Placement" note="Identifiable Plus members (paid, or matched free signups) who later applied, signed and paid a placement deposit. Each deposit is counted once.">
        <div className="grid kpis">
          <Kpi label="Identifiable members" value={num(p2p.members)} href="/records?type=plus_to_placement" />
          <Kpi label="Later applied" value={num(p2p.applied)} sub={<RateCell num={p2p.applied} den={p2p.members} />} href="/records?type=plus_to_placement&filter=applied" />
          <Kpi label="Signed" value={num(p2p.signed)} sub={<RateCell num={p2p.signed} den={p2p.members} />} href="/records?type=plus_to_placement&filter=signed" />
          <Kpi label="Paid deposit" value={num(p2p.deposits)} sub={<span>{usd(p2p.depositCents)} · median {p2p.medianDaysToUpgrade == null ? "N/A" : Math.round(p2p.medianDaysToUpgrade) + " days"} to upgrade</span>} href="/records?type=plus_to_placement&filter=deposit" />
        </div>
      </Section>
    </>
  );
}
