# Setup

## 1. Run it on your computer (free)

Needs Node.js 22+ and a Postgres 15+ database (a free Supabase project works, or local Postgres).

```bash
npm install
cp .env.example .env.local      # then fill in DATABASE_URL, DATABASE_ADMIN_URL, SESSION_SECRET
npm run db:migrate              # creates tables + row-level security
```

The app connects as a limited role, not the database owner. Create its login once (run in the Supabase SQL editor or `psql`, with your own password):

```sql
create role dash_login login password 'CHANGE-ME-long-random' in role dashboard_app;
```

- `DATABASE_ADMIN_URL` = owner connection (migrations and scripts only; never used by the web app).
- `DATABASE_URL` = `postgres://dash_login:…@host:6543/postgres` (Supabase transaction pooler is fine).
- `SESSION_SECRET` = 32+ random characters (`openssl rand -hex 32`).

```bash
npm run user:create -- you@yourdomain.com "a long password" "Chase"   # prints your LIVE business id
npm run db:seed-demo     # optional: labeled synthetic DEMO data set
npm run dev              # http://localhost:3000
```

Put the printed business id in `LIVE_BUSINESS_ID` (used by the Stripe webhook and the scheduled sync).

Checks: `npm run typecheck`, `npm test` (the database tests need `DATABASE_ADMIN_URL` pointing at a Postgres where they may create and drop a temporary `tam_test_*` database), `npm run build`.

## 2. Bring in real data

Open **Data → Import CSV**, pick the export, map columns, preview, import. Re-importing is safe. Start with the order in [SOURCES.md](SOURCES.md): Meta ads daily → Meta Instant Form leads → applications → outcomes → Calendly → Stripe. API connectors switch on when their credentials are in the server environment; the Data page shows each one as *Awaiting setup* until then.

## 3. Deploy privately (needs your approval — may involve paid plans)

Nothing has been deployed or configured on any paid service. When you approve:

1. **Supabase**: create a project (free tier is enough to start). Run `npm run db:migrate` with `DATABASE_ADMIN_URL` set to its connection string, then create `dash_login` as above.
2. **Vercel**: import the GitHub repo, set the environment variables from `.env.example` (Production only), deploy. Bookmark the URL.
3. Keep it private: the app requires login on every page, sends `noindex`, blocks framing. Optionally also turn on Vercel Deployment Protection.
4. **Scheduled refresh**: `vercel.json` runs `/api/cron/sync` daily at 13:17 UTC (5:17 AM Pacific standard time) with `Authorization: Bearer $CRON_SECRET`. Vercel's free plan allows daily cron jobs; more frequent refreshes need a paid plan or an external scheduler calling the same URL.
5. **Stripe webhook** (optional, near-real-time): Stripe Dashboard → Developers → Webhooks → endpoint `https://YOUR-URL/api/webhooks/stripe`, events `charge.succeeded`, `charge.failed`, `charge.refunded`, `charge.dispute.created`, `charge.dispute.closed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.payment_failed`. Put the signing secret in `STRIPE_WEBHOOK_SECRET`.

Manual backfill for any connector: `npm run sync -- stripe 2026-01-01 2026-12-09` (or `all`).
