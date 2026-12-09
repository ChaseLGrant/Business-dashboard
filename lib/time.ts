// All reporting dates are local dates in the business time zone (America/Los_Angeles).
export const TZ = "America/Los_Angeles";

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string) {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" });
    fmtCache.set(tz, f);
  }
  return f;
}

/** 'YYYY-MM-DD' of an instant in the business time zone. */
export function localDate(d: Date, tz = TZ): string {
  return fmt(tz).format(d);
}

function tzOffsetMinutes(instant: Date, tz: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(instant);
  const g = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  const asUtc = Date.UTC(g("year"), g("month") - 1, g("day"), g("hour"), g("minute"), g("second"));
  return (asUtc - instant.getTime()) / 60000;
}

/** The UTC instant at which a local date starts in tz. */
export function startOfLocalDay(date: string, tz = TZ): Date {
  const [y, m, d] = date.split("-").map(Number);
  const guess = new Date(Date.UTC(y, m - 1, d));
  const off = tzOffsetMinutes(guess, tz);
  const t = new Date(guess.getTime() - off * 60000);
  const off2 = tzOffsetMinutes(t, tz);
  return off2 === off ? t : new Date(guess.getTime() - off2 * 60000);
}

export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86400000);
}
export function daysInMonth(y: number, m1: number) {
  return new Date(Date.UTC(y, m1, 0)).getUTCDate();
}
export function monthStart(date: string) { return date.slice(0, 8) + "01"; }
function shiftMonths(date: string, n: number) {
  const [y, m] = date.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  return t.toISOString().slice(0, 10);
}
export function monthEnd(date: string) {
  const [y, m] = date.split("-").map(Number);
  return `${date.slice(0, 7)}-${String(daysInMonth(y, m)).padStart(2, "0")}`;
}
export const diffDays = (a: Date, b: Date) => (b.getTime() - a.getTime()) / 86400000;

export interface DateRange { start: string; end: string; label: string; preset: string }

export const PRESETS: { key: string; label: string }[] = [
  { key: "today", label: "Today" }, { key: "yesterday", label: "Yesterday" }, { key: "last7", label: "Last 7 days" },
  { key: "last30", label: "Last 30 days" }, { key: "mtd", label: "Month to date" }, { key: "last_month", label: "Last month" },
  { key: "qtd", label: "Quarter to date" }, { key: "ytd", label: "Year to date" }, { key: "last90", label: "Last 90 days" },
  { key: "all", label: "All time" }, { key: "custom", label: "Custom" },
];

export function resolveRange(preset: string | undefined, today: string, start?: string, end?: string): DateRange {
  const p = preset || "mtd";
  const lab = PRESETS.find((x) => x.key === p)?.label ?? p;
  switch (p) {
    case "today": return { start: today, end: today, label: lab, preset: p };
    case "yesterday": { const y = addDays(today, -1); return { start: y, end: y, label: lab, preset: p }; }
    case "last7": return { start: addDays(today, -6), end: today, label: lab, preset: p };
    case "last30": return { start: addDays(today, -29), end: today, label: lab, preset: p };
    case "last90": return { start: addDays(today, -89), end: today, label: lab, preset: p };
    case "last_month": { const s = shiftMonths(today, -1); return { start: s, end: monthEnd(s), label: lab, preset: p }; }
    case "qtd": {
      const [y, m] = today.split("-").map(Number); const qm = Math.floor((m - 1) / 3) * 3 + 1;
      return { start: `${y}-${String(qm).padStart(2, "0")}-01`, end: today, label: lab, preset: p };
    }
    case "ytd": return { start: today.slice(0, 4) + "-01-01", end: today, label: lab, preset: p };
    case "all": return { start: "2000-01-01", end: today, label: lab, preset: p };
    case "custom":
      if (start && end && /^\d{4}-\d{2}-\d{2}$/.test(start) && /^\d{4}-\d{2}-\d{2}$/.test(end))
        return start <= end ? { start, end, label: `${start} → ${end}`, preset: p } : { start: end, end: start, label: `${end} → ${start}`, preset: p };
      return resolveRange("mtd", today);
    default: return { start: monthStart(today), end: today, label: "Month to date", preset: "mtd" };
  }
}

/** Prior equivalent period. Partial months/quarters/years compare with the same elapsed days of the prior one. */
export function priorRange(r: DateRange): DateRange {
  const len = daysBetween(r.start, r.end) + 1;
  const elapsedFrom = (startShift: number) => {
    const s = shiftMonths(r.start, startShift);
    const cap = startShift === -1 ? monthEnd(s) : addDays(shiftMonths(r.start, 0), -1);
    const e = addDays(s, len - 1);
    return { start: s, end: e < cap ? e : cap };
  };
  if (r.preset === "mtd") { const x = elapsedFrom(-1); return { ...x, label: "Same elapsed days, prior month", preset: "prior" }; }
  if (r.preset === "last_month") { const s = shiftMonths(r.start, -1); return { start: s, end: monthEnd(s), label: "Prior month", preset: "prior" }; }
  if (r.preset === "qtd") { const x = elapsedFrom(-3); return { ...x, label: "Same elapsed days, prior quarter", preset: "prior" }; }
  if (r.preset === "ytd") { const x = elapsedFrom(-12); return { ...x, label: "Same elapsed days, prior year", preset: "prior" }; }
  return { start: addDays(r.start, -len), end: addDays(r.start, -1), label: `Prior ${len} days`, preset: "prior" };
}

export function inRange(d: Date | null | undefined, r: { start: string; end: string }, tz = TZ): boolean {
  if (!d) return false;
  const ld = localDate(d, tz);
  return ld >= r.start && ld <= r.end;
}
export const dateInRange = (d: string, r: { start: string; end: string }) => d >= r.start && d <= r.end;

/** End-of-range instant (exclusive): start of the day after r.end. */
export function rangeEndInstant(r: { end: string }, tz = TZ): Date {
  return startOfLocalDay(addDays(r.end, 1), tz);
}

export function todayLocal(now = new Date(), tz = TZ) { return localDate(now, tz); }

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
