// Creates (or recreates) the labeled DEMO business and grants it to every existing user.
// Usage: npm run db:seed-demo
import { adminDb, type Tx } from "../lib/db";
import { buildDemo } from "../lib/fixtures/demo";
import { persistDataset } from "../lib/fixtures/persist";

async function main() {
  const sql = adminDb();
  const id = await sql.begin(async (t) => {
    const tx = t as unknown as Tx;
    await tx`delete from businesses where is_demo = true`;
    const b = buildDemo();
    const bid = await persistDataset(tx, b.ds, "The Athlete Market (DEMO)");
    await tx`insert into memberships (user_id, business_id, role) select id, ${bid}, 'owner' from app_users on conflict do nothing`;
    return bid;
  });
  console.log(`Demo business ${id} created (labeled DEMO, is_demo = true).`);
  await (sql as unknown as { end: () => Promise<void> }).end();
}
main().catch((e) => { console.error(e); process.exit(1); });
