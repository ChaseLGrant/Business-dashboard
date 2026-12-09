import type { Tx } from "../db";

export type Op = "inserted" | "updated" | "unchanged";

/**
 * Idempotent upsert. Re-sending identical data changes nothing (reported as "unchanged");
 * bookkeeping columns (import_id, updated_at) are written but never count as a change.
 * Columns listed in `keepExisting` are only filled when currently null (never overwritten by an import),
 * which protects outcomes and labels entered by hand.
 */
export async function upsert(
  tx: Tx, table: string, row: Record<string, unknown>, conflict: string[],
  o: { meta?: string[]; keepExisting?: string[]; returnId?: boolean } = {},
): Promise<{ id: string | null; op: Op }> {
  const meta = new Set(o.meta ?? ["import_id", "updated_at"]);
  const keep = new Set(o.keepExisting ?? []);
  const cols = Object.keys(row).filter((c) => row[c] !== undefined);
  const vals = cols.map((c) => row[c] as never);
  const data = cols.filter((c) => !conflict.includes(c) && !meta.has(c));
  const setExpr = (c: string) => (keep.has(c) ? `${c} = coalesce(${table}.${c}, excluded.${c})` : `${c} = excluded.${c}`);
  const cmpExpr = (c: string) => (keep.has(c) ? `coalesce(${table}.${c}, excluded.${c})` : `excluded.${c}`);
  const upd = cols.filter((c) => !conflict.includes(c));
  const returning = o.returnId === false ? "null::uuid as id" : "id";
  const text = data.length
    ? `insert into ${table} (${cols.join(",")}) values (${cols.map((_, i) => `$${i + 1}`).join(",")})
       on conflict (${conflict.join(",")}) do update set ${upd.map(setExpr).join(",")}
       where (${data.map((c) => `${table}.${c}`).join(",")}) is distinct from (${data.map(cmpExpr).join(",")})
       returning ${returning}, (xmax = 0) as inserted`
    : `insert into ${table} (${cols.join(",")}) values (${cols.map((_, i) => `$${i + 1}`).join(",")})
       on conflict (${conflict.join(",")}) do nothing returning ${returning}, true as inserted`;
  const r = await tx.unsafe(text, vals);
  if (r.length) return { id: (r[0].id as string) ?? null, op: r[0].inserted ? "inserted" : "updated" };
  if (o.returnId === false) return { id: null, op: "unchanged" };
  const where = conflict.map((c, i) => `${c} = $${i + 1}`).join(" and ");
  const ex = await tx.unsafe(`select id from ${table} where ${where}`, conflict.map((c) => row[c] as never));
  return { id: (ex[0]?.id as string) ?? null, op: "unchanged" };
}

export async function audit(tx: Tx, businessId: string, table: string, rowId: string, field: string, oldV: unknown, newV: unknown, by: string) {
  if (String(oldV ?? "") === String(newV ?? "")) return;
  await tx`insert into audit_log (business_id, table_name, row_id, field, old_value, new_value, changed_by)
           values (${businessId}, ${table}, ${rowId}, ${field}, ${oldV == null ? null : String(oldV)}, ${newV == null ? null : String(newV)}, ${by})`;
}
