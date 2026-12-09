// CSV export of the record list or main table behind any view (same rows as on screen).
import { type NextRequest } from "next/server";
import { getDataset } from "@/lib/context";
import { filtersFrom } from "@/lib/context";
import { recordTable, toCsv, type Cell } from "@/lib/records";
import { channelTable } from "@/lib/metrics/acquisition";
import { metaTree } from "@/lib/metrics/acquisition";
import { funnel } from "@/lib/metrics/funnel";
import { decisions } from "@/lib/metrics/insights";

export async function GET(req: NextRequest) {
  const sp = Object.fromEntries(req.nextUrl.searchParams.entries());
  const ds = await getDataset();
  const f = filtersFrom(sp, ds);
  const view = sp.view ?? "/records";
  let columns: string[]; let rows: Cell[][]; let name = view.replace(/\W+/g, "_").replace(/^_|_$/g, "") || "overview";
  if (view === "/" || view === "/acquisition") {
    columns = ["channel", "spend_usd", "qualified_leads", "attended_calls", "new_customers", "refunds_usd", "net_cash_usd", "model", "range_start", "range_end"];
    rows = channelTable(ds, f.range, f.model, f.lookback, f.offer).map((r) => [r.channel, r.spendCents / 100, r.qualifiedLeads, r.attendedCalls, r.newCustomers, r.refundsCents / 100, r.netCashCents / 100, f.model, f.range.start, f.range.end]);
  } else if (view === "/meta") {
    columns = ["level", "native_id", "name", "spend_usd", "impressions", "link_clicks", "meta_leads", "attribution_settings", "reach", "crm_leads", "qualified", "qualified_attended_calls", "new_payers", "net_cash_usd"];
    rows = metaTree(ds, f.range, f.now, f.offer).map((n) => [n.level, n.nativeId, n.name, n.delivery.spendCents / 100, n.delivery.impressions, n.delivery.linkClicks, n.delivery.metaLeads, n.delivery.attributionSettings.join("|"), n.delivery.reach, n.outcomes.leads.length, n.outcomes.qualified, n.outcomes.qualifiedAttended, n.outcomes.newPayers, n.outcomes.netCashCents / 100]);
  } else if (view === "/placement" || view === "/plus") {
    columns = ["stage", "reached", "from_prev_num", "from_prev_den", "median_days_from_prev", "stalled", "basis"];
    rows = funnel(ds, view.slice(1), f.range, f.basis, f.now).map((r) => [r.code, r.reached, r.convFromPrev?.num ?? "", r.convFromPrev?.den ?? "", r.medianDaysFromPrev, r.stalled.length, f.basis]);
  } else if (view === "/decisions") {
    columns = ["offer", "channel", "verdict", "metric", "spend_usd", "outcomes", "cost_per_outcome_usd", "target_usd", "net_cash_usd", "why"];
    rows = decisions(ds, f.range, f.now, f.model, f.lookback).map((r) => [r.offer, r.unit, r.verdict, r.metricName, r.spendCents / 100, r.outcomes, r.costPer != null ? r.costPer / 100 : "", r.targetCents != null ? r.targetCents / 100 : "", r.netCashCents / 100, r.why]);
  } else {
    const type = view === "/pipeline" ? "deals" : view === "/money" ? "cash" : sp.type ?? "payments";
    const t = recordTable(ds, f, type, sp.filter ?? null, sp.stage ?? null);
    columns = t.columns; rows = t.rows; name = type;
  }
  const csv = toCsv(columns, rows);
  return new Response(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}_${f.range.start}_${f.range.end}${ds.isDemo ? "_DEMO" : ""}.csv"`, "Cache-Control": "no-store" } });
}
