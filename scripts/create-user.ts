// Creates a login and (on first run) the LIVE business with both offers configured.
// Usage: npm run user:create -- you@example.com "a long password" "Chase"
import { adminDb, type Tx } from "../lib/db";
import { hashPassword } from "../lib/auth";
import { createBusiness } from "../lib/business";

async function main() {
  const [email, password, name] = process.argv.slice(2);
  if (!email || !password || password.length < 12) throw new Error('Usage: npm run user:create -- email "password (12+ chars)" "Display name"');
  const sql = adminDb();
  await sql.begin(async (t) => {
    const tx = t as unknown as Tx;
    const [u] = await tx`insert into app_users (email, display_name, password_hash) values (${email.toLowerCase()}, ${name ?? null}, ${hashPassword(password)})
      on conflict (email) do update set password_hash = excluded.password_hash, display_name = coalesce(excluded.display_name, app_users.display_name) returning id`;
    const live = await tx`select id from businesses where is_demo = false order by created_at limit 1`;
    const bid = live.length ? (live[0].id as string) : await createBusiness(tx, "The Athlete Market", false);
    await tx`insert into memberships (user_id, business_id, role) values (${u.id as string}, ${bid}, 'owner') on conflict do nothing`;
    await tx`insert into memberships (user_id, business_id, role) select ${u.id as string}, id, 'owner' from businesses where is_demo = true on conflict do nothing`;
    console.log(`User ${email} can sign in. Live business: ${bid}`);
  });
  await (sql as unknown as { end: () => Promise<void> }).end();
}
main().catch((e) => { console.error(e.message ?? e); process.exit(1); });
