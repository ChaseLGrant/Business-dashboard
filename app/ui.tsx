// Shared presentational components (server components).
import Link from "next/link";
import type { ReactNode } from "react";
import { delta, num, usd } from "@/lib/format";

export function Kpi(p: {
  label: string; value: string; href?: string; cur?: number; prev?: number; prevLabel?: string; goal?: number | null; goalText?: string; sub?: ReactNode; invert?: boolean; title?: string;
}) {
  const d = p.cur != null && p.prev != null ? delta(p.cur, p.prev) : null;
  const dirClass = d ? (p.invert ? (d.dir === "up" ? "down" : d.dir === "down" ? "up" : d.dir) : d.dir) : "";
  const body = (
    <>
      <div className="label">{p.label}</div>
      <div className="value">{p.value}</div>
      <div className="sub">
        {d && <span className={`delta ${dirClass}`} title={p.prevLabel}>{d.text} vs prior</span>}
        {p.goal != null && p.goal > 0 && p.cur != null && <span>{Math.round((p.cur / p.goal) * 100)}% of goal {p.goalText}</span>}
        {p.sub}
      </div>
      {p.goal != null && p.goal > 0 && p.cur != null && <div className="goalbar"><div style={{ width: `${Math.min(100, (p.cur / p.goal) * 100)}%` }} /></div>}
    </>
  );
  return p.href ? <Link href={p.href} className="card kpi" title={p.title}>{body}</Link> : <div className="card kpi" title={p.title}>{body}</div>;
}

export function Section(p: { title: string; note?: ReactNode; actions?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <section className="section" id={p.id}>
      <div className="section-head">
        <div><h2>{p.title}</h2>{p.note && <div className="note">{p.note}</div>}</div>
        {p.actions && <div className="split">{p.actions}</div>}
      </div>
      {p.children}
    </section>
  );
}

/** A rate that always shows what it is made of. Zero denominator → N/A. */
export function RateCell(p: { num: number; den: number; unit?: "%" | "$"; basis?: string; source?: string; digits?: number; href?: string }) {
  const unit = p.unit ?? "%";
  const v = p.den === 0 ? "N/A" : unit === "%" ? `${((p.num / p.den) * 100).toFixed(p.digits ?? 0)}%` : usd(p.num / p.den, { precise: true });
  const title = `${unit === "%" ? "Numerator" : "Cost"}: ${unit === "$" ? usd(p.num, { precise: true }) : num(p.num)} · ${unit === "%" ? "Denominator" : "Outcomes"}: ${num(p.den)}${p.basis ? " · Basis: " + p.basis : ""}${p.source ? " · Source: " + p.source : ""}`;
  const inner = <span className="rate" title={title}>{v}<small>{unit === "$" ? `${usd(p.num)}/${num(p.den)}` : `${num(p.num)}/${num(p.den)}`}</small></span>;
  return p.href ? <Link href={p.href}>{inner}</Link> : inner;
}

export function Pill({ kind, children, title }: { kind?: "good" | "bad" | "warn" | "info" | "demo"; children: ReactNode; title?: string }) {
  return <span className={`pill ${kind ?? ""}`} title={title}>{children}</span>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="card muted small">{children}</div>;
}

export function Coverage({ label, n, d }: { label: string; n: number; d: number }) {
  const v = d === 0 ? null : n / d;
  return <Pill kind={v == null ? undefined : v >= 0.9 ? "good" : v >= 0.6 ? "warn" : "bad"} title={`${n} of ${d}`}>{label}: {v == null ? "N/A" : `${Math.round(v * 100)}%`} ({n}/{d})</Pill>;
}

export const qs = (base: string, add: Record<string, string | null | undefined>) => {
  const q = new URLSearchParams(base);
  for (const [k, v] of Object.entries(add)) if (v == null || v === "") q.delete(k); else q.set(k, v);
  const s = q.toString();
  return s ? `?${s}` : "";
};
