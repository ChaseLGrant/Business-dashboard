import Link from "next/link";
import { Suspense } from "react";
import { pageContext, type SP } from "@/lib/context";
import { FilterBar } from "../client";
import { Coverage, Section, qs } from "../ui";
import { channelTable, leadsInRange } from "@/lib/metrics/acquisition";
import { creditedAcquisitions, creditedCash, leadChannel } from "@/lib/metrics/attribution";
import { acquisitions } from "@/lib/metrics/customers";
import { cashLedger } from "@/lib/metrics/money";
import { channelFromUtm } from "@/lib/channels";
import { dateInRange, inRange } from "@/lib/time";
import { CHANNEL_LABEL, num, usd } from "@/lib/format";
import type { AttributionModel } from "@/lib/types";

export default async function Acquisition({ searchParams }: { searchParams: Promise<SP> }) {
  const { ds, f } = await pageContext(searchParams);
  const offer = f.offer;
  let rows = channelTable(ds, f.range, f.model, f.lookback, offer);
  if (f.channel) rows = rows.filter((r) => r.channel === f.channel);
  const models: AttributionModel[] = ["first_touch", "last_non_direct", "self_reported"];
  const byModel = models.map((m) => ({ m, acq: creditedAcquisitions(ds, f.range, offer, m, f.lookback), cash: creditedCash(ds, f.range, offer, m, f.lookback) }));
  const allCh = [...new Set(byModel.flatMap((x) => x.acq.map((a) => a.credit.channelCode)))];
  const cur = byModel.find((x) => x.m === f.model)!;
  const matchedCash = cur.cash.filter((c) => c.credit.matched).reduce((a, c) => a + c.entry.amountCents, 0);
  const totalCash = cur.cash.reduce((a, c) => a + c.entry.amountCents, 0);
  let leads = leadsInRange(ds, f.range, offer);
  if (f.audience) leads = leads.filter((l) => l.lifecycleTemperature === f.audience);
  // tracking links / content → downstream results
  const acqAll = acquisitions(ds).byOffer;
  const ledger = cashLedger(ds);
  const linkCodes = new Set<string>([...ds.trackingLinks.map((l) => l.linkCode), ...ds.contentItems.map((c) => c.linkCode).filter(Boolean) as string[],
    ...leads.map((l) => l.firstLinkCode).filter(Boolean) as string[]]);
  const linkRows = [...linkCodes].map((code) => {
    const link = ds.trackingLinks.find((l) => l.linkCode === code);
    const content = ds.contentItems.filter((c) => c.linkCode === code);
    const cd = ds.contentDaily.filter((d) => content.some((c) => c.id === d.contentId) && dateInRange(d.date, f.range));
    const sessions = ds.webDaily.filter((w) => w.content === code && dateInRange(w.date, f.range)).reduce((a, w) => a + w.sessions, 0);
    const ls = ds.leads.filter((l) => (l.firstLinkCode === code || l.firstUtmContent === code) && inRange(l.createdAt, f.range, ds.timezone));
    const touchAcc = new Set(ds.touchpoints.filter((t) => t.linkCode === code).map((t) => t.accountId));
    const accs = new Set([...ls.map((l) => l.accountId), ...ds.freeSignups.filter((s) => s.linkCode === code).map((s) => s.accountId), ...touchAcc].filter(Boolean) as string[]);
    const payers = new Set(acqAll.filter((a) => a.accountId && accs.has(a.accountId)).map((a) => a.accountId));
    const net = ledger.filter((e) => e.accountId && payers.has(e.accountId)).reduce((a, e) => a + e.amountCents, 0);
    return { code, label: link?.label ?? content[0]?.title ?? code, channel: link?.channelCode ?? content[0]?.channelCode ?? channelFromUtm(ls[0]?.firstUtmSource, ls[0]?.firstUtmMedium),
      impressions: cd.reduce((a, d) => a + (d.impressions ?? 0), 0), clicks: cd.reduce((a, d) => a + (d.clicks ?? 0), 0), sessions, leads: ls.length,
      qualified: ls.filter((l) => l.qualification === "qualified").length, payers: payers.size, net };
  }).filter((r) => r.impressions || r.sessions || r.leads || r.payers).sort((a, b) => b.net - a.net || b.leads - a.leads);
  // GA4 aggregate traffic
  const web = new Map<string, { sessions: number; engaged: number; key: number }>();
  for (const w of ds.webDaily) {
    if (!dateInRange(w.date, f.range)) continue;
    const k = `${w.source} / ${w.medium}`;
    const x = web.get(k) ?? { sessions: 0, engaged: 0, key: 0 };
    x.sessions += w.sessions; x.engaged += w.engagedSessions ?? 0; x.key += w.keyEvents ?? 0; web.set(k, x);
  }
  const partners = new Map<string, { leads: number; qualified: number; payers: Set<string> }>();
  for (const l of ds.leads) {
    const ch = leadChannel(ds, l);
    if (!["coach_referral", "team_referral"].includes(ch) || !inRange(l.createdAt, f.range, ds.timezone)) continue;
    const k = l.firstUtmSource ?? ch; const x = partners.get(k) ?? { leads: 0, qualified: 0, payers: new Set() };
    x.leads++; if (l.qualification === "qualified") x.qualified++;
    if (l.accountId && acqAll.some((a) => a.accountId === l.accountId)) x.payers.add(l.accountId);
    partners.set(k, x);
  }
  const tempCounts = ["cold", "warm", "hot", "mixed", "unknown"].map((t) => [t, leads.filter((l) => l.lifecycleTemperature === t).length] as const);
  const rq = f.query;
  return (
    <>
      <div className="page-head"><div><h1>Acquisition & organic content</h1><div className="muted small">{f.range.label} · channel and audience temperature are separate fields · credit is attributed, not incremental (claiming lift needs an experiment)</div></div><Link href="/links" className="small">Build a tracking link →</Link></div>
      <Suspense><FilterBar show={["range", "offer", "channel", "audience", "model"]} /></Suspense>
      <div className="split small" style={{ marginBottom: 8 }}>
        <Coverage label="New customers matched to a source" n={cur.acq.filter((a) => a.credit.matched).length} d={cur.acq.length} />
        <Coverage label="Net cash matched to a source" n={Math.max(0, matchedCash)} d={Math.max(0, totalCash)} />
        <span className="faint">Remainder sits in Unknown. Model in totals: {f.model.replace(/_/g, " ")}{f.model === "last_non_direct" ? ` (${f.lookback}-day lookback)` : ""}.</span>
      </div>
      <div className="tablewrap"><table>
        <thead><tr><th>Channel</th><th className="num">Spend</th><th className="num">Qualified leads</th><th className="num">Attended calls</th><th className="num">New customers</th><th className="num">Refunds</th><th className="num">Net cash</th><th className="num">Net cash ROAS</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.channel}>
          <td><Link href={`/records${qs(rq, { type: "customers", channel: r.channel })}`}>{CHANNEL_LABEL(r.channel, ds.channels)}</Link></td><td className="num">{r.spendCents ? usd(r.spendCents) : "—"}</td>
          <td className="num"><Link href={`/records${qs(rq, { type: "leads", channel: r.channel, filter: "qualified" })}`}>{r.qualifiedLeads}</Link></td><td className="num">{r.attendedCalls}</td><td className="num">{r.newCustomers}</td>
          <td className="num">{r.refundsCents ? usd(r.refundsCents) : "—"}</td><td className="num">{usd(r.netCashCents)}</td><td className="num">{r.spendCents ? (r.netCashCents / r.spendCents).toFixed(2) + "×" : "—"}</td></tr>)}</tbody>
      </table></div>

      <Section title="Same customers, three models" note="Each column credits every new customer exactly once. Only the selected model feeds totals elsewhere.">
        <div className="tablewrap"><table>
          <thead><tr><th>Channel</th>{models.map((m) => <th key={m} className="num">{m.replace(/_/g, " ")}{m === f.model ? " ✓" : ""}</th>)}</tr></thead>
          <tbody>{allCh.map((c) => <tr key={c}><td>{CHANNEL_LABEL(c, ds.channels)}</td>{byModel.map((x) => <td key={x.m} className="num">{x.acq.filter((a) => a.credit.channelCode === c).length}</td>)}</tr>)}
            <tr className="total"><td>Total new customers</td>{byModel.map((x) => <td key={x.m} className="num">{x.acq.length}</td>)}</tr></tbody>
        </table></div>
      </Section>

      <Section title="Lifecycle temperature of leads (observed prior interactions only)" note="Separate from the declared targeting temperature of the ad set that delivered them.">
        <div className="split">{tempCounts.map(([t, n]) => <span key={t} className="pill">{t}: {n}</span>)}</div>
      </Section>

      <Section title="Tracking links & content → results" note="Traffic and engagement show even when no purchase can be attributed. Payers/net cash: all-time cash from families whose application, signup or known touch carried this link.">
        <div className="tablewrap"><table>
          <thead><tr><th>Link / content ID</th><th>Channel</th><th className="num">Impressions</th><th className="num">Clicks</th><th className="num">Sessions (GA4)</th><th className="num">Leads</th><th className="num">Qualified</th><th className="num">Payers</th><th className="num">Net cash</th></tr></thead>
          <tbody>{linkRows.length === 0 && <tr><td colSpan={9} className="muted">No tagged links yet — create them in Links and include the link code in utm_content.</td></tr>}
            {linkRows.slice(0, 40).map((r) => <tr key={r.code}><td><span className="mono">{r.code}</span><div className="small muted">{r.label}</div></td><td>{CHANNEL_LABEL(r.channel, ds.channels)}</td>
              <td className="num">{r.impressions ? num(r.impressions) : "—"}</td><td className="num">{r.clicks ? num(r.clicks) : "—"}</td><td className="num">{r.sessions || "—"}</td><td className="num">{r.leads}</td><td className="num">{r.qualified}</td><td className="num">{r.payers}</td><td className="num">{usd(r.net)}</td></tr>)}</tbody>
        </table></div>
      </Section>

      <div className="grid two section">
        <div>
          <h3>Website traffic (GA4 aggregate — cannot identify a family)</h3>
          <div className="tablewrap"><table>
            <thead><tr><th>Source / medium</th><th>Channel</th><th className="num">Sessions</th><th className="num">Engaged</th><th className="num">Key events</th></tr></thead>
            <tbody>{web.size === 0 && <tr><td colSpan={5} className="muted">GA4: not connected</td></tr>}
              {[...web.entries()].sort((a, b) => b[1].sessions - a[1].sessions).slice(0, 20).map(([k, v]) => { const [s, m] = k.split(" / "); return <tr key={k}><td>{k}</td><td className="small">{CHANNEL_LABEL(channelFromUtm(s, m), ds.channels)}</td><td className="num">{num(v.sessions)}</td><td className="num">{num(v.engaged)}</td><td className="num">{num(v.key)}</td></tr>; })}</tbody>
          </table></div>
        </div>
        <div>
          <h3>Coach & team referral partners</h3>
          <div className="tablewrap"><table>
            <thead><tr><th>Partner</th><th className="num">Leads</th><th className="num">Qualified</th><th className="num">Paying families</th></tr></thead>
            <tbody>{partners.size === 0 && <tr><td colSpan={4} className="muted">No referral-tagged applications in this period.</td></tr>}
              {[...partners.entries()].map(([k, v]) => <tr key={k}><td>{k}</td><td className="num">{v.leads}</td><td className="num">{v.qualified}</td><td className="num">{v.payers.size}</td></tr>)}</tbody>
          </table></div>
          <h3 style={{ marginTop: 14 }} id="telegram">Telegram & organic search</h3>
          <div className="card small">
            {ds.telegramDaily.length ? <>Recruiting Insider members (latest): <b>{num([...ds.telegramDaily].sort((a, b) => a.date.localeCompare(b.date)).pop()!.memberCount)}</b> — aggregate count, kept separate from identifiable signups.</> : "Telegram: not connected."}
            <br />Search Console: {ds.sourceConnections.find((s) => s.source === "search_console")?.status === "not_connected" ? "not connected" : <Link href="/records?type=search">open query report</Link>}
          </div>
        </div>
      </div>
    </>
  );
}
