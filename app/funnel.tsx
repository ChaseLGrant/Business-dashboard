import Link from "next/link";
import type { FunnelRow } from "@/lib/metrics/funnel";
import { RateCell } from "./ui";

export function Funnel({ rows, offer, basis }: { rows: FunnelRow[]; offer: string; basis: string }) {
  const max = Math.max(1, ...rows.map((r) => r.reached));
  return (
    <div className="card">
      <div className="funnel-row small muted" style={{ fontWeight: 600 }}>
        <div>Stage</div><div className="bar" style={{ background: "transparent" }} /><div className="num">Reached</div><div className="num">From prev.</div><div className="num hide-sm">Median days</div>
      </div>
      {rows.map((r) => (
        <div className="funnel-row" key={r.code}>
          <div>
            <Link href={`/records?type=deals&offer=${offer}&stage=${r.code}`}>{r.name}</Link>
            <div className="small faint">{r.currentlyAt} open here{r.stalled.length ? <> · <Link href={`/records?type=deals&offer=${offer}&stage=${r.code}&filter=stalled`} className="warn">{r.stalled.length} stalled</Link></> : null}</div>
          </div>
          <div className="bar"><div style={{ width: `${(r.reached / max) * 100}%` }} /></div>
          <div className="num">{r.reached}</div>
          <div className="num">{r.convFromPrev ? <RateCell num={r.convFromPrev.num} den={r.convFromPrev.den} basis={basis} source="pipeline stage events + observed facts" /> : "—"}</div>
          <div className="num hide-sm">{r.medianDaysFromPrev == null ? "—" : r.medianDaysFromPrev.toFixed(1)}</div>
        </div>
      ))}
      <div className="note" style={{ marginTop: 6 }}>{basis === "cohort" ? "Cohort: deals that entered the first stage in this period, followed to the furthest stage reached so far. Leads that skipped a stage count as having passed it." : "Activity: deals that reached each stage during this period (stage-to-stage rates are only shown in the cohort view, because these are different groups of people)."}</div>
    </div>
  );
}
