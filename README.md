<p align="center">
  <img src="public/favicon/android-chrome-512x512.png" alt="Pocketly Logo" width="120" />
</p>

<h1 align="center">Pocketly — Multi-Currency Personal Finance Tracker</h1>

<p align="center">
  <strong>
    A privacy-first personal finance app for multi-currency ledgers, budgeting,
    investments, net worth, recurring bills, split bills, and receipt scanning.
  </strong>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Next.js-16-black?style=flat-square&logo=next.js" alt="Next.js 16" />
  <img src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-5-blue?style=flat-square&logo=typescript" alt="TypeScript 5" />
  <img src="https://img.shields.io/badge/Tailwind_CSS-4-38B2AC?style=flat-square&logo=tailwind-css" alt="Tailwind CSS 4" />
  <img src="https://img.shields.io/badge/Supabase-PostgreSQL-3ECF8E?style=flat-square&logo=supabase" alt="Supabase" />
  <img src="https://img.shields.io/badge/License-MIT-green?style=flat-square" alt="License MIT" />
</p>

---

## Table of Contents

- [Overview](#overview)
- [Features](#features)
- [Tech Stack](#tech-stack)
- [Project Structure](#project-structure)
- [Getting Started](#getting-started)
- [Scripts](#scripts)
- [Background Jobs (Cron)](#background-jobs-cron)
- [PWA Install](#pwa-install)
- [Documentation](#documentation)
- [License](#license)

## Overview

**Pocketly** is an end-to-end personal finance companion for managing cash and
non-cash accounts, multi-currency transactions, budgets, debts, savings goals,
recurring obligations, investments, and net worth in one place.

It is built with **Next.js 16 (App Router + Server Actions)**,
**Supabase (PostgreSQL, Auth, RLS, triggers, Storage)**, and **Tailwind CSS 4**,
with shared domain logic for currency conversion, cached market pricing,
Gemini-backed receipt OCR, split-bill calculations, and a full audit trail.

## Features

### Core ledger

- **Multi-wallet accounts** — bank, cash, e-wallet, credit card, and investment
  accounts, with multi-currency support (IDR/USD/SGD and beyond).
- **Transaction ledger** — income/expense tracking with categories, tags,
  itemized breakdowns, filters, detail views, and per-transaction audit history.
  An expense or income can be split across multiple accounts (**split payment**, migration
  056): it still counts as a single transaction, while each account's history
  and balance reflect only its own leg.
- **Smart tags** — cross-category grouping with per-tag analytics (per-currency
  totals, category/trend breakdowns), automatic tag rules
  (merchant/category/account/type) applied on create, multi-tag AND/OR filters,
  rename/merge/backfill, clickable tag chips, and tags included in exports.
- **Bulk actions** — select transactions to see a live per-currency total, then
  add/remove tags, move category, or delete. Every action goes through a
  confirmation dialog with preview and balance guards.
- **Transfers** — inter-account transfers with exchange-rate snapshots,
  optional fees, and balance safeguards.
- **Balance tools** — current balance tracking, reconciliation/adjustment
  flows, and a unified account mutation history.

### Budgets, categories, and reports

- **Categories** — default/system categories, full management,
  canonicalization/dedupe logic, and 50/30/20 bucket assignments.
- **Budgets** — monthly/category budgets with DB-side actuals, carryover
  behavior, and budget history.
- **Reports & analytics** — cashflow and breakdown views with charts, filters,
  and export/report outputs.

### Debts, goals, and recurring obligations

- **Debts & receivables** — obligation contracts with optional installment
  schedules (reducing-balance interest, upfront fees, preset or custom
  every-N interval, or no schedule at all). Payments are allocated FIFO across
  interest, fees, and principal, with per-counterparty balances, receivables
  aging, payoff simulation, write-offs, and per-installment rescheduling.
- **Savings goals** — targets, progress tracking, deposits/withdrawals, and
  goal-linked transactions. Creation supports a goal/challenge mode: savings
  challenges use named schedule patterns (52-week climb/reverse, daily-365,
  fixed weekly, or a custom linear schedule) with derived target and deadline.
- **Recurring transactions** — daily/weekly/monthly/quarterly/annual schedules,
  due handling, manual processing, and payment history.
- **Due center** — one consolidated view of upcoming/overdue recurring items,
  debt installments, and goal-related due items.

### Investments and net worth

- **Portfolio tracking** — stock, crypto, and ETF holdings/trades with
  settlement currencies, fees, cost basis, and holding synchronization.
- **Market-aware valuation** — cached asset prices and forex rates, with
  market-vs-cost fallback where pricing is unavailable.
- **Net worth** — canonical IDR net-worth computation, asset/liability
  breakdowns, and historical snapshots.
- **Background refresh** — cron flows keep forex rates, asset prices, recurring
  catch-up, and net-worth snapshots up to date.

### Split bill

- Drafts and balanced bills, participants/contacts/avatars, items and
  assignments, and full history/detail flows.
- Charges (tax/service/discount/other): percent charges apply sequentially
  after discounts, fixed charges use their printed nominal amounts. Per-item
  discounts support fixed and percent modes.
- Each item uses either the regular per-person quantity assignment or the
  separate **Berbagi item ini** mode, where the total quantity is shared among
  selected participants.
- **Record your share** — record or sync your portion into transactions with
  linkage-aware behavior.

### Receipt scanning (OCR) and text-to-draft

- **Receipt scan** — Gemini-backed extraction for transaction drafts and
  structured split-bill drafts (merchant, date, currency, items, charges,
  totals). Transaction scans also read per-item discounts and bill-level
  charges, persisted as a `[Charges: ...]` tag in the description.
- **Crop before scan** — optional client-side crop (drag/resize over the
  photo, runs in the browser) in Quick Add, the transaction form, and per
  photo in split bill.
- **Text-to-draft** — describe a transaction in a free-form sentence in
  Quick Add and Gemini parses it into an editable draft. A deterministic
  resolver matches your own accounts/categories, derives currency from the
  account, and flags fields needing review. It never auto-saves.
  **Bulk mode** accepts one transaction per line and queues drafts for
  in-sheet review before creating them one by one through the normal guards.

### Utilities (36 tools)

The Utilities home is a static launcher with client-side search — tools fetch
ledger data only on their own route, when you run the analysis, aggregated per
currency. Quick calculators are pure client-side math.

| Group | Tools |
| --- | --- |
| **Ledger analyses** | Need-based spending, purchase-interval, safe-to-spend (with item price test), emergency fund, unit-price tracker, micro-spending leaks, spending patterns, cashflow forecast, payday pattern, yearly bills, fixed-cost ratio, age of money, 50/30/20 budget ratio |
| **Quick calculators** | Currency converter, bill discount, percentage, unit price, salary, freelance rate, UMKM tax, electricity cost, HPP |
| **Planners & simulators** | Loan, investment, inflation, credit-card minimum, rent-vs-buy, rental compare, vehicle cost, retirement, spending-cut, round-up savings, wishlist |
| **Data health** | Transaction completeness, auto-tag candidates, and text-variant unification (e.g. `deterjen` → `detergen`) across descriptions and/or item names, with per-transaction preview and exclude before applying |

Persistence: wishlist items, named planning scenarios, and the electricity
appliance profile are stored in the database (migrations 053–054); calculator
profiles/preferences autosave on-device; ledger analyses stay ephemeral.

### Experience and privacy

- **Audit log** — a filterable global activity trail across modules, plus
  per-transaction history views.
- **PWA** — installable standalone experience (manifest, icons, mobile-first UI).
- **i18n** — Indonesian and English language support.
- **Privacy mode** — mask sensitive currency values in the UI with the eye icon.
- **Quick actions** — quick-add flows, pinned templates, global search, and an
  in-app guide/settings.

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
│  ├─ migrations/                 # Ordered SQL migrations (001..056)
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
Supabase/Postgres database. Current range: **`001` through `056`**.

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
| `GET /api/cron/daily` | `0 17 * * *` UTC (`vercel.json`, region `sin1`) | Refresh forex rates and asset prices, recurring auto-processing catch-up, net-worth snapshots |
| `GET /api/cron/recurring` | Manual/external scheduler | Recurring auto-processing catch-up only |

Protect cron endpoints with `CRON_SECRET` and configure the required
server-side Supabase credentials in deployed environments.

## PWA Install

Pocketly ships as a PWA (manifest + standalone experience):

- **iOS (Safari):** Share → Add to Home Screen
- **Android (Chrome):** Menu → Install app / Add to Home screen
- **Desktop:** Browser install prompt/menu (when supported)

## Documentation

- [`architecture.md`](architecture.md) — layers, routes, data flows, schema
  evolution, and cron/OCR/net-worth behavior.
- [`AGENTS.md`](AGENTS.md) — repository conventions and domain gotchas for
  contributors and AI agents.

> Feature behavior is defined by the current implementation in `src/`,
> `supabase/`, and the migrations. Financial operations are protected by
> app-level guards plus database RLS/triggers — preserve these invariants
> when modifying flows.

## License

This project is open-sourced under the [MIT License](LICENSE).

Copyright &copy; 2026 [Gabriel Nathanael](https://github.com/GabrielNathanael).
