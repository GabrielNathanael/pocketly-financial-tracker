<p align="center">
  <img src="public/favicon/android-chrome-512x512.png" alt="Pocketly Logo" width="120" style="border-radius: 24px;" />
</p>

<h1 align="center">Pocketly — Multi-Currency Personal Finance Tracker</h1>

<p align="center">
  <strong>A privacy-first personal finance app built with Next.js and Supabase for multi-currency ledgers, budgeting, investments, net worth, recurring bills, split bills, receipt OCR, and auditable financial workflows.</strong>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Next.js-16.3-black?style=flat-square&logo=next.js" alt="Next.js" />
  <img src="https://img.shields.io/badge/React-19.2-61DAFB?style=flat-square&logo=react" alt="React" />
  <img src="https://img.shields.io/badge/TypeScript-5-blue?style=flat-square&logo=typescript" alt="TypeScript" />
  <img src="https://img.shields.io/badge/TailwindCSS-4.0-38B2AC?style=flat-square&logo=tailwind-css" alt="Tailwind CSS" />
  <img src="https://img.shields.io/badge/Supabase-PostgreSQL-3ECF8E?style=flat-square&logo=supabase" alt="Supabase" />
  <img src="https://img.shields.io/badge/License-MIT-green?style=flat-square" alt="License" />
</p>

---

## Overview

**Pocketly** is an end-to-end personal finance companion for managing cash and non-cash accounts, multi-currency transactions, budgets, debts, savings goals, recurring obligations, investments, and net worth in one place.

The app uses **Next.js 16 App Router + Server Actions**, **Supabase (PostgreSQL, Auth, RLS, triggers, Storage)**, and **Tailwind CSS 4**, with domain logic for currency conversion, cached market pricing, receipt OCR, split-bill calculations, and auditability.

## Key Features

### Accounts, transactions, and transfers
- **Multi-wallet accounts:** bank, cash, e-wallet, credit card, and investment accounts (IDR/USD/SGD support)
- **Transaction ledger:** income/expense tracking with categories, tags, itemized breakdowns, filters, detail views, and per-transaction audit history
- **Smart tags:** cross-category grouping with per-tag analytics (category/trend breakdown, per-currency totals), automatic tag rules (merchant/category/account/type), quick rule after editing, multi-tag AND/OR filters, multi-category OR filter, rename/merge/legacy backfill, clickable tag chips, and tags included in CSV/PDF exports
- **Bulk transaction actions:** select transactions to see a live per-currency total, then add/remove tags, move category, or delete — every action goes through a confirmation dialog with preview and balance guards
- **Transfers:** inter-account transfers with exchange-rate handling, optional fees, and balance/accounting safeguards
- **Balance tools:** current balance tracking, reconciliation/adjustment flows, and account mutation history

### Budgeting, categories, and insights
- **Categories:** default/system categories, category management, and canonicalization/dedupe logic
- **Budgets:** monthly/category budgets with actuals, carryover behavior, and budget history
- **Reports & analytics:** cashflow and breakdown views with charts, filters, and export/report outputs
- **Tools (Utilities):** need-based spending analysis (saved user-defined transaction groups with per-transaction/item exclusions) and purchase-interval analysis (keyword-based item purchase gaps with autocomplete), plus 34 on-demand tools grouped by job — data analyses that read your ledger (need-based spending, purchase-interval, safe-to-spend with item price test, emergency fund, unit-price tracker, small-spend leak, spending patterns, cashflow forecast, payday pattern, yearly bills, fixed-cost ratio, age of money, 50/30/20 check, spending-cut and round-up savings simulators), quick calculators with instant manual math (currency converter, bill/percentage/unit-price, salary, freelance-rate, UMKM tax, electricity, HPP calculators), planners/simulators for scenarios and forward planning (loan, investment, inflation, credit-card minimum, rent-vs-buy, rental-compare, vehicle-cost, retirement, wishlist with DB-persisted items plus a saved monthly-saving/planning-currency assumption — migration 053), and data-health checks (transaction completeness, auto-tag candidates, text-variant unification — e.g. `deterjen` → `detergen` or `sabun cuci piring` → `Mama Lemon` — across clean descriptions and/or item names with per-transaction preview and exclude before applying). The Utilities home is a static launcher with uniform cards and a client-side search over tool titles/descriptions — tools fetch ledger data only on their own route when the user runs the analysis, aggregated per currency. Planning calculators (investment, rent-vs-buy, rental-compare, retirement, HPP) save named scenarios in the DB (`utilities_scenarios`, migration 054) via a shared ScenarioBar; the electricity tool persists its appliance list + tariff (`electricity_items`/`electricity_settings`, migration 054); 50/30/20 bucket assignments live on `categories.bucket` (migrations 054–055); stable calculator profiles/preferences autosave on-device (localStorage), while ledger analyses stay ephemeral and recompute on each Analyze click
- **Global audit log:** filterable activity trail across modules plus transaction-level audit views

