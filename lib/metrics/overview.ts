// Company overview: one function so the page and the CSV export agree.
import type { Dataset } from "../types";
import type { Filters } from "../context";
import { cashSummary } from "./money";
import { newCustomers, payingAccounts, offersPurchased } from "./customers";
import { channelTable, paidCac, spendByChannel } from "./acquisition";
import { agreementSummary } from "./placement";
import { mrrAt, plusActivity, recurringChurn } from "./subscriptions";
import { inRange, rangeEndInstant, monthStart, daysInMonth, daysBetween } from "../time";

type R = { start: string; end: string };

export function headline(ds: Dataset, r: R, f: Pick<Filters, "model" | "lookback" | "now">) {
  const cash = cashSummary(ds, r);
  const spend = [...spendByChannel(ds, r).values()].reduce((a, b) => a + b, 0);
  const qualifiedLeads = ds.leads.filter((l) => l.qualification === "qualified" && inRange(l.qualifiedAt ?? l.createdAt, r, ds.timezone));
  const attended = ds.appointments.filter((a) => a.status === "scheduled" && a.outcome === "attended" && inRange(a.scheduledStart, r, ds.timezone) && a.scheduledStart <= f.now);
  const nc = newCustomers(ds, r);
  const cac = paidCac(ds, r, f.model, f.lookback);
  return { cash, spend, qualifiedLeads, attended, newCustomers: nc, cac };
}

export function goalFor(ds: Dataset, metric: string, r: R, offerId: string | null = null): { target: number; prorated: number; label: string } | null {
  if (r.start.slice(0, 7) !== r.end.slice(0, 7)) return null;
  const g = ds.goals.find((x) => x.metric === metric && x.offerId === offerId && x.month === monthStart(r.start));
  if (!g) return null;
  const [y, m] = r.start.split("-").map(Number);
  const dim = daysInMonth(y, m);
  const days = daysBetween(r.start, r.end) + 1;
  return { target: g.target, prorated: (g.target * days) / dim, label: days < dim ? `(pace for ${days}/${dim} days)` : "" };
}

export function offerPanels(ds: Dataset, r: R, f: Pick<Filters, "now" | "today">) {
  const ag = agreementSummary(ds, r, f.today);
  const placementCash = cashSummary(ds, r, { offerCode: "placement" });
  const plusCash = cashSummary(ds, r, { offerCode: "plus" });
  const end = new Date(Math.min(rangeEndInstant(r, ds.timezone).getTime() - 1, f.now.getTime()));
  const m = mrrAt(ds, end);
  const act = plusActivity(ds, r, f.now);
  const churn = recurringChurn(ds, r, f.now);
  return {
    placement: { ag, cash: placementCash, newCustomers: newCustomers(ds, r, "placement") },
    plus: { mrr: m, act, churn, cash: plusCash, netNew: act.firstPayments.length - churn.lost.length - act.expirations.length, newCustomers: newCustomers(ds, r, "plus") },
  };
}

export function distinctCustomers(ds: Dataset, r: R) {
  const all = payingAccounts(ds, r);
  const offers = offersPurchased(ds, r);
  const both = [...offers.values()].filter((s) => s.has("placement") && s.has("plus")).length;
  return { distinct: all.size, placement: payingAccounts(ds, r, "placement").size, plus: payingAccounts(ds, r, "plus").size, both };
}

export { channelTable };
