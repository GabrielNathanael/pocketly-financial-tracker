# Pocketly Architecture

This document describes the architecture of **Pocketly** as implemented in this repository: application layers, modules, data flows, database evolution, and operational/runtime concerns.

## 1. Product scope

Pocketly is a multi-currency personal finance application built with **Next.js (App Router)** and **Supabase (PostgreSQL/Auth/Storage)**. Core domains include:

- Accounts/wallets, balances, transfers, and account mutation history
- Transactions (income/expense), tags, itemized receipts, audit history
- Categories and budgets (monthly actuals/carryover/history)
- Debts/receivables and payments
- Savings goals and deposits/withdrawals
- Recurring transactions and due processing
- Investments: stocks, crypto, ETF holdings/trades and cash/fee flows
- Net worth computation, asset pricing, forex rates, and snapshots
- Split bill (draft/balanced flows, participants/items/charges/assignments, receipt scan, record/sync own portion)
- Reports/exports and analytics
- Global audit trail plus per-transaction change history
- PWA/mobile-first UX with i18n (ID/EN), privacy mode, pinned quick-add templates

## 2. Tech stack and runtime

| Layer | Technologies / notes |
| --- | --- |
| Framework | Next.js 16 App Router, React 19, Server Components + Client Components, Server Actions |
| Language | TypeScript 5 (`strict: true`) |
| Styling/UI | Tailwind CSS 4, Radix UI primitives, Lucide icons, `cmdk`, `sonner`, `recharts` |
| Backend/data | Supabase PostgreSQL, Auth, RLS, triggers/functions, Storage (split-bill images), Edge Function (forex) |
| Validation | Zod 4 schemas in `src/lib/validations/*` and domain validation in actions |
| OCR/AI | Gemini-based receipt extraction (`src/lib/ocr/gemini.ts`, scan actions/clients), text-to-draft parsing (`src/actions/transaction-text-parse.ts` + deterministic resolver in `src/lib/text-transaction/`), Pocky AI chat (`src/lib/pocky/ai/*`, `src/actions/pocky-chat.ts`: deterministic-first routing, bounded agent loop, read-only tools + tool search, model-selected action proposals, Gemini only for free-form turns), scan error normalization, no local OCR fallback |
| Export/reporting | `jspdf`, `jspdf-autotable`, `html2canvas`, `jszip`, CSV export action |
| Other | `date-fns`, DiceBear avatars, Vercel Analytics |

**Key config**
- `next.config.ts`: `devIndicators: false`, `experimental.serverActions.bodySizeLimit: "10mb"`
- `tsconfig.json`: strict, bundler resolution, alias `@/* -> ./src/*`, excludes `supabase/` from TS program
- `vercel.json`: region `sin1`, cron `GET /api/cron/daily` and `GET /api/cron/weekly` at `0 22 * * *` (UTC)

## 3. Repository structure (high level)

```text
src/
  actions/        # Server Actions: domain mutations/queries
  app/            # App Router routes, layouts, loading UI, API routes
  components/     # Feature UI modules + layout + ui primitives + pwa
  lib/            # Shared/domain logic: supabase, i18n, utils, validations, net-worth, ocr, recurring, storage, context
  types/          # Database and domain types (e.g. split-bill)
  proxy.ts        # Request entry -> session/auth middleware helper
supabase/
  migrations/     # Ordered SQL migrations (001..087)
  functions/      # Edge Functions (e.g. fetch-exchange-rate)
public/           # Static assets
```

## 4. Request lifecycle and auth

### 4.1 Edge/proxy + session refresh
- `src/proxy.ts` delegates to `updateSession` (`src/lib/supabase/middleware.ts`) for matched requests (excluding `_next/static`, `_next/image`, icons, and common static assets).
- `updateSession`:
  - Creates an SSR Supabase client bound to request/response cookies
  - Calls `supabase.auth.getUser()` to refresh/validate session
  - Redirects unauthenticated users from protected routes to `/login` (when Supabase env is configured)
  - Redirects authenticated users away from auth routes (`/login`, `/register`) to `/dashboard`
  - Preserves updated auth cookies in the response

### 4.2 App-level auth enforcement
- `src/app/(main)/layout.tsx` (server, `force-dynamic`) performs a server-side auth check and redirects unauthenticated users to `/login`.
- Selected pages also enforce auth/ownership as defense-in-depth (e.g. investments, due-center, split-bill routes).
- Public entry points include `/` (landing), `/privacy`, `/terms`, and `(auth)` routes as applicable.

### 4.3 Supabase client boundaries
- `src/lib/supabase/client.ts`: browser client (`createBrowserClient<Database>`)
- `src/lib/supabase/server.ts`: server client using Next cookies (`createServerClient<Database>`)
- `src/lib/supabase/admin.ts`: service-role client for privileged/background work (bypasses RLS; no session persistence)
- `src/lib/supabase/middleware.ts`: request-scoped session handling and route gating helper

## 5. App Router structure (`src/app`)

### 5.1 Root
- `layout.tsx`: root metadata/viewport/fonts, global providers (`ThemeProvider`, `TimezoneProvider`, `LanguageProvider`, `UndoProvider`), global UI (`Toaster`, `UndoSnackbar`, timezone/PWA/pinned sync helpers), analytics
- `manifest.ts`: PWA manifest (`standalone`, start URL `/dashboard`). Brand logo/icons source of truth is `public/favicon/` (`favicon.ico`, `favicon-16x16/32x32.png`, `apple-touch-icon.png`, `android-chrome-192x192/512x512.png`), referenced from root metadata instead of `src/app/icon*` file conventions; `/favicon.ico` is rewritten to `/favicon/favicon.ico` in `next.config.ts`. All icon/logo URLs carry `?v=2`: bump this suffix whenever the artwork changes, since browser favicon/PWA caches key off the URL
- `globals.css`: Celestial theme tokens (soft pastel light + night dark), aurora canvas wash, base styles, safe-area utilities, animations, tabular numerics, print styles
- `page.tsx`: public landing/demo preview

