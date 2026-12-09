import Link from "next/link";
import { Suspense } from "react";
import { pageContext, type SP } from "@/lib/context";
import { FilterBar } from "../client";
import { RateCell, Section, Pill, qs } from "../ui";
import { metaTree, type MetaNode } from "@/lib/metrics/acquisition";
import { num, usd, pct } from "@/lib/format";

function Row({ n, depth, rq, open }: { n: MetaNode; depth: number; rq: string; open: boolean }) {
  const d = n.delivery; const o = n.outcomes;
  const freq = d.reach ? d.impressions / d.reach : null;
  const toggle = n.level === "campaign" ? qs(rq, { campaign: open ? null : n.id, adset: null }) : n.level === "ad_set" ? qs(rq, { adset: open ? null : n.id }) : null;
  return (
    <tr>
      <td className={depth ? `indent${depth}` : ""} style={{ minWidth: 260 }}>
        {toggle != null ? <Link href={toggle}>{open ? "▾" : "▸"} {n.name}</Link> : n.name}
        <div className="small faint mono">{n.level} {n.nativeId}</div>
        {n.level === "ad_set" && <div className="small"><Pill>{n.meta.channel?.replace("meta_", "")}</Pill> <Pill kind="info">targeting: {n.meta.temperature}</Pill> <span className="muted">{n.meta.audience}</span></div>}
        {n.level === "ad" && <div className="small muted">Hook: {n.meta.hook ?? "—"} · Angle: {n.meta.angle ?? "—"} · Creative: {n.meta.creative ?? "—"} ({n.meta.format ?? "?"}) · Offer: {n.meta.offer ?? "—"}</div>}
      </td>
      <td className="num">{usd(d.spendCents)}</td>
      <td className="num" title={d.reachNote}>{d.reach != null ? num(d.reach) : <span className="faint">n/a</span>}</td>
      <td className="num">{num(d.impressions)}</td>
      <td className="num">{freq ? freq.toFixed(2) : <span className="faint">n/a</span>}</td>
      <td className="num">{d.impressions ? pct(d.linkClicks / d.impressions, 2) : "N/A"}</td>
      <td className="num">{d.linkClicks ? usd(d.spendCents / d.linkClicks, { precise: true }) : "N/A"}</td>
      <td className="num" title={`Meta-reported · attribution: ${d.attributionSettings.join(", ") || "not provided"}`}>{d.metaLeads}</td>
      <td className="num">{o.leads.length}</td>
      <td className="num">{o.qualified}</td>
      <td className="num">{o.qualifiedAttended}</td>
      <td className="num">{o.newPayers}</td>
      <td className="num"><RateCell unit="$" num={d.spendCents} den={o.leads.length} basis="spend / CRM leads" /></td>
      <td className="num"><RateCell unit="$" num={d.spendCents} den={o.qualifiedAttended} basis="spend / unique qualified attended calls" /></td>
      <td className="num"><RateCell unit="$" num={d.spendCents} den={o.newPayers} basis="spend / new paying customers from these leads" /></td>
      <td className="num">{usd(o.netCashCents)}</td>
      <td className="num">{d.spendCents ? (o.netCashCents / d.spendCents).toFixed(2) + "×" : "N/A"}</td>
    </tr>
  );
}

