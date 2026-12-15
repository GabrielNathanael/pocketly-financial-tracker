# Pocketly Development Guide

Everything you need to run, build, and understand Pocketly locally. For the
product overview, see the [README](README.md). For repository conventions
and domain gotchas, see [AGENTS.md](AGENTS.md).

## Tech Stack

| Layer | Technologies |
| --- | --- |
| **Framework** | Next.js 16 (App Router, Server Actions, Route Handlers) |
| **UI** | React 19, Tailwind CSS 4, Radix UI, Lucide React, cmdk, sonner, Recharts |
| **Language** | TypeScript 5 (strict) |
| **Backend** | Supabase (PostgreSQL, Auth, RLS, triggers/functions, Storage) |
| **Validation** | Zod 4 |
| **OCR / AI** | Gemini Vision scan flows (`src/lib/ocr/*`, scan actions); no Tesseract fallback — failures show a retry-later message |
| **Exports** | jsPDF, jspdf-autotable, html2canvas, JSZip, CSV export |
| **Backup import** | JSON backups from Settings restore into an empty account (id remapping, split legs, balance reconciliation) |
| **Utilities** | date-fns, DiceBear avatars, Vercel Analytics |

## Project Structure

```text
pocketly/
├─ public/                        # Static assets (logos, icons, etc.)
├─ src/
│  ├─ actions/                    # Server Actions (domain queries/mutations)
│  ├─ app/                        # App Router routes, layouts, loading UI, API routes
│  │  ├─ (auth)/                  # Login/register routes
│  │  ├─ (main)/                  # Authenticated app (dashboard, accounts,
│  │  │                           #   transactions, split-bill, net-worth, ...)
│  │  └─ api/cron/                # Scheduled/maintenance route handlers
│  ├─ components/                 # Feature UI modules, layout, shared ui/, pwa/
│  ├─ lib/                        # Supabase clients, i18n, utils, validations,
│  │                              #   net-worth, OCR, recurring, storage, context
│  ├─ types/                      # DB and domain types
│  └─ proxy.ts                    # Request proxy -> session/auth middleware helper
├─ supabase/
│  ├─ migrations/                 # Ordered SQL migrations (001..058)
│  └─ functions/                  # Edge Functions (e.g. fetch-exchange-rate)
├─ tests/                         # Node-based unit tests (description tags, audit diff)
├─ architecture.md                # Architecture overview
├─ AGENTS.md                      # Repository/agent contributor guidance
└─ package.json
```

## Getting Started

### Prerequisites

- **Node.js** 20.9 or later (required by Next.js 16)
- **npm** (or pnpm/yarn)
- A **Supabase** project

### 1. Clone and install

```bash
git clone https://github.com/GabrielNathanael/pocketly-financial-tracker.git
cd pocketly-financial-tracker
npm install
```

### 2. Configure environment variables

```bash
cp .env.example .env.local
```

| Variable | Required | Description |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Yes | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Yes* | Anon/publishable key (*or `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`) |
| `SUPABASE_SECRET_KEY` | Yes† | Server-only service-role key (†required for admin/cron operations; legacy alias `SUPABASE_SERVICE_ROLE_KEY`) |
| `GEMINI_API_KEY` | For OCR/AI | Receipt scanning, split-bill scan, and text-to-draft parsing |
| `NEXT_PUBLIC_LOGO_DEV_PUBLISHABLE_KEY` | Optional | Logo.dev CDN publishable key (investment account logos) |
| `CRON_SECRET` | Recommended | Bearer secret protecting the cron endpoints |

> Never expose `SUPABASE_SECRET_KEY`/`SUPABASE_SERVICE_ROLE_KEY` with a
> `NEXT_PUBLIC_` prefix — they bypass RLS.

### 3. Apply database migrations

Run the SQL files in `supabase/migrations/` **in numeric order** against your
Supabase/Postgres database. Current range: **`001` through `062`**.