### Debts, goals, and recurring obligations
- **Debts & receivables:** obligation contracts with optional installment schedules (reducing-balance interest, upfront fees, weekly/biweekly/monthly presets or a custom every-N-days/weeks/months interval; "no schedule" debts may have no due date at all), FIFO payment allocation split into principal/interest/fee, per-counterparty balances, receivables aging, payoff simulation, write-offs, per-installment rescheduling, and linked ledger effects (due-center driven by the next unpaid installment)
- **Savings goals:** targets, progress tracking, deposits/withdrawals, goal-linked transactions, a goal/challenge mode at creation (savings challenges use named schedule patterns — 52-week climb/reverse, daily-365, fixed weekly, or a custom linear weekly/daily schedule — with target and deadline derived from the pattern; preset amounts are currency-aware), and live pace previews for regular goals (monthly/weekly/daily, with an optional planning return assumption)
- **Recurring transactions:** schedules (daily/weekly/monthly/quarterly/annual), due handling, manual processing, and payment history
- **Due center:** consolidated view of upcoming/overdue recurring items, debts, and goal-related due items

### Investments and net worth
- **Portfolio tracking:** stock, crypto, and ETF holdings/trades with settlement currencies, fees/cost basis, and holding synchronization
- **Market-aware valuation:** cached asset prices and forex rates with market-vs-cost fallback where pricing is unavailable
- **Net worth:** canonical net-worth computation, asset/liability breakdowns, and historical snapshots
- **Background refresh:** cron/maintenance flows for forex rates, asset prices, recurring catch-up, and net-worth snapshots

### Split bill and receipt OCR
- **Split bill module:** create/manage drafts and balanced bills, participants/contacts/avatars, items and assignments, charges (tax/service/discount/other; percent charges applied after discounts with tax including service charge, fixed charges use printed nominal amounts), item discounts (fixed/percent), proportional/equal split modes, history/detail flows. Each item can use the regular per-person quantity assignment or the separate **Berbagi item ini** mode (checkbox participant list, total qty shared among selected participants, minor-unit remainder prioritized to “me” when included)
- **Receipt scanning:** Gemini-backed receipt extraction for transaction drafts and structured split-bill drafts (merchant/date/currency/items/charges/totals normalization), with an optional client-side crop step (drag/resize box over the photo, runs in the browser) before sending, available in Quick Add, the transaction form, and per-photo in split bill. Transaction scans also read per-item discounts and bill-level charges (tax/service/global discount/other — printed nominal always wins as fixed, percent only when no nominal is printed), computed sequentially after item discounts like split bill and persisted as a `[Charges: ...]` tag in the transaction description (no schema change), editable in the form and shown per line on the transaction detail page
- **Text-to-draft:** describe a transaction in a free-form sentence in Quick Add (icon-only MessageSquareText button in the amount-card icon row beside the scan button, opening a separate BottomSheet with a tall textarea — not inline in the sheet) and Gemini parses it into an editable draft (type/amount/account/category/description/date/tags/memo/items). A deterministic server resolver matches account/category names to the user's own rows, derives currency from the account (explicit Rp/$/SGD/unit evidence in the sentence only), and flags fields needing review with icon-only warning/guess marks that clear on manual edit. Never auto-saves — saving stays with the existing `createTransaction` path; transfers are out of scope for the sentence parser. **Bulk add:** the same parser accepts multi-line text (one transaction per line; blank-line segmentation cues) and lands in a reviewable draft queue shared with manual entry (ghost header chip "Beberapa entri" → "Entri (n)"; "Tambah entri" queues the current form). The in-sheet deck view shows one focused entry at a time with its full details, per-entry warning/guess marks, and edit-via-form; saving runs `bulkCreateTransactions`, which executes each item through the same `createTransaction` guards in list order and reports per-item results (failures stay in the queue)
- **Record your share:** record or sync the user's portion into transactions with linkage-aware behavior

### Experience and privacy
- **PWA:** installable standalone experience (manifest, icons, mobile-first UI)
- **i18n:** Indonesian and English language support
- **Privacy mode:** mask sensitive currency values in the UI when enabled with the eye icon
- **Quick actions:** quick-add flows, pinned templates, global search/navigation aids, and in-app guide/settings

## Tech Stack

| Layer | Technologies |
| --- | --- |
| **Framework** | Next.js 16.3 (App Router, Server Actions, Route Handlers) |
| **UI** | React 19.2, Tailwind CSS 4, Radix UI, Lucide React, cmdk, sonner, Recharts |
| **Language** | TypeScript 5 (strict) |
| **Backend** | Supabase (PostgreSQL, Auth, RLS, triggers/functions, Storage) |
| **Validation** | Zod 4 |
| **OCR / AI** | Gemini Vision scan flows (`src/lib/ocr/*`, scan actions), no Tesseract fallback; scan failures show retry-later error |
| **Exports / docs** | jsPDF, jspdf-autotable, html2canvas, JSZip, CSV export |
| **Utilities** | date-fns, DiceBear avatars, Vercel Analytics |

## Project Structure

