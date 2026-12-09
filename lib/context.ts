// Per-request context for pages: session → business → dataset → filters.
import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { db, withBusiness, withUser } from "./db";
import { BUSINESS_COOKIE, SESSION_COOKIE, verifySession } from "./auth";
import { loadDataset } from "./dataset";
import { priorRange, resolveRange, todayLocal, type DateRange } from "./time";
import type { AttributionModel, Dataset } from "./types";

export type SP = Record<string, string | string[] | undefined>;
export const sp1 = (sp: SP, k: string) => { const v = sp[k]; return Array.isArray(v) ? v[0] : v; };

export interface Business { id: string; name: string; isDemo: boolean; role: string }

export const getSessionUser = cache(async () => {
  const c = await cookies();
  const uid = await verifySession(c.get(SESSION_COOKIE)?.value);
  if (!uid) redirect("/login");
  return uid;
});

export const getBusinesses = cache(async (): Promise<Business[]> => {
  const uid = await getSessionUser();
  const rows = await withUser(db(), uid, (tx) => tx`select b.id, b.name, b.is_demo, m.role from businesses b join memberships m on m.business_id = b.id and m.user_id = ${uid} order by b.is_demo, b.created_at`);
  return rows as unknown as Business[];
});

export const getBusiness = cache(async (): Promise<Business> => {
  const list = await getBusinesses();
  if (!list.length) redirect("/login?e=nobusiness");
  const c = await cookies();
  const want = c.get(BUSINESS_COOKIE)?.value;
  return list.find((b) => b.id === want) ?? list.find((b) => !b.isDemo) ?? list[0];
});

export const getDataset = cache(async (): Promise<Dataset> => {
  const uid = await getSessionUser();
  const b = await getBusiness();
  return withBusiness(db(), uid, b.id, (tx) => loadDataset(tx, b.id));
});

export interface Filters {
  range: DateRange; prior: DateRange; today: string; now: Date; offer: "placement" | "plus" | null; plan: string | null; channel: string | null;
  audience: string | null; model: AttributionModel; lookback: number; basis: "activity" | "cohort"; query: string;
}

export function filtersFrom(sp: SP, ds: Dataset, defaults: { basis?: "activity" | "cohort" } = {}): Filters {
  const now = new Date();
  const today = todayLocal(now, ds.timezone);
  const range = resolveRange(sp1(sp, "range"), today, sp1(sp, "from"), sp1(sp, "to"));
  const offer = sp1(sp, "offer");
  const model = sp1(sp, "model") as AttributionModel | undefined;
  const lb = Number(sp1(sp, "lookback"));
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) if (typeof v === "string" && v) q.set(k, v);
  return {
    range, prior: priorRange(range), today, now,
    offer: offer === "placement" || offer === "plus" ? offer : null, plan: sp1(sp, "plan") || null, channel: sp1(sp, "channel") || null,
    audience: sp1(sp, "audience") || null,
    model: model && ["first_touch", "last_non_direct", "self_reported"].includes(model) ? model : ds.settings.attributionModel,
    lookback: Number.isFinite(lb) && lb > 0 ? lb : ds.settings.lookbackDays,
    basis: sp1(sp, "basis") === "cohort" || sp1(sp, "basis") === "activity" ? (sp1(sp, "basis") as "activity" | "cohort") : defaults.basis ?? "activity", query: q.toString(),
  };
}

export async function pageContext(spP: Promise<SP>, defaults: { basis?: "activity" | "cohort" } = {}) {
  const sp = await spP;
  const [business, businesses, ds] = await Promise.all([getBusiness(), getBusinesses(), getDataset()]);
  return { sp, business, businesses, ds, f: filtersFrom(sp, ds, defaults) };
}
