// Customer rules: a customer is a distinct paying account (family / organization / individual).
// Only the first counted payment can create a customer; renewals, second installments and refunds never do.
// Company-wide distinct customers count an account once; each offer counts the account once more.
import type { Dataset, Payment } from "../types";
import { inRange } from "../time";
import { isCounted } from "./money";
import { offerCodeOf } from "./index-cache";

export const accountKey = (p: { accountId: string | null; id: string }) => p.accountId ?? `unmatched:${p.id}`;
const NON_ACQUIRING = new Set(["sub_renewal", "placement_installment"]);

export interface Acquisition {
  accountKey: string; accountId: string | null; offerCode: string | null; paymentId: string; at: Date;
  newToBusiness: boolean; reactivation: boolean;
}

const cache = new WeakMap<Dataset, { byBusiness: Map<string, Acquisition>; byOffer: Acquisition[] }>();

export function acquisitions(ds: Dataset) {
  const hit = cache.get(ds);
  if (hit) return hit;
  const pays = ds.payments.filter(isCounted).sort((a, b) => a.paidAt.getTime() - b.paidAt.getTime());
  const seenBusiness = new Map<string, Acquisition>();
  const seenOffer = new Set<string>();
  const anyPaidBefore = new Set<string>();   // includes non-acquiring kinds (pre-history customers)
  const byOffer: Acquisition[] = [];
  for (const p of pays) {
    const k = accountKey(p);
    const oc = offerCodeOf(ds, p.offerId);
    const ok = `${k}|${oc}`;
    if (NON_ACQUIRING.has(p.kind)) { anyPaidBefore.add(k); seenOffer.add(ok); continue; }
    if (!seenOffer.has(ok)) {
      seenOffer.add(ok);
      const nb = !seenBusiness.has(k) && !anyPaidBefore.has(k);
      const a: Acquisition = { accountKey: k, accountId: p.accountId, offerCode: oc, paymentId: p.id, at: p.paidAt, newToBusiness: nb, reactivation: false };
      byOffer.push(a);
      if (nb) seenBusiness.set(k, a);
    }
    anyPaidBefore.add(k);
  }
  const res = { byBusiness: seenBusiness, byOffer };
  cache.set(ds, res);
  return res;
}

/** New customers in range. offerCode → new-to-offer; none → new-to-business (company-wide). */
export function newCustomers(ds: Dataset, range: { start: string; end: string }, offerCode?: string | null): Acquisition[] {
  const a = acquisitions(ds);
  if (offerCode) return a.byOffer.filter((x) => x.offerCode === offerCode && inRange(x.at, range, ds.timezone));
  return [...a.byBusiness.values()].filter((x) => inRange(x.at, range, ds.timezone));
}

/** Distinct accounts with any counted payment in range (company-wide or per offer). */
export function payingAccounts(ds: Dataset, range: { start: string; end: string }, offerCode?: string | null): Set<string> {
  const s = new Set<string>();
  for (const p of ds.payments) {
    if (!isCounted(p) || !inRange(p.paidAt, range, ds.timezone)) continue;
    if (offerCode && offerCodeOf(ds, p.offerId) !== offerCode) continue;
    s.add(accountKey(p));
  }
  return s;
}

export function offersPurchased(ds: Dataset, range: { start: string; end: string }): Map<string, Set<string>> {
  const m = new Map<string, Set<string>>();
  for (const p of ds.payments as Payment[]) {
    if (!isCounted(p) || !inRange(p.paidAt, range, ds.timezone)) continue;
    const k = accountKey(p);
    const set = m.get(k) ?? new Set<string>();
    set.add(offerCodeOf(ds, p.offerId) ?? "other");
    m.set(k, set);
  }
  return m;
}
