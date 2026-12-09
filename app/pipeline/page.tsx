import Link from "next/link";
import { Suspense } from "react";
import { pageContext, type SP } from "@/lib/context";
import { FilterBar } from "../client";
import { Section, Pill, qs } from "../ui";
import { updateDeal, recordOutcome } from "../actions";
import { effectiveEvents } from "@/lib/metrics/funnel";
import { idx, offerCodeOf } from "@/lib/metrics/index-cache";
import { leadChannel } from "@/lib/metrics/attribution";
import { CHANNEL_LABEL, dateTime, shortDate } from "@/lib/format";

export default async function Pipeline({ searchParams }: { searchParams: Promise<SP> }) {
  const { ds, f, sp } = await pageContext(searchParams);
  const I = idx(ds);
  const ev = effectiveEvents(ds);
  const view = (sp.view as string) ?? "open";
  const stageF = sp.stage as string | undefined;
  let deals = ds.deals.filter((d) => (view === "all" ? true : view === "lost" ? d.status === "lost" : view === "won" ? d.status === "won" : d.status === "open"));
  if (f.offer) deals = deals.filter((d) => offerCodeOf(ds, d.offerId) === f.offer);
  if (stageF) deals = deals.filter((d) => d.stageCode === stageF);
  if (view === "overdue") deals = ds.deals.filter((d) => d.status === "open" && d.nextActionDue && d.nextActionDue < f.today);
  deals.sort((a, b) => (a.nextActionDue ?? "9999").localeCompare(b.nextActionDue ?? "9999") || +b.updatedAt - +a.updatedAt);
  const needOutcome = ds.appointments.filter((a) => a.status === "scheduled" && a.scheduledStart <= f.now && a.outcome === "unknown").sort((a, b) => +b.scheduledStart - +a.scheduledStart);
  const upcoming = ds.appointments.filter((a) => a.status === "scheduled" && a.scheduledStart > f.now).sort((a, b) => +a.scheduledStart - +b.scheduledStart);
  const stages = (oid: string) => ds.stages.filter((s) => s.offerId === oid).sort((a, b) => a.ordinal - b.ordinal);
  const name = (accId: string | null) => ds.accounts.find((a) => a.id === accId)?.name ?? "Unmatched";
  const rq = f.query;
  const shown = deals.slice(0, 150);
  return (
    <>
      <div className="page-head"><div><h1>Pipeline</h1><div className="muted small">Edit owner, next action, due date, last contact, status and loss reason. Every change is recorded with who and when. Nothing here sends outreach.</div></div></div>
      <Suspense><FilterBar show={["offer"]} extra={[{ key: "view", label: "Show", options: [["open", "Open"], ["overdue", "Overdue follow-ups"], ["won", "Won"], ["lost", "Lost"], ["all", "All"]] }]} /></Suspense>

      <Section title={`Calls needing an outcome (${needOutcome.length})`} note="Attendance is never assumed. Unknown stays unknown until you record it.">
        <div className="tablewrap"><table>
          <thead><tr><th>When</th><th>Family</th><th>Outcome</th></tr></thead>
          <tbody>{needOutcome.length === 0 && <tr><td colSpan={3} className="muted">All past calls have an outcome.</td></tr>}
            {needOutcome.slice(0, 25).map((a) => { const d = a.dealId ? I.dealById.get(a.dealId) : undefined; return (
              <tr key={a.id}><td>{dateTime(a.scheduledStart)}</td><td>{d ? <Link prefetch={false} href={`/deal/${d.id}`}>{name(d.accountId)}</Link> : <Link href="/data/review">Unmatched booking</Link>}</td>
                <td><form action={recordOutcome} className="split"><input type="hidden" name="appointment_id" value={a.id} />
                  <select name="outcome" defaultValue="attended"><option value="attended">Attended</option><option value="no_show">No-show</option><option value="unknown">Unknown</option></select>
                  <select name="qualified" defaultValue=""><option value="">Qualified?</option><option value="yes">Qualified</option><option value="no">Not qualified</option></select>
                  <button className="small">Save</button></form></td></tr>); })}</tbody>
        </table></div>
        {upcoming.length > 0 && <div className="note">Upcoming: {upcoming.slice(0, 5).map((a) => `${dateTime(a.scheduledStart)} (${name(a.dealId ? I.dealById.get(a.dealId)?.accountId ?? null : null)})`).join(" · ")}</div>}
      </Section>

      <Section title={`Deals (${deals.length}${deals.length > shown.length ? `, showing ${shown.length}` : ""})`} actions={<a className="btn ghost small" href={`/api/export?view=/pipeline&${rq}`}>CSV</a>}>
        <div className="tablewrap"><table>
          <thead><tr><th>Family / offer</th><th>Stage</th><th>Source</th><th>Owner</th><th>Next action</th><th>Due</th><th>Last contact</th><th>Status / loss reason</th><th></th></tr></thead>
          <tbody>{shown.map((d) => {
            const lead = d.leadId ? I.leadById.get(d.leadId) : undefined;
            const last = [...(ev.get(d.id)?.values() ?? [])].sort((a, b) => +b.at - +a.at)[0];
            const overdue = d.nextActionDue && d.nextActionDue < f.today;
            const formId = `f-${d.id}`;
            return (
              <tr key={d.id}>
                <td><Link prefetch={false} href={`/deal/${d.id}`}>{name(d.accountId)}</Link><div className="small faint">{offerCodeOf(ds, d.offerId)} · {d.externalRef}</div></td>
                <td><select name="stage_code" form={formId} defaultValue={d.stageCode}>{stages(d.offerId).map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}</select>
                  <div className="small faint">{last ? `since ${shortDate(last.at)}` : ""}</div></td>
                <td className="small">{lead ? CHANNEL_LABEL(leadChannel(ds, lead), ds.channels) : "—"}{lead?.selfReportedSource && <div className="faint">“{lead.selfReportedSource}”</div>}</td>
                <td><input type="text" name="owner" form={formId} defaultValue={d.owner ?? ""} style={{ width: 80 }} /></td>
                <td><input type="text" name="next_action" form={formId} defaultValue={d.nextAction ?? ""} style={{ width: 170 }} /></td>
                <td><input type="date" name="next_action_due" form={formId} defaultValue={d.nextActionDue ?? ""} />{overdue && <div><Pill kind="bad">overdue</Pill></div>}</td>
                <td><input type="date" name="last_contact_at" form={formId} defaultValue={d.lastContactAt ? d.lastContactAt.toISOString().slice(0, 10) : ""} /></td>
                <td><select name="status" form={formId} defaultValue={d.status}><option value="open">Open</option><option value="won">Won</option><option value="lost">Lost</option></select>
                  <input type="text" name="loss_reason" form={formId} placeholder="Loss reason" defaultValue={d.lossReason ?? ""} style={{ width: 120, marginTop: 4 }} /></td>
                <td><form id={formId} action={updateDeal}><input type="hidden" name="deal_id" value={d.id} /><button className="small">Save</button></form>{d.updatedBy && <div className="small faint">by {d.updatedBy}</div>}</td>
              </tr>);
          })}</tbody>
        </table></div>
        {deals.length > shown.length && <div className="note">Narrow with filters to see more, or <Link href={`/records${qs(rq, { type: "deals" })}`}>open the full list</Link>.</div>}
      </Section>
    </>
  );
}