```text
pocketly/
├─ public/                       # Static assets (logos, icons, etc.)
├─ src/
│  ├─ actions/                   # Server Actions (domain queries/mutations)
│  ├─ app/                       # App Router routes, layouts, loading UI, API routes
│  │  ├─ (auth)/                 # Login/register routes
│  │  ├─ (main)/                 # Authenticated app routes (dashboard, accounts, transactions, split-bill, net-worth, etc.)
│  │  └─ api/cron/              # Scheduled/maintenance route handlers
│  ├─ components/                # Feature UI modules, layout, shared ui primitives, pwa
│  ├─ lib/                       # Supabase clients, i18n, utils, validations, net-worth, OCR, recurring, storage, context
│  ├─ types/                     # DB and domain types
│  └─ proxy.ts                   # Request proxy -> session/auth middleware helper
├─ supabase/
│  ├─ migrations/                # Ordered SQL migrations (001..043)
│  └─ functions/                 # Edge Functions (e.g. fetch-exchange-rate)
├─ architecture.md               # Architecture overview
├─ agents.md                     # Repository/agent contributor guidance
└─ package.json
```

> For deeper implementation details (routing, actions, domain flows, schema evolution, cron/OCR/net-worth behavior), see [`architecture.md`](architecture.md).

## Getting Started

### Prerequisites
- **Node.js** `>= 18.18.0`
- **npm** (or pnpm/yarn)
- A **Supabase** project

### 1. Clone and install
```bash
git clone <your-repo-url>
cd pocketly
npm install
```

### 2. Configure environment variables
Create `.env.local` in the project root:

```env
# Supabase
NEXT_PUBLIC_SUPABASE_URL=https://your-project-id.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-anon-or-publishable-key

# Server-only / privileged operations (admin client, cron, maintenance)
SUPABASE_SECRET_KEY=your-service-role-or-secret-key
# or legacy name used by some code paths:
# SUPABASE_SERVICE_ROLE_KEY=your-service-role-key

# Receipt / split-bill OCR (Gemini)
GEMINI_API_KEY=your-gemini-api-key

# Cron protection (recommended in deployed environments)
CRON_SECRET=your-cron-secret
```

> Notes:
> - Some OCR/config features depend on Gemini credentials; scanning behavior and limits depend on provider availability.
> - `SUPABASE_SECRET_KEY` / `SUPABASE_SERVICE_ROLE_KEY` is required for admin/cron operations (e.g. price/rate refresh, snapshots, recurring catch-up).

### 3. Apply database migrations
Run the SQL files in `supabase/migrations/` **in numeric order** against your Supabase/Postgres database.

Current migration range: **`001_initial_schema.sql` through `043_split_bill_item_share_mode.sql`** (`038` adds the `get_distinct_user_tags()` RPC used by `getAllUserTags()`; `039` adds `get_budget_actuals()` + `get_latest_prior_budgets()` DB-side aggregates for budget actuals/carryover; `040` adds the unified DB-paginated `get_account_mutations()` RPC; `043` adds split-bill per-item share mode).

Key milestones include:
- `001`–`005`: core schema, multi-currency/budget updates, audit triggers/fixes
- `006`–`011`: recurring transactions, savings goals/deposits, tags, investments (stocks), pinned templates
- `012`–`019`: crypto/ETF support, fee/settlement/linkage fields, ledger precision and balance/audit fixes
- `020`–`023`: net worth snapshots, asset prices, transfer guards, settlement currency
- `024`–`027`: split bill domain (tables/RLS/storage), avatars/items enrichments, transaction items, split-bill discount modes
- `043`: split-bill per-item share mode (`distribution_mode` + share participants)
- `028`–`030`: category color removal, split-bill manual draft key, automatic tag rules table (`tag_rules` + RLS + audit)

### 4. Run the app
```bash
npm run dev
```
Open [http://localhost:3000](http://localhost:3000).

## Scripts

```bash
npm run dev    # Start development server
npm run build  # Production build
npm run start  # Start production server
npm run lint   # Run ESLint
```

## Background jobs (cron)

The app includes route handlers for scheduled maintenance:
- `/api/cron/daily`: refreshes forex rates and asset prices, performs recurring auto-processing catch-up, and writes net-worth snapshots
- `/api/cron/recurring`: performs recurring auto-processing catch-up

`vercel.json` schedules `/api/cron/daily` (`0 17 * * *` UTC, region `sin1`). Protect cron endpoints with `CRON_SECRET` and configure required server-side Supabase credentials in deployed environments.

## PWA install

Pocketly ships as a PWA (manifest + standalone experience):

- **iOS (Safari):** Share → Add to Home Screen
- **Android (Chrome):** Menu → Install app / Add to Home screen
- **Desktop:** Browser install prompt/menu (when supported)

## Notes

- This is an actively evolving codebase; feature behavior is defined by the current implementation in `src/`, `supabase/`, and migrations.
- Financial operations are protected by a combination of app-level guards and database RLS/triggers—preserve these invariants when modifying flows.
- See [`architecture.md`](architecture.md) and [`agents.md`](agents.md) for contributor/agent guidance and system details.

## License

This project is open-sourced under the [MIT License](LICENSE).

Copyright &copy; 2026 [Gabriel Nathanael](https://github.com/GabrielNathanael).