| Range | Highlights |
| --- | --- |
| `001`–`005` | Core schema, multi-currency/budgets, audit triggers |
| `006`–`011` | Recurring, savings goals, tags, stock investments, pinned templates |
| `012`–`019` | Crypto/ETF support, fee/settlement/linkage fields, ledger precision |
| `020`–`023` | Net worth snapshots, asset prices, transfer guards, settlement currency |
| `024`–`030` | Split bill domain, transaction items, discount modes, tag rules |
| `031`–`037` | Multi-currency overhaul, security hardening, utilities needs, debt obligations redesign |
| `038`–`043` | Tag/budget/account-mutation RPCs, latest-only exchange-rate cache, debt schedule intervals, split-bill share mode |
| `044`–`047` | Savings-challenge config/preset, goal pause, recurring linkage on transactions |
| `048`–`051` | Debt promise-date removal, recurring anchor day, timezone manual/detected, stock holding uniqueness |
| `052`–`055` | Split-bill audit triggers, wishlist items, utilities storage (scenarios/electricity/buckets), category bucket exclusion |
| `056` | Split payment: `transaction_splits` legs per transaction (balances/recompute/account mutations now leg-driven; legacy rows backfilled with one leg each) |
| `057`–`058` | Audit legs snapshot on parent audit rows (+ managed-row guard inside the split update RPC), leg-aware `get_most_used_categories_by_account` |
| `059` | Web Push subscriptions (`push_subscriptions`) for the Due Center notification digest |
| `061` | Per-user UI language (`user_settings.language`) so server-side push copy follows the app language |
| `062` | Weekly income/expense push report dedupe (`push_subscriptions.last_weekly_report_on`) |

### 4. Run the app

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start the development server |
| `npm run build` | Production build |
| `npm run start` | Start the production server |
| `npm run lint` | Run ESLint |
| `npm run test:description` | Run description-tag parsing tests |
| `npm run test:audit-diff` | Run audit-diff tests |
| `npx tsc --noEmit` | Type-check without emitting |

## Background Jobs (Cron)

| Endpoint | Schedule | Description |
| --- | --- | --- |
| `GET /api/cron/daily` | `0 22 * * *` UTC = 05:00 WIB (`vercel.json`, region `sin1`) | Due Center push digest (isolated stage), refresh forex rates and asset prices, recurring auto-processing catch-up, net-worth snapshots |
| `GET /api/cron/weekly` | `0 12 * * *` UTC = 19:00 WIB (daily; Hobby allows one run per day) | Weekly income/expense push report, sent only on each user's local Monday |
| `GET /api/cron/recurring` | Manual/external scheduler | Recurring auto-processing catch-up only |

Protect cron endpoints with `CRON_SECRET` and configure the required
server-side Supabase credentials in deployed environments.

## Web Push notifications

The Due Center digest runs as an isolated stage of the Vercel cron
`/api/cron/daily` (05:00 WIB) and is also reachable through
`/api/cron/notifications`. It is sent only when a recurring bill, unpaid debt
installment, or in-progress savings goal is due (or due tomorrow).

The same sender with `?mode=weekly` sends a weekly income/expense recap per
currency (no cross-currency conversion). It is scheduled by the second Vercel
cron entry (`/api/cron/weekly`, daily at 12:00 UTC) and gated to each
user's local Monday inside the handler. Both GitHub workflows are manual test
triggers only. Both modes dedupe per user and local day
(`last_notified_on` / `last_weekly_report_on`). Copy follows
`user_settings.language` and falls back to English.

1. Generate keys: `npx web-push generate-vapid-keys`
2. Set `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (and optionally
   `VAPID_SUBJECT`) in Vercel and in your local `.env.local`.
3. Add `CRON_SECRET` as a repository secret so the workflow can authenticate.
4. Apply migration `059` (subscriptions are stored per device in
   `push_subscriptions`, with `last_notified_on` preventing duplicate daily
   digests; endpoints returning 404/410 are pruned automatically).
5. Notification icons are pre-rendered PNGs from the Pocky SVG:
   `node scripts/generate-push-icons.mjs`.

Users opt in from Settings → Security & Privacy → Push Notifications. The
service worker is registered in production builds only, and on iPhone the PWA
must be installed to the Home Screen before notifications can be enabled.

## Documentation

- [`architecture.md`](architecture.md) — layers, routes, data flows, schema
  evolution, and cron/OCR/net-worth behavior.
- [`AGENTS.md`](AGENTS.md) — repository conventions and domain gotchas for
  contributors and AI agents.

> Feature behavior is defined by the current implementation in `src/`,
> `supabase/`, and the migrations. Financial operations are protected by
> app-level guards plus database RLS/triggers — preserve these invariants
> when modifying flows.
