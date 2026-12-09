import Link from "next/link";
import { notFound } from "next/navigation";
import { db, withBusiness } from "@/lib/db";
import { getBusiness, getDataset, getSessionUser } from "@/lib/context";
import { idx, offerCodeOf } from "@/lib/metrics/index-cache";
import { effectiveEvents } from "@/lib/metrics/funnel";
import { touchesByAccount, leadChannel, attribute } from "@/lib/metrics/attribution";
import { installmentStates } from "@/lib/metrics/placement";
import { isCounted } from "@/lib/metrics/money";
import { todayLocal } from "@/lib/time";
import { CHANNEL_LABEL, dateTime, shortDate, usd } from "@/lib/format";
import { Pill, Section } from "../../ui";
import { addStageEvent, recordOutcome, setCommitment, setQualification, addRefundRequest, decideRefundRequest } from "../../actions";

export default async function Deal({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ds = await getDataset();
  const I = idx(ds);
  const d = I.dealById.get(id);
  if (!d) notFound();
  const uid = await getSessionUser(); const biz = await getBusiness();
  const auditRows = await withBusiness(db(), uid, biz.id, (tx) => tx`select table_name, field, old_value, new_value, changed_by, changed_at from audit_log
    where row_id in (${d.id}, ${d.leadId ?? d.id}) or row_id in (select id from appointments where deal_id = ${d.id}) or row_id in (select id from agreements where deal_id = ${d.id})
    order by changed_at desc limit 50`);
  const acc = ds.accounts.find((a) => a.id === d.accountId);
  const people = ds.people.filter((p) => p.accountId === d.accountId);
  const lead = d.leadId ? I.leadById.get(d.leadId) : undefined;
  const ev = [...(effectiveEvents(ds).get(d.id)?.values() ?? [])].sort((a, b) => +a.at - +b.at);
  const appts = ds.appointments.filter((a) => a.dealId === d.id).sort((a, b) => +a.scheduledStart - +b.scheduledStart);
  const ag = I.agreementByDeal.get(d.id);
  const insts = ag ? installmentStates(ds, todayLocal()).filter((s) => s.agreement.id === ag.id) : [];
  const pays = ds.payments.filter((p) => p.accountId && p.accountId === d.accountId).sort((a, b) => +a.paidAt - +b.paidAt);
  const touches = d.accountId ? touchesByAccount(ds).get(d.accountId) ?? [] : [];
  const firstPay = pays.find((p) => isCounted(p) && p.offerId === d.offerId);
  const credit = (m: "first_touch" | "last_non_direct" | "self_reported") => firstPay ? CHANNEL_LABEL(attribute(ds, d.accountId, firstPay.paidAt, m, ds.settings.lookbackDays).channelCode, ds.channels) : "—";
  const stages = ds.stages.filter((s) => s.offerId === d.offerId).sort((a, b) => a.ordinal - b.ordinal);
  const ad = lead?.adId ? I.adById.get(lead.adId) : lead?.adNativeId ? I.adByNative.get(lead.adNativeId) : undefined;
  return (
    <>
      <div className="page-head"><div><h1>{acc?.name ?? "Unmatched"} — {offerCodeOf(ds, d.offerId) === "placement" ? "All-In Placement" : "Insider Plus"}</h1>
        <div className="muted small">Deal {d.externalRef} · {d.status} · stage {d.stageCode} · owner {d.owner ?? "—"} · next: {d.nextAction ?? "—"} {d.nextActionDue ? `(due ${d.nextActionDue})` : ""}</div></div>
        <Link href="/pipeline" className="small">← Pipeline</Link></div>
      <div className="grid three">
        <div className="card"><h3>Family & relationships</h3>
          {people.map((p) => <div key={p.id}>{p.fullName ?? "—"} <Pill>{p.role}</Pill></div>)}
          {!people.length && <div className="muted small">No people recorded.</div>}
          <div className="small faint" style={{ marginTop: 6 }}>Account ref {acc?.externalRef} ({acc?.kind}). Contact details are stored privately for matching only.</div>
        </div>
        <div className="card"><h3>Lead</h3>
          {lead ? <div className="small">
            <div>Source system: <b>{lead.sourceSystem}</b> · created {dateTime(lead.createdAt)}</div>
            <div>Channel: {CHANNEL_LABEL(leadChannel(ds, lead), ds.channels)} · lifecycle temperature: {lead.lifecycleTemperature}</div>
            <div className="mono">native lead {lead.nativeLeadId}{lead.formId ? ` · form ${lead.formId}` : ""}{lead.adNativeId ? ` · ad ${lead.adNativeId}` : ""}{lead.campaignNativeId ? ` · campaign ${lead.campaignNativeId}` : ""}</div>
            {ad && <div>Ad: {ad.name} (hook: {ad.hook ?? "—"})</div>}
            <div>UTM: {[lead.firstUtmSource, lead.firstUtmMedium, lead.firstUtmCampaign, lead.firstUtmContent].filter(Boolean).join(" / ") || "—"}</div>
            <div>How did you hear: {lead.selfReportedSource ?? "—"}</div>
            <form action={setQualification} className="split" style={{ marginTop: 6 }}><input type="hidden" name="lead_id" value={lead.id} />
              <select name="qualification" defaultValue={lead.qualification}><option value="qualified">Qualified</option><option value="disqualified">Disqualified</option><option value="unknown">Unknown</option></select>
              <button className="small">Save</button></form>
          </div> : <div className="muted small">No lead record (direct purchase).</div>}
        </div>
        <div className="card"><h3>Credit for first payment</h3>
          <div className="small">First touch: <b>{credit("first_touch")}</b><br />Last non-direct ({ds.settings.lookbackDays}d): <b>{credit("last_non_direct")}</b><br />Self-reported: <b>{credit("self_reported")}</b></div>
          <div className="small faint">One model is used in totals at a time.</div>
        </div>
      </div>

      <div className="grid two section">
        <div><h3>Stage history</h3>
          <div className="tablewrap"><table><thead><tr><th>Stage</th><th>When</th><th>Source</th><th>By</th></tr></thead>
            <tbody>{ev.map((e) => <tr key={e.stageCode}><td>{stages.find((s) => s.code === e.stageCode)?.name ?? e.stageCode}</td><td>{dateTime(e.at)}</td><td className="small">{e.source}</td><td className="small">{e.changedBy ?? "—"}</td></tr>)}</tbody></table></div>
          <form action={addStageEvent} className="split" style={{ marginTop: 6 }}><input type="hidden" name="deal_id" value={d.id} />
            <select name="stage">{stages.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}</select><input type="datetime-local" name="at" /><button className="small">Record stage</button></form>
        </div>
        <div><h3>Known touchpoints</h3>
          <div className="tablewrap"><table><thead><tr><th>When</th><th>Channel</th><th>Kind</th><th>Link</th></tr></thead>
            <tbody>{touches.length === 0 && <tr><td colSpan={4} className="muted">None observed.</td></tr>}
              {touches.map((t) => <tr key={t.id}><td>{dateTime(t.at)}</td><td>{CHANNEL_LABEL(t.channelCode, ds.channels)}</td><td className="small">{t.kind}</td><td className="mono">{t.linkCode ?? ""}</td></tr>)}</tbody></table></div>
        </div>
      </div>

      <Section title="Calls">
        <div className="tablewrap"><table><thead><tr><th>Scheduled</th><th>Status</th><th>Outcome</th><th>Recorded by</th><th></th></tr></thead>
          <tbody>{appts.length === 0 && <tr><td colSpan={5} className="muted">No bookings.</td></tr>}
            {appts.map((a) => <tr key={a.id}><td>{dateTime(a.scheduledStart)}<div className="small faint mono">{a.nativeId}</div></td><td>{a.status}{a.rescheduledToNativeId ? " → replaced" : ""}</td>
              <td>{a.outcome === "unknown" ? <Pill kind="warn">unknown</Pill> : a.outcome}{a.qualified != null && ` · ${a.qualified ? "qualified" : "not qualified"}`}</td><td className="small">{a.outcomeRecordedBy ?? "—"} {a.outcomeRecordedAt ? dateTime(a.outcomeRecordedAt) : ""}</td>
              <td>{a.status === "scheduled" && <form action={recordOutcome} className="split"><input type="hidden" name="appointment_id" value={a.id} />
                <select name="outcome" defaultValue={a.outcome}><option value="attended">Attended</option><option value="no_show">No-show</option><option value="unknown">Unknown</option></select>
                <select name="qualified" defaultValue={a.qualified == null ? "" : a.qualified ? "yes" : "no"}><option value="">Qualified?</option><option value="yes">Yes</option><option value="no">No</option></select><button className="small">Save</button></form>}</td></tr>)}</tbody></table></div>
      </Section>

      {ag && <Section title="Agreement" note={`Signed ${shortDate(ag.signedAt)} for ${usd(ag.totalCents)}. ${ag.termsNote ?? ""}`}>
        <div className="tablewrap"><table><thead><tr><th>#</th><th>Trigger</th><th className="num">Amount</th><th>Status</th><th>Due on</th><th className="num">Paid</th></tr></thead>
          <tbody>{insts.map((s) => <tr key={s.inst.id}><td>{s.inst.seq}</td><td>{s.inst.trigger.replace("_", " ")}</td><td className="num">{usd(s.inst.amountCents)}</td><td><Pill kind={s.status === "paid" ? "good" : s.status === "due" ? "warn" : undefined}>{s.status}</Pill></td><td>{s.dueOn ?? "—"}</td><td className="num">{usd(s.paidCents)}</td></tr>)}</tbody></table></div>
        <form action={setCommitment} className="split" style={{ marginTop: 6 }}><input type="hidden" name="agreement_id" value={ag.id} />
          <label className="small muted">Commitment date <input type="date" name="commitment_at" defaultValue={ag.commitmentAt?.toISOString().slice(0, 10) ?? ""} /></label>
          <label className="small muted">Placement completed <input type="date" name="placement_completed_at" defaultValue={ag.placementCompletedAt?.toISOString().slice(0, 10) ?? ""} /></label><button className="small">Save</button></form>
        <h3 style={{ marginTop: 12 }}>Refund requests</h3>
        {ds.refundRequests.filter((r) => r.agreementId === ag.id).map((r) => <form key={r.id} action={decideRefundRequest} className="split small"><input type="hidden" name="request_id" value={r.id} />
          {r.kind.replace("_", " ")} requested {shortDate(r.requestedAt)} for {usd(r.amountRequestedCents)} —
          <select name="outcome" defaultValue={r.outcome}>{["pending", "approved", "partially_approved", "denied", "withdrawn"].map((o) => <option key={o}>{o}</option>)}</select>
          <button className="small">Save</button>{r.decidedBy && <span className="faint">decided by {r.decidedBy}</span>}{r.refundId ? <Pill kind="info">refund processed</Pill> : <span className="faint">cash unchanged until a refund is processed</span>}</form>)}
        <form action={addRefundRequest} className="split small" style={{ marginTop: 6 }}><input type="hidden" name="agreement_id" value={ag.id} />
          <select name="kind"><option value="roster_spot">Roster-spot</option><option value="qualifying_injury">Qualifying injury</option><option value="other">Other</option></select>
          <input type="number" name="amount" placeholder="Amount $" style={{ width: 100 }} /><input type="text" name="note" placeholder="Note" /><button className="small ghost">Log request</button></form>
      </Section>}

      <Section title="Payments (this family, all offers)">
        <div className="tablewrap"><table><thead><tr><th>Paid</th><th>Offer</th><th>Kind</th><th>Source</th><th className="num">Amount</th><th>Status</th></tr></thead>
          <tbody>{pays.length === 0 && <tr><td colSpan={6} className="muted">No payments.</td></tr>}
            {pays.map((p) => <tr key={p.id}><td>{dateTime(p.paidAt)}</td><td>{offerCodeOf(ds, p.offerId)}</td><td>{p.kind}</td><td className="small">{p.source} <span className="mono">{p.nativeId}</span></td><td className="num">{usd(p.amountCents)}</td>
              <td>{p.supersededByPaymentId ? <Pill>superseded by Stripe</Pill> : p.status}{ds.refunds.filter((r) => r.paymentId === p.id).map((r) => <div key={r.id} className="small bad">refund {usd(r.amountCents)} {shortDate(r.processedAt)}</div>)}</td></tr>)}</tbody></table></div>
      </Section>

      <Section title="Change history">
        <div className="tablewrap"><table><thead><tr><th>When</th><th>Who</th><th>Field</th><th>From</th><th>To</th></tr></thead>
          <tbody>{auditRows.length === 0 && <tr><td colSpan={5} className="muted">No manual changes yet.</td></tr>}
            {auditRows.map((r, i) => <tr key={i}><td>{dateTime(r.changedAt as Date)}</td><td>{r.changedBy as string}</td><td>{r.tableName as string}.{r.field as string}</td><td className="small">{(r.oldValue as string) ?? "—"}</td><td className="small">{(r.newValue as string) ?? "—"}</td></tr>)}</tbody></table></div>
      </Section>
    </>
  );
}
