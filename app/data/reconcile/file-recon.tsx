"use client";
import { useState, useTransition } from "react";
import { reconcileAction } from "../import-actions";

const money = (c: number) => (c / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });

export function FileRecon({ start, end }: { start: string; end: string }) {
  const [kind, setKind] = useState("stripe_payments"); const [text, setText] = useState("");
  const [r, setR] = useState<any>(null); const [err, setErr] = useState<string | null>(null); const [pending, go] = useTransition();
  return (
    <div className="card">
      <div className="form-grid">
        <label>Export<select value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="stripe_payments">Stripe payments</option><option value="meta_ads_daily">Meta Ads daily</option><option value="meta_leads">Meta Instant Form leads</option><option value="calendly">Calendly events</option></select></label>
        <label>File<input type="file" accept=".csv" onChange={async (e) => { const f = e.target.files?.[0]; if (f) setText(await f.text()); }} /></label>
        <div><button disabled={!text || pending} onClick={() => go(async () => { setErr(null); try { setR(await reconcileAction(kind, text, start, end)); } catch (e) { setErr(String(e)); } })}>Compare {start} → {end}</button></div>
      </div>
      {err && <div className="callout bad">{err}</div>}
      {r && (
        <div style={{ marginTop: 10 }}>
          <p>File: <b>{r.fileRows}</b> rows{r.fileCents ? ` · ${money(r.fileCents)}` : ""} · Stored: <b>{r.storedRows}</b> rows{r.storedCents ? ` · ${money(r.storedCents)}` : ""}</p>
          <ul className="small">{r.explanation.map((x: string) => <li key={x}>{x}</li>)}</ul>
          {[["Missing from dashboard", r.missing], ["Stored but not in file", r.extra]].map(([t, list]: any) => list.length > 0 && (
            <details key={t}><summary>{t} ({list.length})</summary><div className="small mono">{list.slice(0, 100).map((x: any) => `${x.id}${x.cents ? " " + money(x.cents) : ""}`).join(" · ")}</div></details>))}
          {r.changed.length > 0 && <details><summary>Changed amounts ({r.changed.length})</summary><div className="small mono">{r.changed.slice(0, 100).map((x: any) => `${x.id}: file ${money(x.fileCents)} vs stored ${money(x.storedCents)}`).join(" · ")}</div></details>}
        </div>
      )}
    </div>
  );
}