export default async function Meta({ searchParams }: { searchParams: Promise<SP> }) {
  const { ds, f, sp } = await pageContext(searchParams);
  const nodes = metaTree(ds, f.range, f.now, f.offer);
  const openC = sp.campaign as string | undefined; const openS = sp.adset as string | undefined;
  const aud = f.audience;
  const visibleSets = (cid: string) => nodes.filter((n) => n.level === "ad_set" && n.parentId === cid && (!aud || n.meta.temperature === aud));
  const camps = nodes.filter((n) => n.level === "campaign" && (!aud || visibleSets(n.id).length)).sort((a, b) => b.delivery.spendCents - a.delivery.spendCents);
  const tot = camps.reduce((a, c) => ({ s: a.s + c.delivery.spendCents, l: a.l + c.outcomes.leads.length, q: a.q + c.outcomes.qualifiedAttended, p: a.p + c.outcomes.newPayers, n: a.n + c.outcomes.netCashCents, m: a.m + c.delivery.metaLeads }), { s: 0, l: 0, q: 0, p: 0, n: 0, m: 0 });
  const rq = f.query;
  return (
    <>
      <div className="page-head"><div><h1>Meta & creative</h1><div className="muted small">{f.range.label} · Campaign → ad set → ad. Left: Meta-reported delivery and results. Right: CRM / payment outcomes of leads acquired in this period (separately labeled).</div></div></div>
      <Suspense><FilterBar show={["range", "offer", "audience"]} /></Suspense>
      <div className="callout info">Reach and frequency appear only where Meta reported reach for exactly this level and date range (import “Meta period reach” or let the API sync it). Daily reach is never summed. “Meta leads” uses Meta's own attribution setting; CRM leads include Instant Form submissions with no website visit.</div>
      <div className="tablewrap"><table>
        <thead>
          <tr><th></th><th colSpan={7} style={{ textAlign: "center" }}>Meta-reported</th><th colSpan={9} style={{ textAlign: "center" }}>CRM & payments (acquisition cohort, outcomes to date)</th></tr>
          <tr><th>Campaign / ad set / ad</th><th className="num">Spend</th><th className="num">Reach</th><th className="num">Impr.</th><th className="num">Freq.</th><th className="num">Link CTR</th><th className="num">Link CPC</th><th className="num">Meta leads</th>
            <th className="num">Leads</th><th className="num">Qualified</th><th className="num">Qual. attended calls</th><th className="num">New payers</th><th className="num">$/lead</th><th className="num">$/qual. attended</th><th className="num">$/payer</th><th className="num">Net cash</th><th className="num">ROAS</th></tr>
        </thead>
        <tbody>
          {camps.length === 0 && <tr><td colSpan={17} className="muted">No Meta data for this range. Import the Meta daily export or connect the API on the Data page.</td></tr>}
          {camps.flatMap((c) => {
            const out = [<Row key={c.id} n={c} depth={0} rq={rq} open={openC === c.id} />];
            if (openC === c.id) for (const s of visibleSets(c.id)) {
              out.push(<Row key={s.id} n={s} depth={1} rq={rq} open={openS === s.id} />);
              if (openS === s.id) for (const a of nodes.filter((n) => n.level === "ad" && n.parentId === s.id)) out.push(<Row key={a.id} n={a} depth={2} rq={rq} open={false} />);
            }
            return out;
          })}
          <tr className="total"><td>Total</td><td className="num">{usd(tot.s)}</td><td className="num faint">n/a</td><td colSpan={4}></td><td className="num">{tot.m}</td><td className="num">{tot.l}</td><td></td><td className="num">{tot.q}</td><td className="num">{tot.p}</td>
            <td className="num"><RateCell unit="$" num={tot.s} den={tot.l} /></td><td className="num"><RateCell unit="$" num={tot.s} den={tot.q} /></td><td className="num"><RateCell unit="$" num={tot.s} den={tot.p} /></td><td className="num">{usd(tot.n)}</td><td className="num">{tot.s ? (tot.n / tot.s).toFixed(2) + "×" : "N/A"}</td></tr>
        </tbody>
      </table></div>
      <Section title="Creative leaderboard (ads)" note="Ranked by cost per qualified attended call; ads below 3 qualified attended calls are marked low sample.">
        <div className="tablewrap"><table>
          <thead><tr><th>Ad</th><th>Hook</th><th>Angle</th><th>Audience</th><th className="num">Spend</th><th className="num">Leads</th><th className="num">$/qual. attended</th><th className="num">Net cash</th></tr></thead>
          <tbody>{nodes.filter((n) => n.level === "ad" && n.delivery.spendCents > 0 && (!aud || n.meta.temperature === aud))
            .sort((a, b) => (a.outcomes.qualifiedAttended ? a.delivery.spendCents / a.outcomes.qualifiedAttended : 1e15) - (b.outcomes.qualifiedAttended ? b.delivery.spendCents / b.outcomes.qualifiedAttended : 1e15))
            .map((a) => <tr key={a.id}><td>{a.name}</td><td>{a.meta.hook ?? "—"}</td><td>{a.meta.angle ?? "—"}</td><td className="small">{a.meta.audience} <Pill>{a.meta.temperature}</Pill></td><td className="num">{usd(a.delivery.spendCents)}</td><td className="num">{a.outcomes.leads.length}</td>
              <td className="num"><RateCell unit="$" num={a.delivery.spendCents} den={a.outcomes.qualifiedAttended} />{a.outcomes.qualifiedAttended < 3 && <> <Pill kind="warn">low sample</Pill></>}</td><td className="num">{usd(a.outcomes.netCashCents)}</td></tr>)}</tbody>
        </table></div>
      </Section>
    </>
  );
}
