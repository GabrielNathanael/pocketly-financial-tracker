<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Pocketly Agent Guide (Repository-Specific)

This file provides practical guidance for AI coding agents and contributors working in this repository. Prefer existing patterns and preserve financial correctness.

## 1. Project snapshot
- **App:** Pocketly (multi-currency personal finance tracker)
- **Stack:** Next.js 16 App Router, React 19, TypeScript (strict), Tailwind CSS 4, Supabase (Postgres/Auth/Storage/RLS/triggers), Zod 4
- **Key domains:** accounts, transactions, transfers, categories, budgets, debts, goals, recurring, investments (stock/crypto/ETF), net worth, reports/export, utilities (need-based spending + purchase-interval analysis; needs/dismissals synced in DB, migration 036; plus 34 on-demand tools under `src/components/utilities/tools/` (including text-variant unification at `/utilities/text-merge`: `src/actions/text-merge.ts` + pure logic `src/lib/utils/text-merge.ts` — case-insensitive whole-phrase replace of one old form with a canonical new form in clean description and/or item names with per-transaction preview/exclude; never rewrites system brackets except `[Items:]` inners when items scope is on, amounts untouched, apply recomputes from stored rows by id only) — quick calculators are pure client math, ledger analyses fetch only on their own route's Analyze click via `getUtilityAnalysisTransactions` in `src/actions/utilities-tools.ts`, aggregated per currency; the Utilities home must stay a static launcher with no per-tool queries (its search filters static titles/descriptions client-side only; all cards are uniform — no featured tools)), audit, split bill, OCR receipt scanning, text-to-draft transaction parsing (Quick Add sentence → editable draft; `src/actions/transaction-text-parse.ts` + deterministic resolver `src/lib/text-transaction/resolver.ts` — fills form fields only, never saves; currency follows the account, auto-switch only on explicit Rp/$/SGD/unit evidence in the sentence; icon-only warning/guess marks clear on manual edit; bulk mode queues manual/AI drafts in Quick Add (ghost header chip Beberapa entri/Entri (n), persisted separately from the single-form draft; one sheet switches form/deck/edit-draft views) for in-sheet review, then `bulkCreateTransactions` executes each item through `createTransaction` in list order with per-item results — failed items stay queued), smart tags (analytics/rules/bulk/management)

## 2. Where things live
- `src/app/`: routes/layouts/loading UI (route groups `(auth)` and `(main)`), API cron routes
- `src/actions/`: Server Actions (primary mutation/query boundary)
- `src/components/`: feature UI modules, `layout/`, shared `ui/` primitives, `pwa/`
- `src/lib/`: Supabase clients/middleware/admin, i18n, utils, validations, net-worth, OCR, recurring processing, storage/context helpers, shared tag normalization/rules (`src/lib/tags/`)
- `src/components/tags/`: tag input with autocomplete, multi-tag filter, per-tag analytics, rules manager, tag manager
- `src/types/`: database and feature/domain types (e.g. `split-bill.ts`)
- `supabase/migrations/`: ordered SQL migrations (`001`–`040`)
- `supabase/functions/`: edge functions (e.g. forex fetch)

## 3. Core conventions
- **Server Actions:** keep `"use server"` actions in `src/actions/*`; follow existing return shapes (`{ success }`, `{ data }`, `{ error }`) and `revalidatePath(...)` patterns.
- **Supabase clients:** use `createServerSupabaseClient` in server/actions/routes, browser client in client contexts, and `createAdminSupabaseClient` only for privileged/background/cron tasks (service-role, bypasses RLS).
- **Auth/ownership:** always verify authenticated user and scope reads/writes by `user_id`/ownership; respect existing guards in pages, `(main)` layout, and proxy/middleware.
- **Validation & safety:** prefer existing Zod schemas (`src/lib/validations/*`) and domain guards (non-negative balances, currency consistency, account/category existence, status/state constraints).
- **DB invariants matter:** RLS, triggers, and balance/audit behavior are part of correctness—do not bypass or duplicate logic carelessly.
- **i18n:** user-facing strings should go through `src/lib/i18n/modules/*` and `translations.ts`/language context where applicable (ID/EN).
- **Timezone:** one effective zone per user — manual Settings choice (`user_settings.timezone_manual`) -> last detected device zone (`timezone_detected`, maintained by the cookie sync) -> `pocketly-tz` cookie -> legacy `timezone` column -> UTC (cron reads the DB chain only, no cookie). Root layout resolves it via `getUserTimeZone()` and hands it to client components through `TimezoneProvider` (`src/lib/timezone/timezone-context.tsx`); client calendar math/formatting must use `useTimeZone()` + helpers in `src/lib/utils/date.ts` (e.g. `diffDateStrings`, `zonedTodayLocalNoon`, `instantToDateStringInTimeZone`), never device-local `new Date()`. Storage stays split: instants in `timestamptz` (UTC), calendar dates in `DATE`; date-only client inputs are server-anchored at noon in the effective zone.
- **Styling/UI:** follow existing Tailwind/mobile-first patterns, shared `ui/*` primitives, skeleton/loading conventions, and dark-mode-aware classes.
- **Meta separators:** never join meta items (date, category, account, counts) with dot/bullet/slash separator characters (`·`, `•`, `/`) in one inline string. Use separate elements or lines instead (e.g. the mono date line with category as its own spaced span, as in Spending Group / Buy Cycle rows), so metadata stays scannable and wraps cleanly on mobile.
- **Page headers:** top-level/list page titles follow the Split Bill home header style (large `text-2xl sm:text-3xl font-extrabold` title + `text-sm` subtitle). Only the header block changes — actions/buttons that originally live in hero cards, toolbars, or filter bars stay exactly where they were; buttons that were already in the header row only get size/alignment adjustments. Detail/subpages (`[id]`, history, audit, utilities subpages, exchange rates) keep their back-button + entity-card headers untouched. Dashboard/Net Worth/Guide/Audit Log also keep their existing hero headers.

## 4. Financial/domain correctness (important)
When changing money flows, preserve:
- **Currency handling:** `IDR/USD/SGD`, stored/derived rates, settlement currencies, and conversion via shared currency/forex utilities
- **Ledger effects:** transaction/transfer/trade/payment impacts on account balances and linked records (some handled by DB triggers, some explicitly in actions)
- **Fees and references:** transfer fees, investment/trading fees, stamp duty, and linkage columns/refs (`transfer_id`, trade IDs, goal/debt refs/tags)
- **Recurring processing:** due-date/timezone semantics and catch-up behavior in `src/lib/recurring/process-due-recurring.ts` and cron routes
- **Net worth/pricing:** canonical IDR computation, cached `asset_prices`/`exchange_rates`, snapshot upserts, and market-vs-cost fallback
- **Split bill math:** participants/items/assignments/charges/discount modes and "record/sync my portion" behavior. Item distribution is exclusive per item: `qty` mode uses assignments/share quantities, while `share` mode (migration 043) uses `split_bill_item_share_participants` and shares total qty exactly among selected participants; money remainder goes to “me” first when included, then participants in bill order. Keep the separate “Berbagi item ini” UI out of the normal qty stepper, and render share lines in summary/record-my-portion as shared items (not fractional qty). Percent bill charges are sequential after discounts (service/other on post-discount base; tax on post-discount base plus service), while fixed charges always use their printed nominal amounts. Audit coverage (migration 052): triggers + humanizer handlers exist only for `split_bills` and `split_bill_contacts` — child tables are deleted/re-inserted on every save, so per-row child audits are deliberately skipped (parent header totals still capture value changes)
- **Tags:** group transactions across categories via `transactions.tags TEXT[]`; normalize with `src/lib/tags/tag-utils.ts` (lowercase, `#` stripped, `[a-z0-9_-]{1,40}`, max 10). Auto rules in `src/lib/tags/tag-rules.ts` apply on **create only** (manual edits win) and must run in every creation path (`createTransaction`, recurring helper used by user action + both cron routes). Tag analytics must report **per currency** (no implicit conversion).
- **Debts/receivables (obligations, migration 037):** a debt is a contract with a schedule in `debt_installments` (reducing-balance interest, upfront fee on row 1) and payments in `debt_payment_allocations` allocated FIFO (interest→fee→principal, oldest due first) via `src/lib/debts/debt-schedule.ts` + `src/actions/debts.ts`. `debts.remaining_amount` is **principal-only** (net-worth semantics preserved); unpaid interest/fee derive from schedule rows. The legacy full-amount payment trigger was dropped — `recomputeDebt` in actions is the source of truth, so every payment create/edit/delete and write-off/reschedule must go through allocation + recompute helpers, never bare `debt_payments` inserts (seed-demo maintains its own allocations accordingly). Disbursement/payment ledger txs stay principal/full-amount in category `Loan & Debt` as before; per-party views group by normalized `counterparty_name` (no parties table yet). Schedule interval is every-N `schedule_interval_count` × `schedule_interval_unit` (day/week/month, migration 042; day ≤90, week ≤26, month ≤12), with legacy `schedule_frequency` presets kept as fallback via `resolveScheduleInterval` in `debt-schedule.ts` — scheduled mode requires a first due date, while "no schedule" rows may have `due_date = NULL` (= no deadline, aging bucket `no_date`, never overdue; `updateDebt` syncs the header date to a single-row schedule). Payoff simulators (debt detail + Utilities) share `deriveBasePayment` (planned-first) and only run for multi-installment schedules.
- **Bulk actions:** `src/actions/bulk-transactions.ts` must simulate per-account balance before deleting and only reassign categories matching the transaction type; never change amount/account/type in bulk without explicit ledger reversal logic.

Reuse existing utilities (`lib/utils/*`, `lib/net-worth/*`, `lib/ocr/*`, `lib/recurring/*`) instead of ad-hoc logic.

## 5. Migrations, types, and schema changes
- Add schema changes as **new ordered SQL migrations** in `supabase/migrations/` (current sequence reaches `055`; continue incrementally).
- Update affected TypeScript contracts/types (`src/types/database.ts`, feature types like `src/types/split-bill.ts`) and dependent actions/components/lib code.
- Be aware `database.ts` may not fully cover every newer table/feature; inspect actual migrations and usage before assuming type coverage.

## 6. OCR and scan flows
- Keep OCR logic in `src/lib/ocr/*` and scan actions/clients; distinguish:
  - **Transaction receipt scan:** `receipt-ai` flow (Gemini). Used by Quick Add and Edit Transaction. Returns draft fields and may return detected `currency`; if detected currency differs from selected account, UI may auto-switch to a compatible account (default-compatible first, then first compatible). If no compatible account exists, show warning and do not auto-switch. The scan also reads per-item discounts (netted into the printed line `subtotal`, so the manual `%`/nominal discount UI detects them implicitly as base − subtotal) and bill-level `charges` (tax/service/discount/other) with the same nominal→`fixed` rule as split bill (nominal printed wins even when the label has a percent; `percent` only when no nominal is printed). Form state carries charges, computes amounts sequentially via the shared `computeChargeAmounts` (`src/lib/utils/split-bill.ts`, wrapped by `src/lib/utils/transaction-charges.ts`), and persists them as a `[Charges: ...]` bracket tag in `description` (no migration; stripped from clean descriptions like `[Items]`). Detail/edit re-parse the bracket; in the forms, when items are shared (patungan), charges are informational only and matching still compares against the user's portion total. Split-bill "catat porsi saya" writes the user's per-kind charge share (`charges_breakdown` from `calculateSplitBill`) as fixed `[Charges]` rows through one shared description builder used by both the initial record and the post-save sync (sync must not overwrite with the plain title description or it strips `[Items]`/`[Charges]`; the sync itself is invoked from both `handleSave` and autosave via `syncRecordedPortionIfNeeded` — it was previously dead code behind an opt-in `syncAfter` flag no caller passed); the transaction detail adds `chargesNet` to its expected total so portion transactions (qty and share modes) reconcile to the recorded amount with no outside-items remainder. Portion items store the original unit price with net subtotal (qty mode: my share qty × original unit price vs my net amount; share mode: full net subtotal with `mySubtotal`) so per-item discounts are detected implicitly (base − subtotal) by the transaction form/detail like OCR items — no discount memo text is written for portion records.
  - **Split-bill receipt scan:** `split-bill-scan` flow (Gemini, different structured output/normalization). Can detect/set split-bill currency; recording "porsi saya" requires an account with the same currency.
- No Tesseract/local OCR fallback. If AI scan fails, show a user-safe retry-later/failure message.
- Normalize user-visible failures via `src/lib/ocr/scan-error.ts` patterns; avoid leaking raw provider/internal errors.
- Optional crop before scan (client-side only, `src/components/ui/receipt-crop-sheet.tsx` + `src/lib/ocr/crop-image.ts`): available from the preview step in Quick Add and Transaction Form, and per-photo in the Split Bill scan sheet. Skipping keeps the original file. In Split Bill the cropped file replaces the scan entry's `file`, so both the AI input and the stored/uploaded photo are the cropped version (original not retained for that entry).

## 7. Routing, shell, and special UX flows
- `(main)/layout.tsx` bootstraps shared data for app shell/nav (accounts, categories, recent transactions, debts, most-used categories)—account for this when changing shell/quick-add behavior.
- Many authenticated routes are `force-dynamic` and/or use skeletons; preserve loading behavior.
- Split-bill routes use mode/query/cookie-driven UI state and specialized loading/skeleton transitions—change carefully.
- Cron endpoints have overlapping responsibilities (`daily` includes recurring + snapshots/prices/rates; `recurring` handles recurring only); verify schedule/intent before modifying.

## 8. Quality checks
Run relevant checks for the scope of changes:
- `npm run lint`
- `npx tsc --noEmit`
- `npm run build` (for integration/deploy-impacting changes)

Validate behavior in affected domains (especially multi-currency, balances, recurring, investments/net-worth, split bill, exports, OCR).

## 9. Documentation hygiene
When adding or materially changing features/modules, update docs in the same change as needed:
- `README.md` (features, setup, migrations/cron/env notes, structure)
- `architecture.md` (routes, modules, data flow, schema evolution, integrations)
- This `agents.md` (repo conventions/gotchas)

Do not remove the auto-managed Next.js rules block at the top of this file.
