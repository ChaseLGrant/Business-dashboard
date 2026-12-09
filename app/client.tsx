"use client";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState, useTransition } from "react";

const LINKS: (string | [string, string])[] = [
  ["/", "Overview"], ["/placement", "All-In Placement"], ["/plus", "Insider Plus"], "|",
  ["/acquisition", "Acquisition"], ["/meta", "Meta & creative"], ["/pipeline", "Pipeline"], ["/money", "Money & retention"], ["/decisions", "Decisions"], "|",
  ["/data", "Data"], ["/links", "Links"], ["/settings", "Settings"],
];

export function Nav() {
  const path = usePathname();
  const sp = useSearchParams();
  // carry date/model filters between views
  const keep = new URLSearchParams();
  for (const k of ["range", "from", "to", "model", "lookback"]) { const v = sp.get(k); if (v) keep.set(k, v); }
  const q = keep.toString() ? `?${keep}` : "";
  return (
    <nav className="nav">
      {LINKS.map((l, i) => l === "|" ? <span key={i} className="sep" /> : (
        <Link key={l[0]} prefetch={false} href={l[0] + q} className={(l[0] === "/" ? path === "/" : path.startsWith(l[0])) ? "on" : ""}>{l[1]}</Link>
      ))}
    </nav>
  );
}

export interface FilterOpt { key: string; label: string; options: [string, string][] }

export function FilterBar({ show, extra, basisDefault = "activity" }: { show: string[]; extra?: FilterOpt[]; basisDefault?: string }) {
  const router = useRouter(); const path = usePathname(); const sp = useSearchParams();
  const [pending, start] = useTransition();
  const [range, setRange] = useState(sp.get("range") ?? "mtd");
  const set = (k: string, v: string) => {
    const q = new URLSearchParams(sp.toString());
    if (v) q.set(k, v); else q.delete(k);
    if (k === "range" && v !== "custom") { q.delete("from"); q.delete("to"); }
    start(() => router.push(`${path}?${q}`));
  };
  const sel = (k: string, label: string, opts: [string, string][], def = "") => (
    <label key={k}>{label}
      <select value={sp.get(k) ?? def} onChange={(e) => { if (k === "range") setRange(e.target.value); set(k, e.target.value); }}>
        {opts.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
      </select>
    </label>
  );
  const exportHref = `/api/export?view=${encodeURIComponent(path)}&${sp.toString()}`;
  return (
    <div className="filters" aria-busy={pending}>
      {show.includes("range") && sel("range", "Dates", [["today", "Today"], ["yesterday", "Yesterday"], ["last7", "Last 7 days"], ["last30", "Last 30 days"], ["mtd", "Month to date"],
        ["last_month", "Last month"], ["qtd", "Quarter to date"], ["ytd", "Year to date"], ["last90", "Last 90 days"], ["all", "All time"], ["custom", "Custom…"]], "mtd")}
      {show.includes("range") && range === "custom" && (
        <>
          <label>From<input type="date" defaultValue={sp.get("from") ?? ""} onChange={(e) => set("from", e.target.value)} /></label>
          <label>To<input type="date" defaultValue={sp.get("to") ?? ""} onChange={(e) => set("to", e.target.value)} /></label>
        </>
      )}
      {show.includes("offer") && sel("offer", "Offer", [["", "Both offers"], ["placement", "All-In Placement"], ["plus", "Insider Plus"]])}
      {show.includes("plan") && sel("plan", "Billing plan", [["", "All plans"], ["plus_monthly", "Monthly $20"], ["plus_six_month", "Six-month $79"], ["placement_standard", "Placement"]])}
      {show.includes("channel") && sel("channel", "Channel", [["", "All channels"], ["meta_prospecting", "Meta prospecting"], ["meta_retargeting", "Meta retargeting"], ["meta_other", "Meta other"],
        ["organic_search", "Organic search"], ["organic_instagram", "Instagram"], ["organic_tiktok", "TikTok"], ["organic_x", "X"], ["organic_youtube", "YouTube"], ["organic_facebook", "Facebook"],
        ["telegram", "Telegram"], ["email", "Email"], ["sms", "SMS"], ["coach_referral", "Coach referral"], ["team_referral", "Team referral"], ["word_of_mouth", "Word of mouth"],
        ["outbound", "Outbound"], ["direct", "Direct"], ["unknown", "Unknown"]])}
      {show.includes("audience") && sel("audience", "Audience", [["", "All temperatures"], ["cold", "Cold"], ["warm", "Warm"], ["hot", "Hot"], ["mixed", "Mixed"], ["unknown", "Unknown"]])}
      {show.includes("model") && sel("model", "Attribution", [["", "Saved default"], ["first_touch", "First touch"], ["last_non_direct", "Last non-direct"], ["self_reported", "Self-reported"]])}
      {show.includes("model") && <label>Lookback (days)<input type="number" min={1} max={365} style={{ width: 80 }} defaultValue={sp.get("lookback") ?? ""} placeholder="saved" onBlur={(e) => set("lookback", e.target.value)} /></label>}
      {show.includes("basis") && sel("basis", "Date basis", [["activity", "Activity in period"], ["cohort", "Outcomes of leads acquired in period"]], basisDefault)}
      {extra?.map((x) => sel(x.key, x.label, x.options))}
      <span style={{ flex: 1 }} />
      <SaveView path={path} query={sp.toString()} />
      <a className="btn ghost small" href={exportHref}>CSV</a>
    </div>
  );
}

function SaveView({ path, query }: { path: string; query: string }) {
  const [open, setOpen] = useState(false);
  if (!open) return <button className="ghost small" onClick={() => setOpen(true)}>Save view</button>;
  return (
    <form action="/api/views" method="post" className="split">
      <input type="hidden" name="path" value={path} /><input type="hidden" name="query" value={query} />
      <input type="text" name="name" placeholder="View name" required style={{ width: 140 }} />
      <button className="small">Save</button>
    </form>
  );
}

export function SubmitOnChange({ children }: { children: React.ReactNode }) {
  return <div onChange={(e) => (e.target as HTMLElement).closest("form")?.requestSubmit()}>{children}</div>;
}
