import Papa from "papaparse";
import { createHash } from "node:crypto";
import type { Tx } from "../db";
import { kindByKey, type Ctx, type Row, type PlanRow } from "./kinds";
import { FieldError, parseValue, autoMap } from "./parse";
import type { Op } from "./upsert";

export function parseCsv(text: string): { headers: string[]; rows: Record<string, string>[] } {
  const r = Papa.parse<Record<string, string>>(text.replace(/^﻿/, ""), { header: true, skipEmptyLines: "greedy" });
  return { headers: (r.meta.fields ?? []).filter(Boolean), rows: r.data };
}

export interface RowResult { row: number; values: Row; errors: string[] }

export function mapRows(kindKey: string, rows: Record<string, string>[], mapping: Record<string, string | null>): RowResult[] {
  const kind = kindByKey(kindKey);
  if (!kind) throw new Error(`Unknown import kind ${kindKey}`);
  return rows.map((raw, i) => {
    const values: Row = {}; const errors: string[] = [];
    for (const f of kind.fields) {
      const col = mapping[f.key];
      try { values[f.key] = parseValue(f, col ? raw[col] : undefined); }
      catch (e) { errors.push(e instanceof FieldError ? e.message : String(e)); }
    }
    return { row: i + 2, values, errors };
  });
}

export function preview(kindKey: string, text: string, mapping?: Record<string, string | null>) {
  const kind = kindByKey(kindKey)!;
  const { headers, rows } = parseCsv(text);
  const map = mapping ?? autoMap(kind.fields, headers);
  const missingRequired = kind.fields.filter((f) => f.required && !map[f.key]).map((f) => f.label);
  const results = mapRows(kindKey, rows, map);
  return { headers, mapping: map, missingRequired, total: rows.length, sample: results.slice(0, 20), errorRows: results.filter((r) => r.errors.length).slice(0, 50),
    errorCount: results.filter((r) => r.errors.length).length };
}

export async function loadCtx(tx: Tx, businessId: string, user: string, importId: string): Promise<Ctx> {
  const offers = await tx`select id, code from offers where business_id = ${businessId}`;
  const plans = (await tx`select id, code, offer_id, price_cents, interval_months, default_renewal_mode, stripe_price_ids from plans where business_id = ${businessId}`) as unknown as PlanRow[];
  const o = Object.fromEntries(offers.map((x) => [x.code, x.id])) as Ctx["offers"];
  return { tx, businessId, importId, user, offers: o, plans, now: new Date() };
}

export interface ImportOutcome { importId: string; total: number; inserted: number; updated: number; unchanged: number; errors: { row: number; message: string }[]; duplicateFileOf: string | null; status: string }

/** Runs an import. Each row is its own savepoint: a bad row is reported and skipped, never half-written. */
export async function runImport(
  tx: Tx, businessId: string, user: string, kindKey: string,
  input: { text?: string; rows?: Row[]; mapping?: Record<string, string | null>; fileName?: string; method?: "csv" | "api" | "webhook" | "manual" | "demo"; rangeStart?: string; rangeEnd?: string },
): Promise<ImportOutcome> {
  const kind = kindByKey(kindKey);
  if (!kind) throw new Error(`Unknown import kind ${kindKey}`);
  let parsed: RowResult[];
  let sha: string | null = null;
  if (input.text != null) {
    sha = createHash("sha256").update(input.text).digest("hex");
    const { headers, rows } = parseCsv(input.text);
    parsed = mapRows(kindKey, rows, input.mapping ?? autoMap(kind.fields, headers));
  } else parsed = (input.rows ?? []).map((values, i) => ({ row: i + 1, values, errors: [] }));
  const dup = sha ? await tx`select id from imports where business_id = ${businessId} and file_sha256 = ${sha} and kind = ${kindKey} and status in ('succeeded','partial') order by started_at desc limit 1` : [];
  const dates = kind.dateField ? parsed.map((r) => r.values[kind.dateField!]).filter(Boolean).map((v) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v))) : [];
  const [imp] = await tx`insert into imports (business_id, source, kind, method, file_name, file_sha256, range_start, range_end, rows_total, triggered_by)
    values (${businessId}, ${kind.source}, ${kindKey}, ${input.method ?? "csv"}, ${input.fileName ?? null}, ${sha}, ${input.rangeStart ?? (dates.length ? dates.sort()[0] : null)},
            ${input.rangeEnd ?? (dates.length ? dates.sort()[dates.length - 1] : null)}, ${parsed.length}, ${user}) returning id`;
  const importId = imp.id as string;
  const ctx = await loadCtx(tx, businessId, user, importId);
  const counts: Record<Op, number> = { inserted: 0, updated: 0, unchanged: 0 };
  const errors: { row: number; message: string }[] = [];
  for (const r of parsed) {
    if (r.errors.length) { errors.push({ row: r.row, message: r.errors.join("; ") }); continue; }
    try {
      const op = await (tx as unknown as { savepoint: (fn: (sp: Tx) => Promise<Op>) => Promise<Op> }).savepoint((sp) => kind.write({ ...ctx, tx: sp }, r.values));
      counts[op]++;
    } catch (e) {
      errors.push({ row: r.row, message: e instanceof Error ? e.message : String(e) });
    }
  }
  const status = errors.length === 0 ? "succeeded" : errors.length === parsed.length ? "failed" : "partial";
  await tx`update imports set status = ${status}, rows_inserted = ${counts.inserted}, rows_updated = ${counts.updated}, rows_unchanged = ${counts.unchanged},
    rows_error = ${errors.length}, errors = ${JSON.stringify(errors.slice(0, 200))}::jsonb, finished_at = now() where id = ${importId}`;
  if (status !== "failed") {
    await tx`insert into source_connections (business_id, source, status, last_success_at, last_attempt_at)
      values (${businessId}, ${kind.source}, ${input.method === "api" || input.method === "webhook" ? "live" : "csv"}, now(), now())
      on conflict (business_id, source) do update set last_success_at = now(), last_attempt_at = now(), last_error = null,
        status = case when source_connections.status = 'live' then 'live' else excluded.status end`;
  } else {
    await tx`insert into source_connections (business_id, source, status, last_attempt_at, last_error) values (${businessId}, ${kind.source}, 'error', now(), ${errors[0]?.message ?? "failed"})
      on conflict (business_id, source) do update set last_attempt_at = now(), last_error = excluded.last_error`;
  }
  return { importId, total: parsed.length, ...counts, errors, duplicateFileOf: (dup[0]?.id as string) ?? null, status };
}
