import Link from "next/link";
import { getDataset } from "@/lib/context";
import { LINK_CHANNELS, LINK_EXAMPLES, buildLink } from "@/lib/links";
import { createLink } from "../actions";
import { Section } from "../ui";
import { todayLocal } from "@/lib/time";
import { shortDate } from "@/lib/format";

export default async function Links() {
  const ds = await getDataset();
  const today = todayLocal();
  const links = [...ds.trackingLinks].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const leadsFor = (code: string) => ds.leads.filter((l) => l.firstLinkCode === code || l.firstUtmContent === code).length;
  const signupsFor = (code: string) => ds.freeSignups.filter((s) => s.linkCode === code).length;
  return (
    <>
      <div className="page-head"><div><h1>Tracking links</h1><div className="muted small">Consistent UTMs + a stable link ID. No names, emails or phone numbers ever go in a URL.</div></div><Link href="/acquisition" className="small">Content → results report →</Link></div>
      <Section title="Build a link">
        <form action={createLink} className="card form-grid">
          <label>Label<input name="label" placeholder="Dec 9 story — eval CTA" /></label>
          <label>Destination<input name="destination" required defaultValue="https://theathletemarket.com/apply" /></label>
          <label>Where it will be posted<select name="channel">{Object.keys(LINK_CHANNELS).map((k) => <option key={k} value={k}>{k.replace(/_/g, " ")}</option>)}</select></label>
          <label>Campaign<input name="campaign" required placeholder="placement-eval" /></label>
          <label>Offer<select name="offer"><option value="placement">All-In Placement</option><option value="plus">Insider Plus</option></select></label>
          <label>Date<input type="date" name="date" defaultValue={today} /></label>
          <label>Number that day<input type="number" name="seq" min={1} defaultValue={1} /></label>
          <label>Referral partner (coach/team)<input name="partner" placeholder="Coach Ramirez" /></label>
          <label>Meta ad ID (optional)<input name="ad_id" placeholder="leave blank to use {{ad.id}}" /></label>
          <div><button>Create link</button></div>
        </form>
        <p className="small muted">For booking and checkout, append the opaque <span className="mono">lead_ref</span> (e.g. <span className="mono">?lead_ref=L7Q2…</span>) — Calendly passes it as <span className="mono">utm_content</span>/tracking and Stripe Checkout as <span className="mono">client_reference_id</span>. Self-reported “How did you hear about us?” is stored separately.</p>
      </Section>
      <Section title="Working examples">
        <div className="grid two">{LINK_EXAMPLES.map((e) => { const l = buildLink(e.input); return (
          <div className="card small" key={e.label}><b>{e.label}</b><div className="mono" style={{ wordBreak: "break-all", marginTop: 4 }}>{l.url}</div>
            <div className="muted">link ID {l.linkCode} · channel {l.channelCode}{e.input.channel === "meta_ad" && " · paste the part after ? into the ad's URL parameters; Meta fills {{ad.id}} and {{adset.id}}"}</div></div>); })}</div>
      </Section>
      <Section title="Your links" note="Leads and signups that arrived with this link ID as their first touch. Traffic, clicks and cash per link are on the Acquisition page.">
        <div className="tablewrap"><table>
          <thead><tr><th>Created</th><th>Label</th><th>Link ID</th><th>Channel</th><th className="num">Leads</th><th className="num">Signups</th><th>URL</th></tr></thead>
          <tbody>{links.map((l) => <tr key={l.id}><td className="small">{shortDate(l.createdAt)}</td><td>{l.label}</td><td className="mono small">{l.linkCode}</td><td className="small">{l.channelCode}</td>
            <td className="num"><Link href={`/records?type=leads&q=${encodeURIComponent(l.linkCode)}`}>{leadsFor(l.linkCode)}</Link></td><td className="num">{signupsFor(l.linkCode)}</td>
            <td className="mono small" style={{ wordBreak: "break-all", maxWidth: 420 }}>{l.destinationUrl}</td></tr>)}
            {!links.length && <tr><td colSpan={7} className="muted">No links yet.</td></tr>}</tbody>
        </table></div>
      </Section>
    </>
  );
}
