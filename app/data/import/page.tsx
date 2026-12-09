import Link from "next/link";
import { KINDS } from "@/lib/import/kinds";
import { getBusiness, type SP } from "@/lib/context";
import { Importer } from "./importer";

export default async function ImportPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams; const b = await getBusiness();
  const kinds = KINDS.map((k) => ({ kind: k.kind, label: k.label, description: k.description, fields: k.fields.map((f) => ({ key: f.key, label: f.label, required: f.required, help: f.help, type: f.type })) }));
  return (
    <>
      <div className="page-head"><div><h1>Import a CSV</h1><div className="muted small">Into: <b>{b.isDemo ? "DEMO" : "LIVE"} · {b.name}</b>. Choose the export, map columns, preview, then import.</div></div><Link href="/data" className="small">← Data</Link></div>
      {b.isDemo && <div className="callout">You are in the DEMO data set. Switch to LIVE (top right) before importing real exports.</div>}
      <Importer kinds={kinds} initial={typeof sp.kind === "string" ? sp.kind : undefined} />
    </>
  );
}
