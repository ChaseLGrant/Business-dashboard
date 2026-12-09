// Shared channel classification used by imports, attribution and GA4 aggregates.

export const CHANNEL_CODES = [
  "meta_prospecting", "meta_retargeting", "meta_other", "organic_search", "organic_instagram", "organic_tiktok", "organic_x",
  "organic_youtube", "organic_facebook", "organic_social_other", "telegram", "email", "sms", "coach_referral", "team_referral",
  "word_of_mouth", "outbound", "direct", "unknown",
] as const;
export type ChannelCode = (typeof CHANNEL_CODES)[number];

export const CHANNEL_NAMES: Record<string, string> = {
  meta_prospecting: "Meta prospecting", meta_retargeting: "Meta retargeting", meta_other: "Meta (unclassified)",
  organic_search: "Organic search", organic_instagram: "Organic: Instagram", organic_tiktok: "Organic: TikTok", organic_x: "Organic: X",
  organic_youtube: "Organic: YouTube", organic_facebook: "Organic: Facebook", organic_social_other: "Organic: other social",
  telegram: "Telegram", email: "Email", sms: "SMS", coach_referral: "Coach referral", team_referral: "Team referral",
  word_of_mouth: "Word of mouth / DM", outbound: "Outbound", direct: "Direct", unknown: "Unknown",
};
export const PAID_CHANNELS = new Set(["meta_prospecting", "meta_retargeting", "meta_other"]);

const SOCIAL: Record<string, ChannelCode> = {
  instagram: "organic_instagram", ig: "organic_instagram", tiktok: "organic_tiktok", x: "organic_x", twitter: "organic_x", "t.co": "organic_x",
  youtube: "organic_youtube", facebook: "organic_facebook", fb: "organic_facebook", "m.facebook.com": "organic_facebook",
  "l.instagram.com": "organic_instagram", threads: "organic_social_other", linkedin: "organic_social_other",
};
const SEARCH = ["google", "bing", "duckduckgo", "yahoo", "ecosia"];

/**
 * Map UTM / GA4 source+medium to a channel. Paid Meta traffic needs the ad set's declared channel
 * (prospecting vs retargeting); without it, it lands in meta_other.
 */
export function channelFromUtm(source?: string | null, medium?: string | null, adSetChannel?: string | null): ChannelCode {
  const s = (source ?? "").trim().toLowerCase();
  const m = (medium ?? "").trim().toLowerCase();
  if (!s && !m) return "unknown";
  if (s === "(direct)" && (m === "(none)" || m === "(not set)" || !m)) return "direct";
  if (["paid_social", "paid", "cpc", "ppc", "paidsocial", "paid-social"].includes(m) && ["facebook", "instagram", "meta", "fb", "ig"].includes(s))
    return (adSetChannel as ChannelCode) || "meta_other";
  if (m === "email" || s === "mailerlite" || s === "newsletter") return "email";
  if (m === "sms" || s === "sms") return "sms";
  if (s === "telegram" || m === "telegram") return "telegram";
  if (m === "referral" && (s.includes("coach") || m.includes("coach"))) return "coach_referral";
  if (m === "coach_referral" || m === "coach") return "coach_referral";
  if (m === "team_referral" || m === "team") return "team_referral";
  if (m === "outbound" || m === "outreach") return "outbound";
  if (m === "organic" && SEARCH.some((x) => s.includes(x))) return "organic_search";
  if (SEARCH.some((x) => s === x || s.startsWith(x + "."))) return m === "cpc" ? "unknown" : "organic_search";
  if (m === "social" || m === "organic_social" || m === "story" || m === "post" || m === "bio" || SOCIAL[s]) {
    return SOCIAL[s] ?? "organic_social_other";
  }
  if (m === "referral") return "word_of_mouth";
  return "unknown";
}

/** Self-reported "How did you hear about us?" free text → channel. */
export function channelFromSelfReport(text?: string | null): ChannelCode {
  const t = (text ?? "").toLowerCase();
  if (!t.trim()) return "unknown";
  if (/coach/.test(t)) return "coach_referral";
  if (/team|club|travel/.test(t)) return "team_referral";
  if (/telegram|insider/.test(t)) return "telegram";
  if (/instagram|\big\b|insta/.test(t)) return /ad|sponsored/.test(t) ? "meta_other" : "organic_instagram";
  if (/facebook|\bfb\b/.test(t)) return /ad|sponsored/.test(t) ? "meta_other" : "organic_facebook";
  if (/tiktok/.test(t)) return "organic_tiktok";
  if (/twitter|\bx\b/.test(t)) return "organic_x";
  if (/youtube/.test(t)) return "organic_youtube";
  if (/google|search/.test(t)) return "organic_search";
  if (/email|newsletter/.test(t)) return "email";
  if (/text|sms/.test(t)) return "sms";
  if (/friend|word|parent|dm|message|family/.test(t)) return "word_of_mouth";
  return "unknown";
}