### 5.2 Route groups and major routes
- **`(auth)`**: `/login`, `/register` (redirects to login; registration disabled)
- **Public policy pages:** `/privacy` and `/terms` (top-level routes, linked from the landing footer and the Pocky consent card)
- **`(main)`** authenticated shell + feature routes:
  - `/dashboard`
  - `/transactions`, `/transactions/[id]`, `/transactions/[id]/history` (per-transaction change history)
  - `/accounts`, `/accounts/[id]`
  - `/categories`
  - `/budget`, `/budget/[categoryId]`
  - `/debts`, `/debts/[id]`, `/debts/[id]/history`
  - `/due-center` (links to per-item detail pages; sources: recurring, debt installments, savings goals, and credit card statements)
  - `/goals`, `/goals/[id]`, `/goals/[id]/history` (create form has a goal/challenge mode selector — savings challenge is a schedule pattern (named weekly/daily presets or custom linear schedule) stored in `savings_goals.challenge_config`, with target/deadline derived from the pattern; live pace preview with optional return assumption for regular goals, weekly/daily pace + challenge period progress, upcoming periods, and catch-up deposit shortcut in detail)
  - `/recurring`, `/recurring/[id]`, `/recurring/[id]/history` (detail and history on separate pages)
  - `/reports`
  - `/utilities` (static grouped launcher — no per-tool queries on the home page; new-tool links use `prefetch={false}`) plus tool routes, all `force-dynamic` server pages rendering client views under `src/components/utilities/tools/`:
    - `/utilities/need-analysis`, `/utilities/purchase-interval` (need-based spending & purchase-interval utilities; need definitions & interval dismissals synced in DB tables `spending_needs`/`purchase_interval_dismissals` (migration 036), transactions fetched on demand)
    - Quick calculators (pure client math, no fetching): `/utilities/currency-converter` (fetches stored forex meta on its own route only, with a Settings-style icon refresh button via `fetchAndSaveForexRates`), `/discount-bill`, `/percentage-calculator`, `/unit-price-compare`, `/loan-simulator`, `/investment-simulator`, `/inflation-calculator`, `/salary-calculator`, `/rent-vs-buy`, `/vehicle-cost`, `/credit-card-minimum`, `/retirement-calculator`, `/freelance-rate`, `/umkm-tax`, `/electricity-cost`, `/hpp-calculator`, `/rental-compare`
    - Data analyses (fetch only on the tool's Analyze click via `getUtilityAnalysisTransactions`/`getAccounts`/recurring/debts reads in `src/actions/utilities-tools.ts`, bounded windows, per-currency aggregation): `/utilities/safe-to-spend` (incl. in-page item price test), `/emergency-fund`, `/price-tracker`, `/micro-spending`, `/spending-patterns`, `/cashflow-forecast`, `/payday-pattern`, `/yearly-bills`, `/fixed-cost-ratio`, `/age-of-money`, `/budget-ratio`
    - Planners/simulators: `/utilities/spending-cut-simulator`, `/roundup-savings`, `/wishlist` (wishlist items + monthly-saving/planning-currency settings persisted in DB tables `wishlist_items`/`wishlist_settings` (migration 053); each item carries its own currency and is converted to the planning currency for ranking/totals/estimates)
    - Data health: `/utilities/data-health`, `/tag-candidates` (deep-link to `/tags?tab=rules`), `/utilities/text-merge` (text-variant unification: preview + per-transaction exclude, then apply by id through `src/actions/text-merge.ts`; scans full history in pages server-side, amounts untouched)
    - Tool persistence (migrations 054–055): named scenarios in `utilities_scenarios` (payload validated per slug in `src/actions/utilities-scenarios.ts`; shared `ScenarioBar` in `src/components/utilities/scenario-bar.tsx`), electricity profile in `electricity_settings` + `electricity_items` (`src/actions/utilities-electricity.ts`), 50/30/20 assignments on `categories.bucket` (`src/actions/category-buckets.ts`), per-device calculator profiles/preferences via `usePersistentState` (`src/components/utilities/use-persistent-state.ts`); tag-candidates deep-links into `/tags?tab=rules` with keyword/tag prefill consumed by the rules form
  - `/tags` (`?tag=...` opens per-tag analytics; tabs for analytics, auto rules, management, bulk)
  - `/investments`
  - `/net-worth`
  - `/split-bill`, `/split-bill/[id]`, `/split-bill/history`
  - `/audit-log`
  - `/guide`
  - `/settings`
  - `/settings/import-mutation` (bank/e-wallet mutation CSV import: account + file → column mapping → preview with duplicate/transfer hints → import)

### 5.3 API routes (background/cron)
- `GET /api/cron/daily`: bearer-secret protected (when configured), `force-dynamic`, admin client; refreshes forex rates and asset prices, performs per-user timezone-aware recurring auto-processing catch-up (effective zone = manual Settings choice -> last detected device zone -> legacy column -> UTC; cron cannot read cookies), processes credit card statements (closing snapshots, FIFO payment allocation, interest/late fees on overdue statements; statement dates are calendar dates so the UTC cron day is used), and snapshots net worth per active user using a canonical UTC snapshot date
- `GET /api/cron/recurring`: recurring auto-processing catch-up only (overlaps recurring responsibility with daily cron; not scheduled in `vercel.json`)
- `GET /api/cron/weekly`: weekly income/expense push report. Scheduled daily next to the daily cron and gated inside the handler to each user's local Monday (`mode: "weekly"`, `weekdayOnlyMonday`)
- `GET /api/cron/notifications`: Due Center notification digest, manual/external trigger only (the manual GitHub workflows in `.github/workflows/` call it for testing)

### 5.4 UX/loading patterns
- Most main routes provide `loading.tsx` skeletons; some pages also use `Suspense` fallbacks (e.g. transactions/accounts/net-worth patterns). Utilities included: the home page sits in the `utilities/(home)` route group with its own skeleton (mirrors the launcher: uniform tool cards, no featured tools, + tool-group grids), so the utilities segment itself has no `loading.tsx` — each of the 36 tool sub-routes shows only its own skeleton, composed from shared blocks in `src/components/utilities/tool-skeletons.tsx` (ToolShell header, field grid, metric tiles with the view's exact responsive grid class, table/chart/list extras with matching min-widths; legacy single-card variants for need-analysis pockets list, purchase-interval item picker, and text-merge form). In-view inline skeletons in tools are interaction-only (Analyze/search/recents), never a second route-level skeleton.
- Split-bill routes include mode/state-aware loading and UI-state restoration (query params/cookies) to preserve draft/step flow

## 6. Server Actions layer (`src/actions`)

Server Actions are the primary mutation/query boundary. Common conventions:
- `"use server"` modules returning `{ success, ... }`, `{ data }`, `{ error }`, or domain-specific payloads
- Auth checks (`getUser`) and user-scoped queries/mutations
- Zod validation for many input schemas; domain guards for balances, currency consistency, ownership, and state transitions
- `revalidatePath(...)` across affected surfaces after mutations
- Timezone-aware date handling and multi-currency/forex-aware calculations where relevant

### 6.1 Module map (by responsibility)

| Module | Responsibility / key concerns |
| --- | --- |
| `auth.ts` | Login/logout/current user; registration disabled |
| `accounts.ts` | Account CRUD/default/adjust-balance; merged account mutation history (transactions + transfers) |
| `transactions.ts` | Transaction CRUD/filtering/sorting, tags/items JSONB, multi-tag AND/OR + multi-category OR filters, audit log reads, helper queries |
| `bulk-transactions.ts` | Bulk category update and bulk delete with non-negative balance simulation; `bulkCreateTransactions` executes queued drafts sequentially through `createTransaction` (same guards/tag rules per item) and returns per-item results |
| `tag-rules.ts` | Tag rule CRUD, preview/apply to historical transactions |
| `tag-analytics.ts` | Per-tag totals per currency, category/trend breakdown, recent transactions |
| `tag-manager.ts` | Rename/merge/remove tag across all transactions, legacy hashtag backfill |
| `bulk-tags.ts` | Bulk add/remove tags on selected transactions |
| `transfers.ts` | Inter-account transfers with fee/exchange snapshots and guards; card bill payments are transfers into the card |
| `credit-cards.ts` | Credit card read APIs: due-center items (oldest unpaid statement per card with minimum/due/limit) and per-card statement history with FIFO-allocated paid/remaining/status |
| `categories.ts` | Category CRUD, defaults seeding + dedupe/canonicalization (heal-on-anomaly against the rows just read; steady-state reads are a single select), system-category protection |
| `budgets.ts` | Period budgets, actuals, carryover/virtual budget cards, history |
| `debts.ts` | Debt/receivable obligations: schedule generation (reducing-balance interest/fees), FIFO payment allocation (interest→fee→principal), allocation-driven principal/status recompute, write-offs, per-installment reschedule, linked transactions |
| `goals.ts` | Savings goals CRUD and deposit/withdraw flows with ledger/account effects |
| `recurring.ts` | Recurring rule CRUD, manual processing, payment history; delegates execution to shared processor |
| `pinned.ts` | Pinned/quick transaction templates |
| `investments.ts` | Stock holdings/trades, lot/share model, holding sync, stamp duty/fee-aware cash effects |
| `crypto.ts` | Crypto holdings/trades, fees, holding sync, investment cash transfer |
| `etf.ts` | ETF holdings/trades (nominal DCA, percent sell), fee linkage, holding sync |
| `investment-assets.ts` | Generic investment assets (mutual fund, bond/SBN, deposit, gold, other): create/buy/top-up, sell/settle/income/revalue/rollover events, one-sheet edit (asset meta + event) and delete; class×event/field rules shared with `src/lib/investments/asset-math.ts` and Zod validations |
| `exchange-rate.ts` | Fetch/persist/read forex rates, net worth data/snapshots read APIs |
| `asset-prices.ts` | Trigger asset price refresh (admin client) and revalidation |
| `export.ts` | Backup JSON (raw rows per table, formatVersion + counts + manifest, paginated) and CSV reports (converted amounts, per-section files, CSV manifest, structured split legs); section/date filters, cached market valuation enrichment |
| `import-backup.ts` | Restores a JSON backup into an EMPTY account (empty-account gate, id remapping, FK-safe insert order, split legs reconciled against the auto-created default leg, final balance/debt reconciliation to the exported snapshot, compensating rollback on failure); pure helpers in `lib/import/backup-mapping.ts` |
| `import-backup.ts` | JSON backup restore into an empty account: id remapping, category reconciliation, transaction legs rewritten after parent insert, rollback on failure, balance/debt reconciliation |
| `bank-mutation-import.ts` | Bank/e-wallet mutation CSV import (migration 087): preview hints (`getMutationImportHints` — already-imported keys, probable duplicate transactions, existing-transfer counterparts) + `importMutationRows`, which re-checks duplicates server-side, then executes each confirmed line through `createTransaction`/`createTransfer` in date order and records a `mutation_import_refs` dedupe row per created record. Pure parsing lives in `src/lib/import/mutation-csv.ts` (delimiter/header detection per bank format, manual column-mapping fallback, ID/EN amount and date spellings, running-balance chain check, transfer-keyword hints). Cross-currency transfer lines are rejected (same-currency counterparties only) |
| `receipt-ai.ts` | Gemini receipt scan → transaction draft (`ParsedReceipt` incl. per-item discounts netted into line subtotals and bill-level tax/service/discount/other charges) |
| `transaction-text-parse.ts` | Free-form sentence(s) → Quick Add draft(s) (read-only; single + bulk variants, bulk segmentation via prompt cues with per-item `sourceText` fed to the shared resolver; Zod-validated model output resolved deterministically to the user's account/category IDs, currency from account/explicit textual evidence, per-field attention flags) |
| `split-bill-scan.ts` | Gemini receipt scan → structured split-bill draft (items/charges/totals) |
| `split-bills.ts` | Split-bill CRUD, contacts/images/storage, calculations, record/sync "my portion" transaction |
| `pocky-chat.ts` | Pocky AI orchestrator: auth/consent/rate-limit guards, deterministic-first replies, bounded agent loop (4 model requests in `ask`, 5 in `full`; parallel tools; tool search), turn state/steering/compaction, automatic memory extraction, conversation/memory persistence and management; `confirmPockyAction` writes a draft action only after explicit confirmation (safe actions may be auto-confirmed server-side by access mode `ask`/`full`), records undo receipts, and `undoPockyAction` reverses a confirmed action |
| `seed-demo.ts` | Demo-account reset/seeding helpers used by Settings (guarded to `demo@pocketly.app`; wipes and reseeds demo data) |

### 6.2 Cross-cutting domain rules
- **Ledger/balance safety:** non-negative balance guards on outflows, reversals, and trade/payment edits where applicable
- **Currency correctness:** account/transaction/debt/payment currency consistency checks; settlement currencies respected in investments/exports
- **System/operational categories:** special handling for categories such as `Discrepancy`, `Loan & Debt`, `Transfer Fee`, `Savings`, `Trading Fees` (generalized trading fee; legacy aliases `Stamp Duty` / `Bea Materai`), and investment fee categories
- **Compensation/consistency:** rollback/cleanup patterns in complex flows (trades, split-bill save/record, fee-linked rows)
- **Net worth/valuation:** canonical IDR aggregation using USD-base forex rates and cached asset prices; market-value fallback to cost basis when unavailable

## 7. UI/components architecture (`src/components`)

### 7.1 Organization
- **Feature domains:** `accounts`, `transactions`, `dashboard`, `debts`, `goals`, `investments`, `net-worth`, `reports`, `recurring`, `split-bill`, `budget`, `categories`, `audit`, `due-center`, `settings`
- **Cross-cutting:** `layout/` (shell, nav, quick add, search, theme/privacy/timezone sync), `pwa/`, `ui/` (shared primitives)

### 7.2 Patterns
- Feature UIs are predominantly client components receiving server-fetched/enriched props
- Local `useState` for interaction state; `useMemo/useCallback` for derived aggregates and expensive computations (analytics/charts/portfolio)
- Mutations via Server Actions with toast feedback and `router.refresh()`/callbacks
- Shared primitives: `Modal`, `BottomSheet`, `ConfirmDialog`, form inputs/selects/pickers, `NumberInput`+`NumberKeypad`, `Skeleton`, `EmptyState`, `DynamicIcon`, etc.
- Specialized flows: quick-add + OCR, split-bill editor/detail, investment portfolio analytics, reports/print/export

## 8. Shared/domain libraries (`src/lib`)

### 8.1 i18n
- `language-context.tsx`: client provider/hook (`id`/`en`, persisted in localStorage)
- `translations.ts` + `modules/*`: per-domain translation bundles (including split-bill, quick-add, due-center, etc.)

### 8.2 Utilities and validation
- `utils/currency.ts`: formatting, conversion (`ForexRatesMap`, USD-base), cross/natural FX helpers
- Date/timezone helpers, recurring date calculation, split-bill calculation utils, transaction item parsing/normalization, audit humanization, formatting helpers
- Split-bill item distribution is exclusive per item: `qty` mode uses `split_bill_item_assignments` (`share_quantity` per participant), while `share` mode (`split_bill_items.distribution_mode = 'share'`, migration 043) uses `split_bill_item_share_participants`; shared qty stays exact (`qty / participants`) and money is allocated to currency minor units with remainder priority to “me” when included, then participants in bill order
- Zod schemas in `validations/*` for accounts, transactions, transfers, budgets, debts, goals, recurring

### 8.3 Net worth & pricing
- `net-worth/compute.ts`: canonical IDR net worth from accounts, holdings (stock/crypto/ETF), generic investment assets (including `matured`, excluding only `closed`), debts, goals with market/cost valuation
- `net-worth/prices.ts`: collect symbols, fetch/cache prices (`asset_prices`) and read price map
- `net-worth/forex.ts`: admin forex fetch/persist/fallback and rate matrix reads
- `net-worth/snapshot.ts`: compute + upsert daily `net_worth_snapshots`

### 8.4 Recurring processing
- `recurring/process-due-recurring.ts`: processes a single due period for a rule (category/account/balance checks, inserts transaction, advances/deactivates schedule). Shared by actions and cron routes.

### 8.5 OCR / receipt scanning
- `ocr/gemini.ts`: Gemini Vision request/JSON parsing/repair helper (shared)
- `ocr/receipt-types.ts`: shared `ParsedReceipt`/item types for transaction receipt scan
- `ocr/receipt-gemini-client.ts`, `ocr/split-bill-scan-client.ts`: client-side scan helpers
- `ocr/scan-error.ts`: maps provider/runtime failures to user-safe messages (no Tesseract fallback; AI failure => retry later)
- Actions `receipt-ai.ts` and `split-bill-scan.ts` produce normalized draft structures for transaction and split-bill flows; transaction scan may return detected `currency`, split-bill scan returns/normalizes `currency`
- Transaction-scan charges (tax/service/discount/other, nominal printed → `fixed` even when the label shows a percent) reuse the split-bill sequential computation (`computeChargeAmounts` in `lib/utils/split-bill.ts` via `lib/utils/transaction-charges.ts`) and persist as a `[Charges: ...]` bracket tag in `transactions.description` — no schema change; parsed back by the transaction form/detail and stripped from clean descriptions like `[Items]`
- Optional client-side crop (`components/ui/receipt-crop-sheet.tsx` + `ocr/crop-image.ts`, canvas/EXIF-aware): shown from the preview step in Quick Add, Transaction Form, and per-photo in Split Bill scan. It is non-destructive until the photo is confirmed: the sheet always opens on the original photo and restores the last crop box (`initialBox`), so re-cropping never compounds compression. The applied cropped `File` replaces the pending photo before the existing resize/compress + AI call, so server actions are unchanged; Split Bill entries keep `originalFile`/`cropBox` and the applied file is also the photo uploaded to storage after a successful scan

### 8.6 Client storage and context
- `storage/*`: preferred currency, privacy mode, app-lock config, default-account cache (legacy), pinned templates (DB-first store synced from the `pinned_templates` table; in-memory cache only, no localStorage)
- `pocky/*`: Pocky presence preferences and closeness counters live in localStorage (`presence.ts`); the aggregate closeness counters also mirror to `user_mascot_stats` local-first (`sync.ts`) so cleared site data, a new device or removing the PWA never resets them
- `context/undo-context.tsx`: deferred delete with timed execution/undo

### 8.7 Multi-currency display standard (UI)

This standard prevents misleading conversions (e.g. historical transactions revalued with today's FX rate).

**Core rule:**
- **Live/snapshot values** (current balance, net worth today, current portfolio/debt/goal state): may use **latest FX rate** and show `Kurs per ...` / `as_of` when converted.
- **Historical values** (transactions, histories, audit logs, reports from past periods, tag analytics, split bills): must **NOT** use latest FX rate. Show **native amount (P1)** or **per-currency compact breakdown (P4)**. Do not show `≈` converted with latest rate.
- The user's **preferred display currency is a live-display preference**, not a reporting currency and not a filter. It must not rewrite historical amounts, select one currency from a mixed historical total, or make unlike currencies appear comparable.
- Period-over-period amount comparisons and rankings are valid only when both sides use the same currency. If currencies differ or either period contains multiple currencies, show native per-currency values and omit cross-period growth/insights that require a shared unit.
- If an FX conversion is unavailable, never label the unconverted native amount as the target currency or include it in a cross-currency sum. Keep the native amount explicitly labeled, or mark the aggregate unavailable/incomplete.

**Patterns:**
- **P1 Native only:** historical transaction amount, audit diffs, payment/deposit history, split-bill records, pinned transaction templates.
- **P2 Native primary + `≈` converted:** live/current entity where conversion helps (account balance, current debt remaining, current goal value). `≈` only when currency differs from preferred display; use latest rate + `as_of`.
- **P3 Aggregate display/preferred:** live aggregates (dashboard total liquid, net worth today, current portfolio totals). Show at most one `FxAsOfNote` per page for the same rate set, preferably beside the primary hero/summary; nested widgets must not repeat it.
- **P4 Per-currency compact:** historical mixed-currency aggregates (tag analytics, bulk transaction totals, historical multi-currency report totals). No cross-currency mixing with latest rate.
- **Historical dashboard/report cards:** monthly income/expense, budget limits and actuals, investment P&L/fees, and top-expense rankings stay grouped or ranked within native currency. A single-currency period may show its native unit.
- **P5 Transfer cross-currency:** show source sent, target received, fee, effective rate, and transfer rate snapshot (`exchange_rate_used`, `as_of/source`).
- **P6 FX/rate info:** settings FX rates show rate + `as_of/source`.
- **FX reads and freshness:** keep `exchange_rates` as a latest-only persisted cache (one row per `(base_currency, target_currency)`, migration 041) so page rendering does not call an external provider. Syncs upsert the provider's full USD-base bundle (the provider returns every currency in one response, so filtering applied to storage, not to the request); core readers still query only the required `target_currency` rows, and if no conversion is needed they do not query `exchange_rates` at all. Manual sync is throttled server-side (60s) and scheduled sync returns only the required-currency subset for net-worth snapshot `rates` embedding. Historical truth stays in per-record snapshots (`transfers.exchange_rate_used/as_of/source`, `net_worth_snapshots.rates`), never in `exchange_rates`. Show the shared as-of note only when a rendered value uses FX, and do not duplicate it in child sections.

**Privacy:** all user money values must respect privacy mode masking (`usePrivacyMode` + `maskCurrency`), including modals/details/history/audit/search; do not mask editable input fields. Print/export views may intentionally skip masking.

**Shared helpers:** `src/components/ui/money-display.tsx` (`MoneyValue`, `MoneyWithConversion`, `FxAsOfNote`), `src/lib/utils/currency.ts`, `src/lib/storage/privacy-mode.ts`, `src/lib/storage/preferred-currency.ts`.

### 8.8 Credit cards

A credit card is a liability account, not a wallet: `accounts.current_balance` may go negative (negative = outstanding debt), and every non-negative balance guard exempts it through one helper, `canGoNegative` in `utils/balance-guard.ts` (transactions, bulk delete, transfers, recurring processing). Purchases are ordinary expenses at transaction time (budget applies immediately); paying the bill is a transfer into the card, never an expense. `credit-cards/summary.ts` turns the signed balance into outstanding, available credit (`limit + balance`), utilization, and an over-limit flag.

- `credit-cards/statement.ts`: pure statement math (closing date clamped to the month length, due date, minimum payment, monthly interest, capped late fee, payoff simulation)
- `credit-cards/plan.ts`: plans missing monthly statements from ledger balance events (split legs + transfers) up to today
- `credit-cards/recompute.ts`: FIFO payment allocation to the oldest statements that had already closed before the payment date; derives paid/remaining and `open`/`partial`/`paid`/`overdue` status
- `credit-cards/process.ts`: daily-cron orchestration per active card (create statements, allocate payments, post interest and late fees as real expense transactions in category `Loan & Debt`, with claim/rollback so overlapping runs cannot double-charge)
- `actions/credit-cards.ts`: due-center items and statement-history reads (FIFO allocation computed over every statement so an older unpaid one is never skipped)

Card settings live on `accounts` (`credit_limit`, `statement_day`, `due_day`, `interest_rate_monthly`, `min_payment_pct`, `late_fee_pct`, `late_fee_cap`) and monthly statements in `credit_card_statements` (owner-scoped RLS, universal audit trigger, unique per `(account_id, period_end)`).

### 8.9 Pocky AI companion

Pocky is the in-app companion (presence/mood under `lib/pocky/*`) with a chat sheet (`components/pocky/pocky-chat-sheet.tsx`) backed by the streaming SSE route `app/api/pocky/chat/route.ts`, orchestrated by `actions/pocky-chat.ts`.

- **Pipeline:** `pocky/ai/router.ts` normalizes the message and picks a domain + intent from ID/EN keywords for free. `pocky/ai/orchestrate.ts` then runs a bounded agent loop (`agent-loop.ts`): `prompt.ts` assembles the prompt from the base persona, the domain focus, a context slice (`context.ts`), compact memories (`memory.ts`), a short history window (or its compaction summary), and a gated tool catalog (domain/family subset plus `tool-search.ts` hits). Gemini models use native function calling; a non-Gemini override keeps the strict JSON text protocol, and proposal tools exist only on the native protocol. The model chain is `gemini-3.1-flash-lite` -> `gemini-3.5-flash-lite` (`GEMINI_MODEL` prepends a model; `POCKY_AI_MODEL` overrides the Pocky turn only), and 429s rotate to the next model with cross-invocation cooldown hints from `pocky_model_limits` (`model-limits.ts`, migration 082).
- **Budget:** at most 4 model requests per turn in `ask` mode and 5 in `full` (`POCKY_AGENT_BUDGET` in `agent-loop.ts`), with parallel tool calls inside a round. Common intents answer deterministically with no LLM call, and quota/timeout/provider failures fall back to templated replies (`deterministic.ts`) and the rate-limit copy in `limits.ts` (50 messages/day, no inter-message cooldown, 1,000-character cap).
- **Read tools (30):** `pocky/ai/tools.ts` declares the read-only, Zod-validated tools (implemented in `tools.server.ts` against the user's RLS client): ledger summaries (accounts, transactions, transfers, budgets, due items, goals, debts, recurring, credit cards, investments, net worth, exchange rates, split bills, tags, reports, spending patterns, fixed-cost/budget ratios, safe-to-spend, age-of-money, data health, purchase interval), the composite `getFinancialHealthSnapshot` (cross-module 360-degree snapshot for broad "how am I doing" questions), `lookupAssetPrice` (CoinGecko/Yahoo), `webSearch` (Tavily with a Wikipedia fallback, cached per user + query hash in `pocky_web_search_cache` for 7 days, migration 084) and `getAppHelp`.
- **Action proposals (42 kinds):** `action-manifest.ts` is the single source of truth per `PockyActionKind` (family, undoable, auto-confirmable, proposal tier, risk); `action-tools.ts` exposes 39 specific proposal tools, one generic `propose_action` for rare kinds, and 2 builder-only kinds (`accountDelete`, `categoryDelete`, documented in the manifest). Families are selected from the message/entities/router (`selectActionFamilies`: max 2 families, at most 12 proposal tools per turn), and payload schemas are shared with confirmation through `action-schemas.ts`. A proposal only creates a pending card - no proposal tool ever writes.
- **Confirmation and undo:** `confirmPockyAction` performs the real write only after the user confirms it, and an executed action gets an undo receipt (`pocky_action_receipts`, snapshot-backed since 073/074, exact debt/trade restore RPCs in 075/076) that the chat can restore through the same domain action (`undo.ts` + `undo-claim.ts`), including undo by intent (`undo-intent.ts`). `user_settings.pocky_access_mode` (`ask`/`full`, UI labels Ask/Auto (Tanya/Otomatis), server-owned and enforced in the chat route, never sent by the client) decides auto-confirmation: `full` runs safe creates, every destructive kind with an exact restore receipt, and price refresh (cache-only, no revert needed). Multi-action (`multi-action.ts`) can produce up to 3 drafts per message, each stored as a separate assistant message and confirmed on its own.
- **Turn continuity:** `turn-state.ts` keeps the active task, a FIFO queue of at most 3 follow-ups, and a 24-hour resume checkpoint (`pocky_turn_state`, 080); `steering.ts`/`steering-store.ts` inject a message typed during a running turn between agent rounds (steer, queue, or send now; `pocky_steering`, 083); `compaction.ts` summarizes older history into the conversation working summary (`pocky_conversations.context_summary`, 081); `memory-extract.ts` automatically extracts durable profile/preference facts into `pocky_memories` after a few user messages, with no review step; `reply-target.ts` resolves follow-ups against the last assistant answer; the SSE stream (`lib/pocky/stream.ts`) emits text deltas, live tool events (`started`/`ok`/`error`, no model call) and the final `done` event carrying the action card.
- **Consent and plumbing:** consent is stored per account in `user_settings.pocky_consent_at` (migration 079, `consent.ts`) instead of browser localStorage, so it follows the user across devices. `audit-source.ts` runs confirmed writes inside an AsyncLocalStorage context that stamps `x-pocky-source`/`x-pocky-action-id` on every Supabase request (read by migration 071's column defaults, so attribution can never leak between requests), and `copy.ts` keeps the bilingual strings shared by the server actions and the undo core.
- **Data (migrations 066-085):** `pocky_conversations` (081 adds the compaction summary + extraction anchor), `pocky_messages` (067 adds `source`/`tool_name`/`duration_ms` telemetry), `pocky_memories`, `pocky_usage`, `pocky_feedback` (067), `pocky_action_receipts` (070; 073/074 add `action` + `snapshot` for update/delete restore), `user_settings.pocky_access_mode` (069, narrowed to `ask`/`full` in 077) and `pocky_consent_at` (079), `pocky_turn_state` + `pocky_turn_log` (080), `pocky_model_limits` (082), `pocky_steering` (083) and `pocky_web_search_cache` (084), all owner-scoped `auth.uid() = user_id` RLS. Conversations and memories are audited; messages, usage, feedback, receipts, turn state/log, model limits, steering and the search cache are intentionally not (high-volume operational rows), the same rationale as split-bill child tables in 052 - and 085 makes the universal audit trigger skip UPDATEs whose only change is `updated_at`, so chat turns stop spamming the log. 068/072 add pg_trgm indexes (conversation search; account/category name lookup via `search_pocky_entity_names`), 071 adds `audit_logs.source`/`pocky_action_id` filled by column defaults from per-request PostgREST headers (so Pocky-run writes are attributable without a session GUC), and 078 adds the atomic action claim/release/cancel/card-edit RPCs.

## 9. Types and schema contracts (`src/types`, Supabase)

- `src/types/database.ts`: typed Supabase schema contract for core/public tables, enums/unions, row aliases, and enriched join models (partial coverage relative to all migrations/features)
- `src/types/split-bill.ts`: split-bill domain entities, calculation/result models, and status/mode unions
- Not all newer tables/features are fully represented in `database.ts`; some flows rely on feature-specific types or less-strict query typing

## 10. Database and migrations (`supabase/migrations`)

Migrations are ordered `001`-`087` and represent the authoritative schema evolution. They are applied manually to Supabase; the repo has no migration runner.

### 10.1 Evolution highlights
- **001-005:** base schema (accounts/categories/transactions/transfers/budgets/debts/debt_payments/audit_logs/exchange_rates), RLS and core triggers, multi-currency adjustments, universal audit triggers/fixes
- **006-011:** recurring transactions, savings goals/deposits, transaction tags, audit/user-id fixes, stock investments, pinned templates
- **012-019:** crypto holdings/trades and fee-aware transfers, trade/fee/audit link columns, ledger precision/balance sources/events, crypto settlement amount, ETF support/fee links, audit fixes
- **020-023:** net worth snapshots, asset prices cache, transfer same-account guard, asset settlement currency
- **024-027:** split-bill domain (tables + RLS + storage bucket/policies, avatars/split mode/items enrichments), transaction items JSONB, split-bill item discount mode
- **028-030:** category color removal, split-bill manual draft key, `tag_rules` table (user-scoped RLS + audit trigger) for automatic tag assignment
- **031-033:** savings goal color removal, multi-currency overhaul (ISO 4217 extensible currencies, money rounding helpers, `user_settings` timezone/preferred display currency, account currency immutability, tx=account trigger, transfer fee/snapshot/rate hardening, exchange rate source/as_of hardening, debt payment currency fields, balance recompute helpers), and currency expansion/recurring hardening
- **034-037:** split-bill currency hardening, security/UUID hardening, utilities needs tables, and debt obligations redesign (`debts` contract terms, `debt_installments` schedules, `debt_payment_allocations` FIFO splits; legacy payment trigger replaced by allocation-driven recompute in server actions)
- **038-041:** distinct user tags, budget aggregates, unified account-mutations RPC, and `exchange_rates` latest-only cache (one upserted row per pair instead of append-only history; transfer/net-worth snapshot rates remain the historical record)
- **042:** debt schedule polish — `debt_installments.due_date` nullable for undated "no schedule" obligations (scheduled mode requires a first due date in the actions), and custom every-N day/week/month intervals on `debts.schedule_interval_count`/`schedule_interval_unit` backfilled from the legacy `schedule_frequency` presets (payoff simulators in debt detail + Utilities resolve via `resolveScheduleInterval` and only run for multi-installment schedules)
- **043-044:** split-bill item share mode; `savings_goals.challenge_config` JSONB for savings-challenge template goals (frequency/start/step/periods schedule — plain goals leave it null and goal creation omits the column until this migration is applied)
- **045:** `savings_goals.challenge_preset` (authoritative preset kind chosen at creation) + `challenge_start_date` (explicit schedule anchor, backfilled from `created_at`); written together with `challenge_config` and omitted for plain goals until applied
- **046:** `savings_goals.paused_at` — pause freezes challenge schedules (evaluated as-of pause moment; anchor + deadline shift on resume)
- **047:** `transactions.recurring_id` FK set by recurring processing, so generated rows are identifiable/guarded like goal rows ([Ref:goal-…]) and debt payments (linked via `debt_payments.linked_transaction_id` / [Ref:debt-…] disbursements); module-managed ledger rows are blocked from edit/delete in the Transactions module
- **052:** audit triggers on `split_bills` + `split_bill_contacts` only (child tables excluded — the save flow deletes and re-inserts them, so per-row audits would flood `audit_logs` with INSERT/DELETE pairs); matching audit-humanizer handlers render header/contact changes, and `crypto_holdings`/`etf_holdings` gained handlers mirroring `stock_holdings` (holdings rows stay hidden in the global audit query as derived data)
- **056:** split payment — `transaction_splits` legs (one per paying account) under the unchanged `transactions` parent (`account_id` remains the primary/first leg). The old parent balance trigger is replaced by a leg trigger with a denormalized `transaction_type` snapshot (safe reversal on cascade delete/type flips); direct inserts auto-create one default leg and a parent sync trigger maintains single-leg rows (legacy rows are backfilled with one leg each in the migration itself), while multi-leg create/edit go through the atomic `create_transaction_with_splits` / `update_transaction_with_splits` RPCs. `recompute_account_balance` and `get_account_mutations` now read legs, so each account's balance/history carries only its own amount while reports/budgets still count the parent total once. Same-currency legs in phase 1 (UI toggle works for expense and income); child audit deliberately skipped like 052. Server reads synthesize a single leg pre-migration so deployment order is forgiving
- **057-058:** audit legs are snapshotted into the single parent audit row (RPCs suppress the parent trigger and write one enriched row via a SECURITY DEFINER helper after legs settle; a BEFORE DELETE trigger captures legs before cascade; unchanged saves write no row) and diffed per account by the humanizer, with account/category names enriched at read time; the update RPC itself rejects managed rows (transfer fees, recurring, trades, goal/debt-linked, split-bill-recorded). `get_most_used_categories_by_account` is now versioned in-repo and leg-aware via `transaction_splits`
- **059-063:** push subscriptions and weekly push report, `user_settings.birth_date`/`language`, and `user_mascot_stats` (per-user aggregate Pocky closeness counters `first_seen`/`pet_days`/`last_pet_day`/`pets`, owner-scoped RLS; written local-first from `lib/pocky/sync.ts` with monotonic merges, at most once per new petted day, level derived at render)
- **065:** credit card accounts as real liabilities — card-only settings on `accounts` (`credit_limit`, `statement_day`, `due_day`, `interest_rate_monthly`, `min_payment_pct`, `late_fee_pct`, `late_fee_cap`) and the `credit_card_statements` table (closing snapshot, minimum, due date, paid/interest/fee tracking, status; owner-scoped RLS + audit trigger, unique per `(account_id, period_end)`). No non-negative CHECK is added (see 032): a card balance is debt and may be negative by design. The migration is written in-repo but must be applied manually to Supabase before the feature works live
- **066:** Pocky AI chat tables (`pocky_conversations`, `pocky_messages`, `pocky_memories`, `pocky_usage`), each owner-scoped `auth.uid() = user_id` RLS. Conversations and memories carry the universal audit trigger; messages/usage are deliberately unaudited (high-volume child/telemetry rows, messages cascade with their conversation). Indexed by `(user_id, updated_at DESC)` and `(conversation_id, created_at ASC)`
- **067-085:** Pocky follow-ups - 067 per-message telemetry (`source`/`tool_name`/`duration_ms`) + `pocky_feedback`; 068 pg_trgm conversation search; 069 `user_settings.pocky_access_mode` (`ask`/`auto`/`full`, narrowed to `ask`/`full` in 077); 070 `pocky_action_receipts` undo bookkeeping; 071 `audit_logs.source`/`pocky_action_id` filled by column defaults from per-request headers (no session GUC, no FK); 072 pg_trgm entity-name indexes + `search_pocky_entity_names` (SECURITY INVOKER, `auth.uid()`-scoped); 073/074 receipts gain `action` (create/update/delete) + `snapshot JSONB` so update and delete receipts restore through the domain action; 075/076 exact snapshot-restore RPCs for debt/payments and sell trades (SECURITY DEFINER, `auth.uid()`-checked, verify the derived numbers before committing); 077 drops the `auto` access mode (existing rows become `ask`, constraint narrowed to `ask`/`full`); 078 atomic Pocky action claim/release/cancel/card-edit RPCs (SECURITY INVOKER, user-scoped); 079 `user_settings.pocky_consent_at` (consent follows the account instead of localStorage; the route does not enforce it yet while legacy clients still carry the local flag); 080 `pocky_turn_state` (one row per conversation: active task, FIFO follow-up queue, 24h resume checkpoint) + `pocky_turn_log` (per-turn model/tool/outcome telemetry for RPD accounting, no message content; both unaudited operational rows); 081 conversation working memory on `pocky_conversations` (`context_summary`, `context_summary_through`, `context_summary_updated_at`, `memory_extraction_at`) for compaction and the automatic memory-extraction cadence; 082 `pocky_model_limits` cross-invocation model cooldown hints (per-user optimization only, never a hard block; Gemini quota is per project); 083 `pocky_steering` (messages typed during a running turn, injected between agent rounds, cascades with the turn); 084 `pocky_web_search_cache` (per user + normalized query hash, 7-day TTL, owner RLS, cascades with the account); 085 the universal audit trigger skips UPDATEs whose only change is `updated_at` (chat turns no longer log identical "Updated Pocky conversation" rows); 086 adds `pocky_turn_log.answer_path` (which short path answered the turn, so the template share is measurable)

- **087:** `mutation_import_refs` — dedupe registry for bank/e-wallet mutation CSV imports (deterministic row key per imported line + the created transaction/transfer id, owner-scoped RLS; intentionally unaudited like the Pocky operational tables because the financial records themselves carry audit rows). The import action degrades gracefully when the table is absent (pre-migration), falling back to transaction/transfer matching.
- **088-099:** generic investment assets and legacy-investment hardening — `investment_assets`/`investment_asset_events` (088, mutual fund/bond/deposit/gold/other) with event replay/valuation in `src/lib/investments/asset-math.ts`, plus legacy investment income, atomic trade RPCs, and audit-coverage fixes (089-099). **100:** DB CHECKs tighten the generic-asset class×field matrix (`100_generic_asset_class_constraints.sql`). Code-side matrix/validation lives in `asset-math.ts` + `src/lib/validations/investments.ts` + `src/actions/investment-assets.ts`; UI uses one combined edit sheet (*Asset data + This transaction*) from the transaction ledger (no edit on holding cards, delete in the edit-sheet danger zone). Net worth/AI export include matured generic assets (only `closed` excluded).

### 10.2 Important DB behaviors
- RLS is owner-scoped for user data (with parent-ownership patterns for child records and storage objects)
- Triggers/functions enforce key invariants (e.g. balance synchronization, auditing). Debt remaining principal is recomputed from payment allocations in `src/actions/debts.ts` (migration 037 dropped the legacy full-amount payment trigger); `debts.remaining_amount` remains principal-only, with unpaid interest/fee derived from schedule rows
- Historical/cached tables (`exchange_rates`, `asset_prices`, `net_worth_snapshots`) support reporting and background refresh flows

## 11. Background jobs and integrations

- **Cron (Vercel/HTTP):** `vercel.json` schedules `/api/cron/daily` (forex/prices/credit-card statements/snapshots/recurring plus the Due Center digest) and `/api/cron/weekly` (weekly push report, gated inside the handler to each user's local Monday) at `0 22 * * *` UTC with bearer-secret protection expectations; `/api/cron/recurring` and `/api/cron/notifications` are manual/external triggers (the manual GitHub workflows call the latter for testing)
- **Supabase Edge Function:** `supabase/functions/fetch-exchange-rate/index.ts` fetches the provider bundle and upserts it into the latest-only `exchange_rates` cache (alternative/parallel FX refresh path)
- **External data/services:** Supabase, Gemini (OCR + Pocky chat; chain `gemini-3.1-flash-lite` -> `gemini-3.5-flash-lite`), Tavily/Wikipedia (Pocky web search), CoinGecko/Yahoo (asset prices), exchange-rate providers, market/asset price sources used by net-worth/pricing utilities

## 12. Key architectural considerations

- **Financial correctness:** multi-currency conversions, fee handling, itemized amounts, trade PnL/cost basis, recurring execution, and snapshot valuation require reuse of shared utilities and careful guard preservation
- **Consistency model:** app-level guards plus DB triggers/RLS; some flows include compensating cleanup on partial failures
- **Performance/UX:** route-level dynamic rendering in many authenticated views, skeleton/loading states, preloading in main layout for shell interactions
- **Documentation/type drift risk:** feature growth (split bill, net worth/pricing, newer tables) can outpace README and typed schema coverage—keep migrations, types, actions, and docs aligned
