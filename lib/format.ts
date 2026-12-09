import type { Rate } from "./types";

export function usd(cents: number | null | undefined, o: { precise?: boolean; signed?: boolean } = {}): string {
  if (cents == null || !Number.isFinite(cents)) return "—";
  const v = Math.round(cents) / 100 || 0; // no "-$0.00"
  const s = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: o.precise || Math.abs(v) < 100 ? 2 : 0, maximumFractionDigits: o.precise || Math.abs(v) < 100 ? 2 : 0 }).format(v);
  return o.signed && v > 0 ? "+" + s : s;
}
export const num = (n: number | null | undefined, digits = 0) => (n == null || !Number.isFinite(n) ? "—" : n.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: digits }));
export const pct = (v: number | null | undefined, digits = 0) => (v == null || !Number.isFinite(v) ? "N/A" : (v * 100).toFixed(digits) + "%");
export const ratio = (num: number, den: number) => (den === 0 ? null : num / den);

/** "37% (11/30)" — always shows its numerator and denominator; a zero denominator is N/A. */
export function rateText(r: Pick<Rate, "num" | "den" | "unit">, digits = 0): string {
  if (r.den === 0) return "N/A";
  const v = r.num / r.den;
  if (r.unit === "%") return `${pct(v, digits)}`;
  if (r.unit === "$") return usd(v, { precise: true });
  if (r.unit === "days") return `${v.toFixed(1)} d`;
  return v.toFixed(2) + "×";
}
export const fracText = (n: number, d: number) => `${num(n)} / ${num(d)}`;

export function delta(cur: number, prev: number): { text: string; dir: "up" | "down" | "flat" | "na" } {
  if (prev === 0 && cur === 0) return { text: "no change", dir: "flat" };
  if (prev === 0) return { text: "new vs 0", dir: "na" };
  const d = (cur - prev) / Math.abs(prev);
  return { text: `${d >= 0 ? "+" : ""}${(d * 100).toFixed(0)}%`, dir: d > 0.005 ? "up" : d < -0.005 ? "down" : "flat" };
}
export const shortDate = (d: Date | string | null | undefined) => {
  if (!d) return "—";
  const x = typeof d === "string" ? new Date(d + (d.length === 10 ? "T12:00:00Z" : "")) : d;
  return x.toLocaleDateString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", year: "numeric" });
};
export const dateTime = (d: Date | null | undefined) => (d ? d.toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "—");
export const ago = (d: Date | null | undefined) => {
  if (!d) return "never";
  const m = (Date.now() - d.getTime()) / 60000;
  if (m < 60) return `${Math.max(1, Math.round(m))} min ago`;
  if (m < 60 * 48) return `${Math.round(m / 60)} h ago`;
  return `${Math.round(m / 1440)} days ago`;
};
export const CHANNEL_LABEL = (c: string, channels: { code: string; name: string }[]) => channels.find((x) => x.code === c)?.name ?? c;
