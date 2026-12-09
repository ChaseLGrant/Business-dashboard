import Link from "next/link";
import { getDataset } from "@/lib/context";
import { resolveReview } from "../../actions";
import { Pill } from "../../ui";
import { dateTime } from "@/lib/format";

export default async function Review() {
  const ds = await getDataset();
  const open = ds.matchReviews.filter((r) => r.status === "open").sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const acct = new Map(ds.accounts.map((a) => [a.id, a]));
  const people = ds.people;
  const describe = (type: string, id: string) => {
    if (type === "payment") { const p = ds.payments.find((x) => x.id === id); return p ? `Payment ${(p.amountCents / 100).toFixed(2)} USD on ${dateTime(p.paidAt)} (${p.source} ${p.nativeId})` : id; }
    if (type === "free_signup") { const s = ds.freeSignups.find((x) => x.id === id); return s ? `Free signup ${dateTime(s.signedUpAt)}${s.linkCode ? " via " + s.linkCode : ""} (${s.source})` : id; }
    if (type === "appointment") { const a = ds.appointments.find((x) => x.id === id); return a ? `Call ${dateTime(a.scheduledStart)}` : id; }
    if (type === "lead") { const l = ds.leads.find((x) => x.id === id); return l ? `Lead ${l.nativeLeadId} ${dateTime(l.createdAt)}` : id; }
    return `${type} ${id}`;
  };
  return (
    <>
      <div className="page-head"><div><h1>Match review queue</h1><div className="muted small">Ambiguous or unmatched records wait here instead of being guessed. Every decision is logged with who and when.</div></div><Link href="/data" className="small">← Data</Link></div>
      {!open.length && <div className="card muted">Nothing to review.</div>}
      <div className="grid">{open.map((r) => {
        const cands = (Array.isArray(r.candidates) ? r.candidates : []).map(String).filter((id) => acct.has(id));
        return (
          <div className="card" key={r.id}>
            <div className="split"><Pill kind="warn">{r.entityType}</Pill><b>{describe(r.entityType, r.entityId)}</b><span className="muted small">{r.reason} · queued {dateTime(r.createdAt)}</span></div>
            <form action={resolveReview} className="split" style={{ marginTop: 8 }}>
              <input type="hidden" name="review_id" value={r.id} />
              <select name="account_id" defaultValue="">
                <option value="">Choose the right family / organization…</option>
                {cands.map((id) => { const ppl = people.filter((p) => p.accountId === id).map((p) => `${p.role}: ${p.fullName ?? "?"}`).join(", ");
                  return <option key={"c" + id} value={id}>★ Candidate: {acct.get(id)!.name} {ppl && `(${ppl})`}</option>; })}
                {ds.accounts.filter((a) => !cands.includes(a.id)).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 1000).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
              <button name="action" value="assign">Assign</button>
              <button name="action" value="dismiss" className="ghost">Leave unmatched</button>
            </form>
          </div>
        );
      })}</div>
    </>
  );
}
