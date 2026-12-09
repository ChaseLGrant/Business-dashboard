import Link from "next/link";
import { METRICS, TABLES } from "@/lib/dictionary";
import { Section } from "../../ui";

export default function Dictionary() {
  return (
    <>
      <div className="page-head"><div><h1>Data dictionary</h1><div className="muted small">Every metric with its formula, date basis, unit and source. All times America/Los_Angeles; all money USD.</div></div><Link href="/data" className="small">← Data</Link></div>
      <Section title="Metrics"><div className="tablewrap"><table>
        <thead><tr><th>Metric</th><th>Formula</th><th>Date basis</th><th>Unit</th><th>Sources</th><th>Notes</th></tr></thead>
        <tbody>{METRICS.map((m) => <tr key={m.name}><td><b>{m.name}</b></td><td className="small">{m.formula}</td><td className="small">{m.dateBasis}</td><td className="small">{m.unit}</td><td className="small">{m.sources}</td><td className="small muted">{m.notes}</td></tr>)}</tbody>
      </table></div></Section>
      <Section title="Fact tables" note="Every table carries business_id, offer (where relevant), source, native ID, import_id and timestamps."><div className="tablewrap"><table>
        <thead><tr><th>Table</th><th>Grain</th><th>Unique key</th><th>Sources</th><th>Notes</th></tr></thead>
        <tbody>{TABLES.map((t) => <tr key={t.table}><td className="mono small">{t.table}</td><td className="small">{t.grain}</td><td className="small mono">{t.key}</td><td className="small">{t.sources}</td><td className="small muted">{t.notes}</td></tr>)}</tbody>
      </table></div></Section>
    </>
  );
}
