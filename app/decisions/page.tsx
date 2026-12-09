import Link from "next/link";
import { Suspense } from "react";
import { pageContext, type SP } from "@/lib/context";
import { FilterBar } from "../client";
import { Pill, Section, qs } from "../ui";
import { decisions, type Verdict } from "@/lib/metrics/insights";
import { metaTree } from "@/lib/metrics/acquisition";
import { saveDecisionSettings } from "../actions";
import { CHANNEL_LABEL, usd } from "@/lib/format";
import { addDays, diffDays, startOfLocalDay } from "@/lib/time";

const V: Record<Verdict, { label: string; kind?: "good" | "bad" | "warn" | "info" }> = {
  scale: { label: "Scale candidate", kind: "good" }, fix: { label: "Fix", kind: "bad" }, watch: { label: "Watch", kind: "warn" },
  insufficient: { label: "Not enough data", kind: "info" }, no_target: { label: "No target set" }, no_cost: { label: "No cost data" },
};

export default async function Decisions({ searchParams }: { searchParams: Promise<SP> }) {
  const { ds, f } = await pageContext(searchParams);
  const rows = decisions(ds, f.range, f.now, f.model, f.lookback);
  const tree = metaTree(ds, f.range, f.now);
  const rq = f.query;
  return (
    <>
      <div className="page-head"><div><h1>Decisions</h1><div className="muted small">Candidates to scale, fix or watch, from your targets. This page never changes spend or sends outreach.</div></div></div>
      <Suspense><FilterBar show={["range", "model"]} /></Suspense>
      <div className="grid two">
        {ds.offers.map((o) => {
          const s = ds.decisionSettings.find((x) => x.offerId === o.id)!;
          return (
            <form key={o.id} action={saveDecisionSettings} className="card">
              <h2>{o.name}</h2>
              <div className="small muted" style={{ marginBottom: 8 }}>{o.code === "placement" ? "Early: cost per qualified attended call. After the maturity window: cost per acquired customer and net cash." : "Cost per first payer, retention and observed payback."}</div>
              <input type="hidden" name="id" value={s.id} />
              <div className="form-grid">
                <label>Acceptable {o.code === "placement" ? "cost per qualified attended call" : "cost per first payer"} ($)<input type="number" step="0.01" name="acceptable_cost" defaultValue={s.acceptableCostCents != null ? s.acceptableCostCents / 100 : ""} placeholder="not set" /></label>
                <label>Minimum sample (outcomes)<input type="number" name="min_sample" defaultValue={s.minSample} /></label>
                <label>Maturity window (days)<input type="number" name="maturity_days" defaultValue={s.maturityDays} /></label>
                <label>Follow-up target (days)<input type="number" name="follow_up_days" defaultValue={s.followUpDays} /></label>
                <label>Evaluation SLA (days)<input type="number" name="evaluation_sla_days" defaultValue={s.evaluationSlaDays} /></label>
                <label>Renewal warning (days)<input type="number" name="renewal_warning_days" defaultValue={s.renewalWarningDays} /></label>
              </div>
              <div style={{ marginTop: 8 }}><button className="small">Save targets</button></div>
            </form>
          );
        })}
      </div>

      <Section title="Channels" note="Leads acquired in this period and their outcomes to date. Cost appears only for channels with spend. Rankings need a target, enough outcomes and cost data — otherwise the limitation is shown instead.">
        <div className="tablewrap"><table>
          <thead><tr><th>Offer</th><th>Channel</th><th>Flag</th><th>Metric</th><th className="num">Spend</th><th className="num">Outcomes</th><th className="num">Cost per outcome</th><th className="num">Target</th><th className="num">Payers</th><th className="num">Net cash to date</th><th>Why</th></tr></thead>
          <tbody>{rows.sort((a, b) => a.offer.localeCompare(b.offer) || b.spendCents - a.spendCents).map((r) => (
            <tr key={r.offer + r.unit}><td>{r.offer}</td><td><Link href={r.href}>{CHANNEL_LABEL(r.unit, ds.channels)}</Link></td><td><Pill kind={V[r.verdict].kind}>{V[r.verdict].label}</Pill></td>
              <td className="small">{r.metricName}{!r.mature && <div className="faint">cohort younger than maturity window</div>}</td><td className="num">{r.spendCents ? usd(r.spendCents) : "—"}</td><td className="num">{r.outcomes}</td>
              <td className="num">{r.costPer != null ? usd(r.costPer, { precise: true }) : "N/A"}</td><td className="num">{r.targetCents != null ? usd(r.targetCents) : "—"}</td><td className="num">{r.payers}</td><td className="num">{usd(r.netCashCents)}</td><td className="small">{r.why}</td></tr>
          ))}</tbody>
        </table></div>
      </Section>

      <Section title="Campaigns" note="Same rules at campaign level; open a campaign to see ad sets and ads.">
        <div className="tablewrap"><table>
          <thead><tr><th>Campaign</th><th>Flag</th><th className="num">Spend</th><th className="num">Qual. attended calls</th><th className="num">$/qual. attended</th><th className="num">Payers</th><th className="num">$/payer</th><th className="num">Net cash to date</th></tr></thead>
          <tbody>{tree.filter((n) => n.level === "campaign" && n.delivery.spendCents > 0).map((c) => {
            const offer = ds.offers.find((o) => o.code === (c.meta.offer ?? "placement"))!;
            const s = ds.decisionSettings.find((x) => x.offerId === offer.id)!;
            const mature = diffDays(startOfLocalDay(addDays(f.range.end, 1), ds.timezone), f.now) >= s.maturityDays;
            const outcomes = offer.code === "plus" || mature ? c.outcomes.newPayers : c.outcomes.qualifiedAttended;
            const cost = outcomes ? c.delivery.spendCents / outcomes : null;
            const v: Verdict = s.acceptableCostCents == null ? "no_target" : outcomes < s.minSample ? "insufficient" : cost! <= s.acceptableCostCents ? "scale" : cost! > 1.5 * s.acceptableCostCents ? "fix" : "watch";
            return <tr key={c.id}><td><Link href={`/meta${qs(rq, { campaign: c.id })}`}>{c.name}</Link></td><td><Pill kind={V[v].kind}>{V[v].label}</Pill>{v === "insufficient" && <div className="small faint">{outcomes} &lt; {s.minSample}</div>}</td>
              <td className="num">{usd(c.delivery.spendCents)}</td><td className="num">{c.outcomes.qualifiedAttended}</td><td className="num">{c.outcomes.qualifiedAttended ? usd(c.delivery.spendCents / c.outcomes.qualifiedAttended, { precise: true }) : "N/A"}</td>
              <td className="num">{c.outcomes.newPayers}</td><td className="num">{c.outcomes.newPayers ? usd(c.delivery.spendCents / c.outcomes.newPayers, { precise: true }) : "N/A"}</td><td className="num">{usd(c.outcomes.netCashCents)}</td></tr>;
          })}</tbody>
        </table></div>
        <div className="callout info">Flags compare attributed results with your targets. They are prompts to look closer, not proof that spend caused the result — that needs an experiment (for example a holdout or a Meta conversion-lift test).</div>
      </Section>
    </>
  );
}
