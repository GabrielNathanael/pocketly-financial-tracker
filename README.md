<p align="center">
  <img src="public/favicon/android-chrome-512x512.png" alt="Pocketly logo" width="120" />
</p>

<h1 align="center">Pocketly</h1>

<p align="center">
  <strong>Your money, all in one place.</strong><br />
  A private, multi-currency personal finance app for the money you own,
  owe, earn, and grow.
</p>

<p align="center">
  <a href="https://pocketly.gabrielnathanael.com"><strong>Try it now → pocketly.gabrielnathanael.com</strong></a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/License-MIT-green?style=flat-square" alt="License MIT" />
  <img src="https://img.shields.io/badge/PWA-installable-blue?style=flat-square" alt="Installable PWA" />
  <img src="https://img.shields.io/badge/Languages-English%20%7C%20Indonesian-black?style=flat-square" alt="English and Indonesian" />
</p>

---

## What is Pocketly?

Pocketly is a personal finance companion that keeps your whole financial
life in one ledger: wallets and bank accounts in any currency, everyday
transactions, budgets, debts, savings goals, recurring bills, investments,
and your net worth. It is built for people who handle more than one
currency (IDR, USD, SGD, and more) and want a clear answer to one question:
*where does my money actually stand?*

No spreadsheets, no scattered notes, no guessing. Just an honest picture of
your money, updated as you go.

## What you can do

**Track every account.**
Bank accounts, e-wallets, cash, credit cards, and investment accounts, each
in its own currency. See your total liquidity converted to your display
currency, transfer between accounts with a natural exchange rate (and an
optional fee), and reconcile any account to its real-world balance in one
step. Every account keeps a full mutation history. Credit cards are tracked
as real liabilities: the balance may go negative as you spend, available
credit is your limit minus your outstanding balance, and paying the bill is
a transfer from your bank account, never an expense.

**Log in seconds.**
Quick Add is built for speed: a numpad, your most-used categories first,
pinned templates for one-tap repeats, and drafts that survive closing the
sheet. You can also describe a transaction in a sentence and let Pocketly
turn it into an editable draft, or queue several drafts and review them
before saving.

**Import bank mutations.**
Download a mutation CSV from your bank or e-wallet and import it into an
account. Pocketly auto-detects the columns (with a manual mapping fallback
for unknown formats), parses Indonesian and English amount/date spellings,
checks the running-balance chain when present, and flags rows that look
already recorded. Rows mentioning transfer/TRSF/BI-FAST are suggested as
transfers between your own accounts in the preview — you pick the
counterparty account or switch them back to income/expense before anything
is saved. Re-importing the same file is safe: imported lines are skipped.

**Scan receipts.**
Snap a photo of a receipt and Pocketly extracts the merchant, date, items,
discounts, and charges into a draft. Crop the receipt first if you like,
then give the draft a quick look before saving.

**Split payments and bills.**
One transaction can be paid from several accounts at once, with each
account's balance reflecting only its own leg. For shared bills, Split Bill
handles participants, per-item discounts, tax/service/charges, quantity or
shared-item modes, and records *your* portion as a real transaction, keeping
it in sync whenever the bill changes.

**Organize with tags.**
Group transactions across categories with tags, then explore per-tag
analytics, automate tagging with rules, merge duplicates, and filter by one
or many tags. Bulk actions let you retag, recategorize, or delete many
transactions at once, with a live per-currency total before you commit.

**Budget with a plan.**
Set monthly limits per category and per currency, carry limits forward, and
watch a 6-month history of budget versus reality. Pocketly can suggest a
limit from your recent median spending.

**Stay ahead of obligations.**
Recurring bills and income process on schedule, with catch-up if you were
away. The Due Center gathers everything that needs attention: upcoming
recurring items, debt installments, savings-goal milestones, and credit card
statements, on one calendar with one-tap payment flows, plus optional push
reminders. Each card closes a statement every month with its due date and
minimum payment; carried balances accrue interest and overdue statements a
late fee, both recorded as real expenses.

**Handle debts properly.**
Track payables and receivables as real contracts: installment schedules,
reducing-balance interest, upfront fees, FIFO payment allocation
(interest → fee → principal), rescheduling, write-offs, and a payoff
simulator. Debts without a schedule are supported too.

