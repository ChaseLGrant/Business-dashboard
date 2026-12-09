# The Athlete Market — private growth dashboard

One private URL for **The Athlete Market Overview**, **All-In Placement** and **Recruiting Insider Plus**:
cash collected, which channels brought paying customers, where people dropped out, and what needs attention today.

- Next.js 16 + TypeScript, Postgres (Supabase-compatible) with row-level security per business, Vercel-ready.
- Live mode shows **only imported or synced records**. A source with no data says **Not connected**. Nothing is estimated or invented.
- A separate, clearly labeled **DEMO** data set (synthetic) lets you click around before your real data is in. It never mixes with live data.

| Doc | What it covers |
|---|---|
| [docs/SETUP.md](docs/SETUP.md) | Run it locally, create your login, deploy privately (Supabase + Vercel) |
| [docs/SOURCES.md](docs/SOURCES.md) | Source → decision path for every source: account/export, fields, connection, refresh, fallback, integration status |
| [docs/DATA_DICTIONARY.md](docs/DATA_DICTIONARY.md) | Every metric formula, date basis and fact table; every CSV template column (generated from code) |
| [docs/ACCEPTANCE.md](docs/ACCEPTANCE.md) | The six acceptance cases and their test results |
| [templates/](templates) | One CSV template per import |

```
app/            pages (Overview, Placement, Plus, Acquisition, Meta, Pipeline, Money, Decisions, Records, Data, Links, Settings)
lib/metrics/    metric engine (cash, customers, attribution, subscriptions/MRR, funnel, placement, acquisition, decisions)
lib/import/     CSV/API import kinds, column mapping, idempotent upserts, identity matching
lib/connectors/ Meta, Stripe, Calendly, GA4, Search Console, MailerLite, Telegram API clients (awaiting credentials)
db/migrations/  schema + security (RLS)
tests/          acceptance cases + import/idempotency/RLS tests against a real Postgres
```
