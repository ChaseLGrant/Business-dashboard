"use client";
import { useState, useTransition } from "react";
import { previewAction, commitAction } from "../import-actions";

interface Field { key: string; label: string; required?: boolean; help?: string; type: string }
interface Kind { kind: string; label: string; description: string; fields: Field[] }

export function Importer({ kinds, initial }: { kinds: Kind[]; initial?: string }) {
  const [kind, setKind] = useState(initial ?? kinds[0].kind);
  const [text, setText] = useState(""); const [fileName, setFileName] = useState("pasted.csv");
  const [pv, setPv] = useState<any>(null); const [mapping, setMapping] = useState<Record<string, string | null>>({});
  const [result, setResult] = useState<any>(null); const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const k = kinds.find((x) => x.kind === kind)!;
  const doPreview = (m?: Record<string, string | null>) => start(async () => {
    setErr(null); setResult(null);
    try { const p = await previewAction(kind, text, m); setPv(p); setMapping(p.mapping); } catch (e) { setErr(String(e)); }
  });
  const commit = () => start(async () => {
    try { setResult(await commitAction(kind, text, mapping, fileName)); } catch (e) { setErr(String(e)); }
  });
  return (
    <div className="grid" style={{ gap: 12 }}>
      <div className="card">
        <div className="form-grid">
          <label>Source export<select value={kind} onChange={(e) => { setKind(e.target.value); setPv(null); setResult(null); }}>{kinds.map((x) => <option key={x.kind} value={x.kind}>{x.label}</option>)}</select></label>
          <label>CSV file<input type="file" accept=".csv,text/csv" onChange={async (e) => { const f = e.target.files?.[0]; if (f) { setFileName(f.name); setText(await f.text()); setPv(null); } }} /></label>
          <div><a className="btn ghost small" href={`/api/templates/${kind}`}>Download template</a></div>
        </div>
        <p className="small muted">{k.description}</p>
        <textarea placeholder="…or paste CSV here" value={text} onChange={(e) => { setText(e.target.value); setPv(null); }} />
        <div className="split" style={{ marginTop: 8 }}><button disabled={!text || pending} onClick={() => doPreview()}>{pending ? "Working…" : "Preview"}</button></div>
        {err && <div className="callout bad">{err}</div>}
      </div>
      {pv && (
        <div className="card">
          <h2>Column mapping</h2>
          <p className="small muted">{pv.total} rows. Columns were matched automatically; change any that are wrong. Fields marked * are required.</p>
          <div className="form-grid">
            {k.fields.map((f) => (
              <label key={f.key} title={f.help}>{f.label}{f.required ? " *" : ""}
                <select value={mapping[f.key] ?? ""} onChange={(e) => { const m = { ...mapping, [f.key]: e.target.value || null }; setMapping(m); doPreview(m); }}>
                  <option value="">— not in file —</option>{pv.headers.map((h: string) => <option key={h} value={h}>{h}</option>)}
                </select></label>
            ))}
          </div>
          {pv.missingRequired.length > 0 && <div className="callout bad">Required columns not mapped: {pv.missingRequired.join(", ")}</div>}
          <h3 style={{ marginTop: 12 }}>Preview (first rows, as they will be stored)</h3>
          <div className="tablewrap" style={{ maxHeight: 320 }}><table>
            <thead><tr><th>Row</th>{k.fields.filter((f) => mapping[f.key]).map((f) => <th key={f.key}>{f.label}</th>)}<th>Errors</th></tr></thead>
            <tbody>{pv.sample.map((r: any) => <tr key={r.row}><td>{r.row}</td>{k.fields.filter((f) => mapping[f.key]).map((f) => <td key={f.key} className="small">{r.values[f.key] == null ? "" : String(r.values[f.key])}</td>)}<td className="small bad">{r.errors.join("; ")}</td></tr>)}</tbody>
          </table></div>
          {pv.errorCount > 0 && <div className="callout">{pv.errorCount} rows have errors and will be skipped: {pv.errorRows.slice(0, 5).map((r: any) => `row ${r.row}: ${r.errors.join("; ")}`).join(" · ")}</div>}
          <div className="split" style={{ marginTop: 8 }}>
            <button disabled={pending || pv.missingRequired.length > 0} onClick={commit}>Import {pv.total - pv.errorCount} rows</button>
            <span className="small muted">Safe to repeat: rows are matched on their native IDs, so re-importing updates instead of duplicating.</span>
          </div>
        </div>
      )}
      {result && (
        <div className={`callout ${result.status === "failed" ? "bad" : "info"}`}>
          Import {result.status}: {result.inserted} new, {result.updated} updated, {result.unchanged} unchanged, {result.errors.length} errors.
          {result.duplicateFileOf && " This exact file was imported before — nothing was double counted."}
          {result.errors.length > 0 && <ul>{result.errors.slice(0, 10).map((e: any) => <li key={e.row}>Row {e.row}: {e.message}</li>)}</ul>}
        </div>
      )}
    </div>
  );
}
