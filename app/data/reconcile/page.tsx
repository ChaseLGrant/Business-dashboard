import Link from "next/link";
import { Suspense } from "react";
import { pageContext, type SP } from "@/lib/context";
import { reconcileCash, reconcileOther } from "@/lib/reconcile";
import { FilterBar } from "../../client";
import { Section } from "../../ui";
import { usd, num } from "@/lib/format";
import { FileRecon } from "./file-recon";

export default async function Reconcile({ searchParams }: { searchParams: Promise<SP> }) {
  const { ds, f } = await pageContext(searchParams);
  const c = reconcileCash(ds, f.range); const o = reconcileOther(ds, f.range);
  return (
    <>
      <div className="page-head"><div><h1>Reconciliation</h1><div className="muted small">{f.range.label} ({f.range.start} → {f.range.end}, America/Los_Angeles)</div></div><Link href="/data" className="small">← Data</Link></div>
      <Suspense><FilterBar show={["range"]} /></Suspense>
      <Section title="Cash: source rows → dashboard net cash" note="Every step from stored Stripe/offline rows to the headline number. Unexplained should be $0.">
        <div className="tablewrap"><table><thead><tr><th>Step</th><th className="num">Amount</th><th className="num">Rows</th><th>Note</th></tr></thead>
          <tbody>{c.lines.map((l) => <tr key={l.label}><td>{l.href ? <Link href={l.href}>{l.label}</Link> : l.label}</td><td className="num">{l.cents != null ? usd(l.cents, { precise: true }) : ""}</td><td className="num">{l.count ?? ""}</td><td className="small muted">{l.note}</td></tr>)}
            <tr><td><b>Unexplained difference</b></td><td className={`num ${c.unexplainedCents ? "bad" : "good"}`}>{usd(c.unexplainedCents, { precise: true })}</td><td></td><td className="small muted">Gross cash minus the sum of the steps above</td></tr>
          </tbody></table></div>
        <p className="small">Counted payments not matched to any customer: <Link href="/records?type=payments&filter=unmatched">{c.unmatched.length} ({usd(c.unmatchedCents)})</Link> — still in total cash, shown as Unknown in attribution.</p>
      </Section>
      <Section title="Spend, appointments, leads">
        <div className="grid three">
          <div className="card"><div className="label">Ad spend</div><div className="value">{usd(o.spendCents)}</div><div className="small muted">{num(o.adDays)} ad-day rows (one row per ad per day; re-imports update in place)</div></div>
          <div className="card"><div className="label">Appointments</div><div className="value">{o.appointments.counted}</div><div className="small muted">counted of {o.appointments.total} rows · {o.appointments.rescheduled} replaced by reschedule · {o.appointments.canceled} canceled · {o.appointments.unknownOutcome} unknown outcome · {o.appointments.unmatched} unmatched</div></div>
          <div className="card"><div className="label">Leads</div><div className="value">{o.leads.total}</div><div className="small muted">{o.leads.unmatched} without an account · {o.leads.bySource.map(([k, v]) => `${k}: ${v}`).join(" · ")}</div></div>
        </div>
      </Section>
      <Section title="Compare an original source export" note="Upload the original export for this date range. The dashboard lists rows missing here, rows stored but absent from the file, and changed amounts, and explains each.">
        <FileRecon start={f.range.start} end={f.range.end} />
      </Section>
    </>
  );
}
