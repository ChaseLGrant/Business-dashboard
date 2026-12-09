// Identity matching. Order: opaque ref (lead/deal/account) → email → phone. Disagreement or
// multiple candidates → review queue, never a guess. Identifiers stay in RLS-protected tables.
import { randomBytes } from "node:crypto";
import type { Tx } from "../db";

export const normEmail = (e?: string | null) => (e ?? "").trim().toLowerCase() || null;
export const normPhone = (p?: string | null) => { const d = (p ?? "").replace(/\D/g, ""); return d.length >= 10 ? d.slice(-10) : null; };
export const opaqueRef = (prefix: string) => `${prefix}_${randomBytes(6).toString("base64url")}`;

export interface Resolved { accountId: string | null; personId: string | null; status: "matched" | "created" | "ambiguous" | "none"; candidates: string[]; via?: string }

export async function resolveAccount(
  tx: Tx, businessId: string,
  q: { ref?: string | null; email?: string | null; phone?: string | null; name?: string | null; role?: string; kind?: "family" | "organization" | "individual"; create?: boolean; accountName?: string | null },
): Promise<Resolved> {
  const ref = q.ref?.trim();
  if (ref) {
    const r = await tx`
      select account_id from leads where business_id = ${businessId} and external_ref = ${ref} and account_id is not null
      union select account_id from deals where business_id = ${businessId} and external_ref = ${ref} and account_id is not null
      union select id from accounts where business_id = ${businessId} and external_ref = ${ref}`;
    if (r.length === 1) return { accountId: r[0].accountId as string, personId: null, status: "matched", candidates: [], via: "ref" };
  }
  const email = normEmail(q.email); const phone = normPhone(q.phone);
  const byEmail = email ? await tx`select id, account_id from people where business_id = ${businessId} and email_norm = ${email}` : [];
  const byPhone = phone ? await tx`select id, account_id from people where business_id = ${businessId} and phone_norm = ${phone}` : [];
  const accs = new Set<string>([...byEmail, ...byPhone].map((r) => r.accountId as string).filter(Boolean));
  if (accs.size === 1) {
    const accountId = [...accs][0];
    const personId = ((byEmail[0] ?? byPhone[0])?.id as string) ?? null;
    if (phone && personId && !byPhone.length) await tx`update people set phone_norm = coalesce(phone_norm, ${phone}) where id = ${personId}`;
    return { accountId, personId, status: "matched", candidates: [], via: byEmail.length ? "email" : "phone" };
  }
  if (accs.size > 1) return { accountId: null, personId: null, status: "ambiguous", candidates: [...accs] };
  if (!q.create || (!email && !phone && !q.name)) return { accountId: null, personId: null, status: "none", candidates: [] };
  const accName = q.accountName || (q.name ? `${q.name.split(" ").slice(-1)[0]} ${q.kind === "organization" ? "" : "family"}`.trim() : email ?? "New account");
  const [acc] = await tx`insert into accounts (business_id, kind, name, external_ref) values (${businessId}, ${q.kind ?? "family"}, ${accName}, ${opaqueRef("acct")}) returning id`;
  const [p] = await tx`insert into people (business_id, account_id, role, full_name, email_norm, phone_norm)
                       values (${businessId}, ${acc.id as string}, ${q.role ?? "parent"}, ${q.name ?? null}, ${email}, ${phone}) returning id`;
  return { accountId: acc.id as string, personId: p.id as string, status: "created", candidates: [] };
}

export async function addPerson(tx: Tx, businessId: string, accountId: string, role: string, name: string | null, extra: { gradYear?: number | null; sport?: string | null; email?: string | null } = {}) {
  if (!name) return null;
  const ex = await tx`select id from people where business_id = ${businessId} and account_id = ${accountId} and role = ${role} and full_name = ${name}`;
  if (ex.length) return ex[0].id as string;
  const [p] = await tx`insert into people (business_id, account_id, role, full_name, email_norm, grad_year, sport)
    values (${businessId}, ${accountId}, ${role}, ${name}, ${normEmail(extra.email)}, ${extra.gradYear ?? null}, ${extra.sport ?? null}) returning id`;
  return p.id as string;
}

export async function queueReview(tx: Tx, businessId: string, entityType: string, entityId: string, reason: string, candidates: unknown[]) {
  await tx`insert into match_reviews (business_id, entity_type, entity_id, reason, candidates)
           values (${businessId}, ${entityType}, ${entityId}, ${reason}, ${JSON.stringify(candidates)}::jsonb)
           on conflict (business_id, entity_type, entity_id) do nothing`;
}
