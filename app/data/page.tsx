import Link from "next/link";
import { db, withBusiness } from "@/lib/db";
import { getBusiness, getDataset, getSessionUser } from "@/lib/context";
import { CONNECTORS, connectorConfigured } from "@/lib/connectors";
import { KINDS } from "@/lib/import/kinds";
import { SOURCES } from "@/lib/business";
import { runSync } from "../actions";
import { Pill, Section } from "../ui";
import { ago, dateTime } from "@/lib/format";

export default async function DataPage() {
  const uid = await getSessionUser(); const b = await getBusiness(); const ds = await getDataset();
  const imports = await withBusiness(db(), uid, b.id, (tx) => tx`select id, source, kind, method, file_name, status, range_start, range_end, rows_total, rows_inserted, rows_updated,
    rows_unchanged, rows_error, triggered_by, started_at from imports order by started_at desc limit 40`);
  const conn = new Map(ds.sourceConnections.map((c) => [c.source, c]));
  const openReviews = ds.matchReviews.filter((r) => r.status === "open").length;
  const csvTested = new Set(["meta_ads", "meta_leads", "typeform", "crm", "calendly", "stripe", "offline", "ga4", "search_console", "telegram", "signups", "touchpoints", "costs", "social", "mailerlite", "sms"]);
  return (
    <>
      <div className="page-head"><div><h1>Data sources</h1><div className="muted small">{b.isDemo ? "DEMO data set — synthetic, labeled, isolated from live." : "LIVE data set — only imported or synced records, never invented numbers."}</div></div>
        <div className="split"><Link className="btn small" href="/data/import">Import CSV</Link><Link className="btn ghost small" href="/data/reconcile">Reconcile</Link>
          <Link className="btn ghost small" href="/data/review">Match review ({openReviews})</Link><Link className="btn ghost small" href="/data/dictionary">Data dictionary</Link></div></div>

      <Section title="Sources, in setup order" note="Status comes from the last real import or sync. 'Not connected' means no data has arrived from that source in this data set.">
        <div className="tablewrap"><table>
          <thead><tr><th>#</th><th>Source</th><th>Status</th><th>Last successful refresh</th><th>API connector</th><th>Fallback</th><th></th></tr></thead>
          <tbody>{SOURCES.map((s) => {
            const c = conn.get(s.key); const def = CONNECTORS.find((x) => x.source === s.key);
            const configured = def ? connectorConfigured(def) : false;
            const st = c?.status ?? "not_connected";
            return (
              <tr key={s.key}>
                <td>{s.priority}</td><td>{s.label}</td>
                <td>{st === "live" ? <Pill kind="good">Live</Pill> : st === "csv" ? <Pill kind="info">CSV</Pill> : st === "error" ? <Pill kind="bad" title={c?.lastError ?? ""}>Error</Pill> : <Pill>Not connected</Pill>}
                  {c?.lastError && st === "error" && <div className="small bad">{c.lastError}</div>}</td>
                <td className="small">{c?.lastSuccessAt ? <span title={dateTime(c.lastSuccessAt)}>{ago(c.lastSuccessAt)}</span> : "never"}</td>
                <td className="small">{!def?.run ? "CSV only" : configured ? (def.testedLive ? "Credentials set · live-tested" : "Credentials set · not yet live-tested") : `Awaiting setup: ${def.env.join(", ")}`}
                  {def && <div className="muted">{def.refresh}</div>}</td>
                <td className="small">{def?.fallback ?? "CSV template"}{csvTested.has(s.key) && <div className="muted">CSV path import-tested</div>}</td>
                <td>{def?.run && configured && !b.isDemo && <form action={runSync}><input type="hidden" name="source" value={def.source} /><button className="small">Sync now</button></form>}</td>
              </tr>
            );
          })}</tbody>
        </table></div>
      </Section>

      <Section title="CSV templates" note="Each template lists the exact columns; the importer auto-maps common export headers (Ads Manager, Stripe, Calendly) and lets you fix the rest.">
        <div className="grid two">{KINDS.map((k) => (
          <div key={k.kind} className="card small"><b>{k.label}</b><div className="muted">{k.description}</div>
            <div className="split" style={{ marginTop: 6 }}><a href={`/api/templates/${k.kind}`}>Template</a><Link href={`/data/import?kind=${k.kind}`}>Import</Link></div></div>
        ))}</div>
      </Section>

      <Section title="Import history" note="Every import is stamped with source, date range, import ID and who ran it. Re-importing the same rows updates them; identical files are detected.">
        <div className="tablewrap"><table>
          <thead><tr><th>When</th><th>Kind</th><th>Method</th><th>File</th><th>Range</th><th>Status</th><th className="num">Rows</th><th className="num">New</th><th className="num">Updated</th><th className="num">Same</th><th className="num">Errors</th><th>By</th><th>Import ID</th></tr></thead>
          <tbody>{imports.map((i) => (
            <tr key={i.id as string}><td className="small">{dateTime(i.startedAt as Date)}</td><td>{i.kind as string}</td><td>{i.method as string}</td><td className="small">{(i.fileName as string) ?? ""}</td>
              <td className="small">{(i.rangeStart as string) ?? ""}{i.rangeEnd ? ` → ${i.rangeEnd}` : ""}</td>
              <td><Pill kind={i.status === "succeeded" ? "good" : i.status === "partial" ? "warn" : i.status === "failed" ? "bad" : undefined}>{i.status as string}</Pill></td>
              <td className="num">{i.rowsTotal as number}</td><td className="num">{i.rowsInserted as number}</td><td className="num">{i.rowsUpdated as number}</td><td className="num">{i.rowsUnchanged as number}</td><td className="num">{i.rowsError as number}</td>
              <td className="small">{(i.triggeredBy as string) ?? ""}</td><td className="small mono">{(i.id as string).slice(0, 8)}</td></tr>
          ))}{!imports.length && <tr><td colSpan={13} className="muted">No imports yet.</td></tr>}</tbody>
        </table></div>
      </Section>
    </>
  );
}
