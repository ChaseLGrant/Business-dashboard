import { db, withBusiness } from "@/lib/db";
import { getBusiness, getDataset, getSessionUser } from "@/lib/context";
import { addOfflinePayment, saveAppSettings, saveDecisionSettings, saveGoal, savePlan, saveStage } from "../actions";
import { Section } from "../ui";
import { todayLocal } from "@/lib/time";
import { usd } from "@/lib/format";

const GOAL_METRICS = [["net_cash", "Net cash ($)"], ["ad_spend", "Ad spend ($)"], ["qualified_leads", "Qualified leads"], ["attended_calls", "Attended calls"], ["new_customers", "New paying customers"], ["paid_cac", "Paid CAC ($)"]];

export default async function Settings() {
  const ds = await getDataset(); const b = await getBusiness(); const uid = await getSessionUser();
  const views = await withBusiness(db(), uid, b.id, (tx) => tx`select id, name, path, query from saved_views where user_id = ${uid} or user_id is null order by created_at desc`);
  const month = todayLocal().slice(0, 7);
  const offerName = (id: string | null) => (id ? ds.offers.find((o) => o.id === id)?.name ?? "?" : "Company");
  const goals = [...ds.goals].sort((a, b2) => b2.month.localeCompare(a.month));
  return (
    <>
      <div className="page-head"><div><h1>Settings</h1><div className="muted small">{b.isDemo ? "DEMO" : "LIVE"} · {b.name}</div></div></div>

      <Section title="Monthly goals" note="Partial months are compared against the goal prorated by elapsed days.">
        <form action={saveGoal} className="card form-grid">
          <label>Month<input type="month" name="month" defaultValue={month} required /></label>
          <label>Scope<select name="offer"><option value="">Company</option><option value="placement">All-In Placement</option><option value="plus">Insider Plus</option></select></label>
          <label>Metric<select name="metric">{GOAL_METRICS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
          <label>Target<input name="target" type="number" step="any" required /></label>
          <div><button>Save goal</button></div>
        </form>
        <div className="tablewrap"><table><thead><tr><th>Month</th><th>Scope</th><th>Metric</th><th className="num">Target</th></tr></thead>
          <tbody>{goals.map((g) => <tr key={g.id}><td>{g.month.slice(0, 7)}</td><td>{offerName(g.offerId)}</td><td>{g.metric}</td><td className="num">{["net_cash", "ad_spend", "paid_cac"].includes(g.metric) ? usd(g.target) : g.target}</td></tr>)}
            {!goals.length && <tr><td colSpan={4} className="muted">No goals yet — the overview shows “no goal” until you add one.</td></tr>}</tbody></table></div>
      </Section>

      <Section title="Decision targets by offer" note="Used by the Decisions page to flag scale / fix / watch. Blank acceptable cost = no confident ranking.">
        <div className="grid two">{ds.decisionSettings.map((d) => (
          <form key={d.id} action={saveDecisionSettings} className="card form-grid">
            <input type="hidden" name="id" value={d.id} /><b style={{ gridColumn: "1/-1" }}>{offerName(d.offerId)} — primary metric: {d.primaryMetric.replace(/_/g, " ")}</b>
            <label>Acceptable cost ($)<input name="acceptable_cost" type="number" step="any" defaultValue={d.acceptableCostCents != null ? d.acceptableCostCents / 100 : ""} /></label>
            <label>Minimum sample<input name="min_sample" type="number" defaultValue={d.minSample} /></label>
            <label>Maturity window (days)<input name="maturity_days" type="number" defaultValue={d.maturityDays} /></label>
            <label>Follow-up within (days)<input name="follow_up_days" type="number" defaultValue={d.followUpDays} /></label>
            <label>Evaluation within (days)<input name="evaluation_sla_days" type="number" defaultValue={d.evaluationSlaDays} /></label>
            <label>Renewal warning (days)<input name="renewal_warning_days" type="number" defaultValue={d.renewalWarningDays} /></label>
            <div><button>Save</button></div>
          </form>))}</div>
      </Section>

      <Section title="Attribution & cohorts">
        <form action={saveAppSettings} className="card form-grid">
          <label>Default model<select name="attribution_model" defaultValue={ds.settings.attributionModel}><option value="first_touch">First known touch</option><option value="last_non_direct">Last non-direct touch</option><option value="self_reported">Self-reported</option></select></label>
          <label>Last-touch lookback (days)<input name="lookback_days" type="number" defaultValue={ds.settings.lookbackDays} /></label>
          <label>Trial conversion window (days)<input name="trial_window" type="number" defaultValue={ds.settings.trialConversionWindowDays} /></label>
          <label>Monthly overhead ($, optional)<input name="overhead" type="number" step="any" defaultValue={ds.settings.overheadMonthlyCents != null ? ds.settings.overheadMonthlyCents / 100 : ""} /></label>
          <div><button>Save</button></div>
        </form>
      </Section>

      <Section title="Plans & Stripe prices" note="Renewal terms are read from the Stripe price/subscription when available; otherwise this default applies (unknown = flagged for review, excluded from confirmed MRR). Changing a price here never rewrites historical transactions.">
        <div className="grid">{ds.plans.map((p) => (
          <form key={p.id} action={savePlan} className="card form-grid">
            <input type="hidden" name="id" value={p.id} />
            <label>Name<input name="name" defaultValue={p.name} /></label>
            <div className="small">{p.code} · list price {usd(p.priceCents, { precise: true })}{p.intervalMonths ? ` / ${p.intervalMonths} mo` : ""}</div>
            <label>Default renewal terms<select name="default_renewal_mode" defaultValue={p.defaultRenewalMode ?? "unknown"}><option value="auto">Auto-renewing</option><option value="fixed">Fixed term</option><option value="unknown">Unknown</option></select></label>
            <label>Stripe price IDs (comma-separated)<input name="stripe_price_ids" defaultValue={p.stripePriceIds.join(", ")} placeholder="price_…" /></label>
            <div><button>Save</button></div>
          </form>))}</div>
      </Section>

      <Section title="Funnel stages" note="Leads may skip stages. Stall threshold drives the stalled lists.">
        <div className="grid two">{ds.offers.map((o) => (
          <div className="card" key={o.id}><b>{o.name}</b>
            {ds.stages.filter((s) => s.offerId === o.id).sort((a, b2) => a.ordinal - b2.ordinal).map((s) => (
              <form key={s.id} action={saveStage} className="split" style={{ marginTop: 6 }}>
                <input type="hidden" name="id" value={s.id} />
                <input name="ordinal" type="number" defaultValue={s.ordinal} style={{ width: 60 }} />
                <input name="name" defaultValue={s.name} />
                <label className="small">stall after <input name="stall" type="number" defaultValue={s.stallAfterDays} style={{ width: 60 }} /> d</label>
                <span className="mono small muted">{s.code}</span>
                <button className="small">Save</button><button className="small ghost" name="delete" value="1">Remove</button>
              </form>))}
            <form action={saveStage} className="split" style={{ marginTop: 10 }}>
              <input type="hidden" name="offer_id" value={o.id} />
              <input name="ordinal" type="number" placeholder="#" style={{ width: 60 }} required /><input name="code" placeholder="code" required /><input name="name" placeholder="Stage name" required />
              <input name="stall" type="number" defaultValue={7} style={{ width: 60 }} /><button className="small">Add stage</button>
            </form>
          </div>))}</div>
      </Section>

      <Section title="Record an offline payment" note="For authorized payments outside Stripe (check, Zelle, wire). If the same family's Stripe charge for the same amount arrives within 10 days, this entry is superseded so it is never counted twice.">
        <form action={addOfflinePayment} className="card form-grid">
          <label>Date received<input type="date" name="paid_on" defaultValue={todayLocal()} /></label>
          <label>Amount ($)<input name="amount" type="number" step="0.01" required /></label>
          <label>Offer<select name="offer"><option value="placement">All-In Placement</option><option value="plus">Insider Plus</option></select></label>
          <label>Kind<select name="kind"><option value="placement_deposit">Placement deposit</option><option value="placement_installment">Placement installment</option><option value="sub_first">Membership first payment</option><option value="sub_renewal">Membership renewal</option><option value="pass_purchase">Pass purchase</option></select></label>
          <label>Family's lead ref or email (for matching only)<input name="lead_ref" placeholder="lead ref" /></label>
          <label>Email<input name="email" type="email" /></label>
          <label>Note<input name="note" /></label>
          <div><button>Add payment</button></div>
        </form>
      </Section>

      <Section title="Saved views">
        <div className="card small">{views.length ? <ul>{views.map((v) => <li key={v.id as string}><a href={`${v.path}${v.query ? "?" + v.query : ""}`}>{v.name as string}</a> <span className="muted">{v.path as string}</span></li>)}</ul> : <span className="muted">Use “Save view” in the filter bar on any page.</span>}</div>
      </Section>
    </>
  );
}