**Grow your savings.**
Set savings goals with target dates and currencies. Deposits and
withdrawals create real ledger transactions, pace calculators tell you how
much to set aside, and savings challenges (52-week, daily, weekly, custom)
keep it fun. Pause, resume, and complete goals as life changes.

**Invest and measure.**
Track 8 asset classes in one portfolio: IDX stocks (with automatic stamp
duty), crypto, ETFs, and generic assets (mutual fund, bond/SBN, deposit,
gold, other). Generic assets are edited from one ledger sheet (*Asset data +
This transaction*; no edit action on holding cards), with a delete-asset
danger zone in that sheet. Buy fees are capitalized into cost basis. Bond
valuation defaults to the last transaction price, with an explicit par mode
when needed; deposits are valued as principal plus accrued interest. Matured
generic assets still count in net worth (only closed positions are excluded).
Net Worth rolls everything up across assets, liabilities, allocation, and a
daily snapshot trend with market-vs-cost valuation.

**Understand your cashflow.**
Reports give you savings rate, income-vs-expense KPIs with prior-period
comparison, a spending heatmap, category breakdowns, and insights. Export a
real PDF or hand a structured AI export to your favorite assistant.

**36 extra tools.**
Utilities bundles ledger analyses (safe to spend, emergency fund, cashflow
forecast, micro-spending leaks, and more), quick calculators, planners
(loan, retirement, rent vs buy), and data-health checks. Tools only read
your ledger when you ask them to, one currency at a time.

**Ask Pocky.**
Your companion doubles as an AI assistant: open the chat and ask about any
part of your ledger, from balances, spending and budgets to bills, goals,
debts, investments, split bills, reports, or how a feature works, in English
or Indonesian. Common questions are answered straight from your own data
without calling the model; free-form questions go to Gemini, which reads
your data through read-only tools and never raw SQL, and can search the web
when a question needs something outside your ledger. Pocky can also perform
actions - transactions, transfers (including credit-card payments), budgets,
goals and deposits, subscriptions, debt payments, accounts, debts,
categories, stock/crypto/ETF trades, RDN top-ups, tag rules and pinned
templates - picking them from the same tools the model sees, and run several
of them from one message with a confirmation per step. Nothing is written
until you confirm it, every confirmed action can be undone, and a per-user
access mode decides whether safe actions run right away (Ask or Auto -
Tanya or Otomatis). While a reply runs you can keep typing to steer it or
queue your next message, long conversations are summarized automatically,
and Pocky remembers durable preferences across chats. AI chat runs on a free
tier, so it is rate-limited with a daily cap.

**Trust what you see.**
Every change is recorded in a 12-month activity history you can filter and
search. Global search (Ctrl/Cmd + K) jumps to any page, transaction,
account, tag, or debt. Export a full JSON backup or CSV reports anytime,
and restore a backup through Import.

## Privacy and your data

Pocketly takes a privacy-first stance on your finances:

- **App lock** with your device's biometrics or screen lock (WebAuthn),
  relocking automatically after a few minutes.
- **Privacy mode** masks every amount on screen when you're in public.
- Your ledger belongs to you: it lives in your own Supabase-backed
  database, protected by row-level security. You can export everything
  (JSON or CSV) whenever you want.
- AI features (receipt scanning, sentence parsing, AI export, Pocky chat)
  run only when you choose to use them; policy details are on `/privacy`
  and `/terms`.

## Install

Use Pocketly right away in your browser:
**[pocketly.gabrielnathanael.com](https://pocketly.gabrielnathanael.com)**

Or install it like a native app (PWA):

- **iPhone / iPad (Safari):** Share → *Add to Home Screen*
- **Android (Chrome):** menu → *Install app* / *Add to Home screen*
- **Desktop:** use the install icon in your browser's address bar when offered

Pocketly is available in **English and Indonesian**, with light, dark, and
system themes.

## Contributing and development

Want to run it locally or contribute? Setup, environment variables,
migrations, scripts, and cron jobs are documented in
[`DEVELOPMENT.md`](DEVELOPMENT.md). Architecture notes live in
[`architecture.md`](architecture.md), and contributor conventions in
[`AGENTS.md`](AGENTS.md).

## License

[MIT](LICENSE) © 2026 [Gabriel Nathanael](https://github.com/GabrielNathanael)
