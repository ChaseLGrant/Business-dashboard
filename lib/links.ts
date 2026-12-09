// Tracking-link builder. Conventions (lowercase, hyphenated, no personal data):
//   utm_source   = platform or partner   (instagram, x, tiktok, mailerlite, coach, facebook)
//   utm_medium   = how it was delivered  (story, post, bio, email, sms, referral, paid_social)
//   utm_campaign = offer + initiative    (placement-eval, plus-roster-alerts)
//   utm_content  = stable link/content ID, also stored as link_code (ig-story-20261209-01) — for ads use the Meta ad ID
// Never put names, emails or phone numbers in a URL. To carry a family through booking/checkout use the opaque lead_ref.

export const LINK_CHANNELS: Record<string, { source: string; medium: string; prefix: string; channel: string }> = {
  instagram_story: { source: "instagram", medium: "story", prefix: "ig-story", channel: "organic_instagram" },
  instagram_post: { source: "instagram", medium: "post", prefix: "ig-post", channel: "organic_instagram" },
  instagram_bio: { source: "instagram", medium: "bio", prefix: "ig-bio", channel: "organic_instagram" },
  tiktok_post: { source: "tiktok", medium: "post", prefix: "tt-post", channel: "organic_tiktok" },
  x_post: { source: "x", medium: "post", prefix: "x-post", channel: "organic_x" },
  youtube_video: { source: "youtube", medium: "video", prefix: "yt-video", channel: "organic_youtube" },
  facebook_post: { source: "facebook", medium: "post", prefix: "fb-post", channel: "organic_facebook" },
  email: { source: "mailerlite", medium: "email", prefix: "em", channel: "email" },
  sms: { source: "sms", medium: "sms", prefix: "sms", channel: "sms" },
  telegram: { source: "telegram", medium: "post", prefix: "tg-post", channel: "telegram" },
  coach_referral: { source: "coach", medium: "referral", prefix: "coach", channel: "coach_referral" },
  team_referral: { source: "team", medium: "referral", prefix: "team", channel: "team_referral" },
  outbound: { source: "outbound", medium: "outreach", prefix: "out", channel: "outbound" },
  meta_ad: { source: "facebook", medium: "paid_social", prefix: "meta-ad", channel: "meta_other" },
};

export const slug = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/[\s_]+/g, "-").replace(/-+/g, "-").slice(0, 40);

export function buildLink(p: { destination: string; channel: string; campaign: string; date: string; seq?: number; partner?: string | null; offer?: string | null; adId?: string | null }) {
  const c = LINK_CHANNELS[p.channel];
  if (!c) throw new Error(`Unknown link channel ${p.channel}`);
  const ymd = p.date.replace(/-/g, "");
  const partner = p.partner ? slug(p.partner) : null;
  let linkCode: string; let content: string;
  if (p.channel === "meta_ad") {
    // Meta substitutes {{ad.id}} at delivery, so each ad gets its own stable ID in utm_content.
    content = p.adId ? p.adId : "{{ad.id}}"; linkCode = p.adId ? `meta-ad-${p.adId}` : `meta-ad-${slug(p.campaign)}`;
  } else {
    linkCode = `${c.prefix}${partner ? "-" + partner : ""}-${ymd}-${String(p.seq ?? 1).padStart(2, "0")}`; content = linkCode;
  }
  const utm: Record<string, string> = { utm_source: partner && p.channel.endsWith("referral") ? partner : c.source, utm_medium: c.medium, utm_campaign: slug(p.campaign), utm_content: content };
  if (p.channel === "meta_ad") utm.utm_term = "{{adset.id}}";
  const url = new URL(p.destination);
  for (const [k, v] of Object.entries(utm)) url.searchParams.set(k, v);
  if (p.channel !== "meta_ad") url.searchParams.set("cid", linkCode);
  // URLSearchParams encodes {{ }} — Meta needs them literal
  const href = url.toString().replace(/%7B%7B/g, "{{").replace(/%7D%7D/g, "}}");
  return { url: href, linkCode, channelCode: c.channel, utm: utm as { utm_source: string; utm_medium: string; utm_campaign: string; utm_content: string; utm_term?: string } };
}

export const LINK_EXAMPLES = [
  { label: "Instagram Story → placement application", input: { destination: "https://theathletemarket.com/apply", channel: "instagram_story", campaign: "placement-eval", date: "2026-12-09", seq: 1 } },
  { label: "X post → Insider Plus", input: { destination: "https://theathletemarket.com/plus", channel: "x_post", campaign: "plus-roster-alerts", date: "2026-12-09", seq: 1 } },
  { label: "Coach referral link (Coach Ramirez)", input: { destination: "https://theathletemarket.com/apply", channel: "coach_referral", campaign: "placement-eval", date: "2026-12-09", seq: 1, partner: "Coach Ramirez" } },
  { label: "Meta website ad (URL parameters field)", input: { destination: "https://theathletemarket.com/apply", channel: "meta_ad", campaign: "placement-eval", date: "2026-12-09" } },
];
