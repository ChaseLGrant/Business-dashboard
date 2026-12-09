// Field parsing for CSV imports. Every failure becomes a row-level error message; nothing is silently coerced.
import { startOfLocalDay, TZ } from "../time";

export type FieldType = "string" | "int" | "money" | "number" | "date" | "datetime" | "bool" | "enum";
export interface FieldDef {
  key: string; label: string; type: FieldType; required?: boolean; aliases?: string[]; values?: string[]; help?: string;
  /** datetime without an explicit offset is read as America/Los_Angeles local time (else UTC). */
  localTime?: boolean; pii?: boolean;
}

export class FieldError extends Error {}

export function parseValue(f: FieldDef, raw: unknown): unknown {
  const s = raw == null ? "" : String(raw).trim();
  if (s === "" || s === "--" || s.toLowerCase() === "null") {
    if (f.required) throw new FieldError(`${f.label} is required`);
    return null;
  }
  switch (f.type) {
    case "string": return s;
    case "int": {
      const n = Number(s.replace(/,/g, ""));
      if (!Number.isFinite(n)) throw new FieldError(`${f.label}: "${s}" is not a number`);
      return Math.round(n);
    }
    case "number": {
      const n = Number(s.replace(/,/g, "").replace(/%$/, ""));
      if (!Number.isFinite(n)) throw new FieldError(`${f.label}: "${s}" is not a number`);
      return n;
    }
    case "money": {
      const neg = /^\(.*\)$/.test(s) || s.startsWith("-");
      const n = Number(s.replace(/[()$,\s-]|USD/gi, ""));
      if (!Number.isFinite(n)) throw new FieldError(`${f.label}: "${s}" is not an amount`);
      return (neg ? -1 : 1) * Math.round(n * 100);
    }
    case "bool": {
      const v = s.toLowerCase();
      if (["true", "yes", "y", "1", "x", "attended", "qualified"].includes(v)) return true;
      if (["false", "no", "n", "0", "no-show", "no_show", "disqualified"].includes(v)) return false;
      throw new FieldError(`${f.label}: "${s}" is not yes/no`);
    }
    case "enum": {
      const v = s.toLowerCase().replace(/[\s-]+/g, "_");
      if (!f.values!.includes(v)) throw new FieldError(`${f.label}: "${s}" must be one of ${f.values!.join(", ")}`);
      return v;
    }
    case "date": return parseDate(s, f.label);
    case "datetime": return parseDateTime(s, f.label, f.localTime);
  }
}

export function parseDate(s: string, label = "date"): string {
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (m) { const y = m[3].length === 2 ? "20" + m[3] : m[3]; return `${y}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`; }
  throw new FieldError(`${label}: "${s}" is not a date (use YYYY-MM-DD)`);
}

export function parseDateTime(s: string, label = "time", localTime = false): Date {
  if (/^\d{10}$/.test(s)) return new Date(Number(s) * 1000);       // unix seconds (Stripe API)
  const hasZone = /(Z|[+-]\d{2}:?\d{2})$/i.test(s);
  const norm = s.replace(" ", "T");
  if (hasZone) {
    const d = new Date(norm.replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
    if (!isNaN(d.getTime())) return d;
  }
  const date = parseDate(s, label);
  const tm = s.match(/[T ](\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?/i);
  let h = tm ? Number(tm[1]) : 0; const mi = tm ? Number(tm[2]) : 0; const se = tm?.[3] ? Number(tm[3]) : 0;
  if (tm?.[4]) { const pm = tm[4].toLowerCase() === "pm"; if (pm && h < 12) h += 12; if (!pm && h === 12) h = 0; }
  const offsetMs = ((h * 60 + mi) * 60 + se) * 1000;
  const base = localTime ? startOfLocalDay(date, TZ) : new Date(date + "T00:00:00Z");
  const d = new Date(base.getTime() + offsetMs);
  if (isNaN(d.getTime())) throw new FieldError(`${label}: "${s}" is not a date/time`);
  return d;
}

const norm = (h: string) => h.toLowerCase().replace(/\(.*?\)/g, (m) => (/(utc|usd)/i.test(m) ? "" : m)).replace(/[^a-z0-9]/g, "");

/** Guess a column for each field from the CSV headers using key, label and aliases. */
export function autoMap(fields: FieldDef[], headers: string[]): Record<string, string | null> {
  const used = new Set<string>();
  const out: Record<string, string | null> = {};
  for (const f of fields) {
    const wants = [f.key, f.label, ...(f.aliases ?? [])].map(norm);
    const hit = headers.find((h) => !used.has(h) && wants.includes(norm(h)));
    out[f.key] = hit ?? null;
    if (hit) used.add(hit);
  }
  return out;
}
