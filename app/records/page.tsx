import Link from "next/link";
import { Suspense } from "react";
import { pageContext, type SP } from "@/lib/context";
import { FilterBar } from "../client";
import { recordTable } from "@/lib/records";
import { usd } from "@/lib/format";

export default async function Records({ searchParams }: { searchParams: Promise<SP> }) {
  const { ds, f, sp } = await pageContext(searchParams);
  const type = (sp.type as string) ?? "payments";
  const t = recordTable(ds, f, type, (sp.filter as string) ?? null, (sp.stage as string) ?? null);
  const limit = 500;
  return (
    <>
      <div className="page-head"><div><h1>{t.title}</h1><div className="muted small">{t.rows.length} records · {t.basis}{t.totalCents != null ? ` · total ${usd(t.totalCents, { precise: true })}` : ""}</div></div></div>
      <Suspense><FilterBar show={["range", "offer", "channel", "plan", "model"]} /></Suspense>
      <div className="tablewrap"><table>
        <thead><tr>{t.columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
        <tbody>
          {t.rows.length === 0 && <tr><td colSpan={t.columns.length || 1} className="muted">No records match.</td></tr>}
          {t.rows.slice(0, limit).map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c != null && typeof c === "object" ? <Link prefetch={false} href={c.href}>{c.text}</Link> : c}</td>)}</tr>)}
        </tbody>
      </table></div>
      {t.rows.length > limit && <div className="note">Showing {limit} of {t.rows.length}. Use CSV for all rows.</div>}
    </>
  );
}
