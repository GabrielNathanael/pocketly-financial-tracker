# Pocky Placement Plan

Status: **plan only — nothing here is applied to components yet.**
Mascot: Pocky, tiny lavender ghost. Animation source of truth is the
EffectCraft project (`pocky-ghost-poses.ecproj`, copied editable file in
`Documents\ArtCraft\Agents\EffectCraft\`) exported to
`public/mascot/pocky-ghost.json` (Lottie, 30fps, 21s, 7 mood segments x 90f).
The web component (`src/components/ui/mascot.tsx`) plays one segment per
mood and loops inside it. Bubble copy is DOM text, so tips can change
without re-exporting.

Existing poses (Gemini → FigCraft trace → EffectCraft segment):
`happy` (wave), `idle` (calm), `surprised` (arms up, "o" mouth),
`worried` (hunched, clutching, sweat drop), `proud` (hands on hips, smug),
`celebrate` (both arms up, closed happy eyes), `sleepy` (derived from
`idle` + closed-eye overlay; pure Gemini sleepy still to generate).

Rules that apply everywhere:

- Never replace loading skeletons; mascot appears only after data resolves.
- Never in headers/heroes (AGENTS.md), toasts, forms, confirm dialogs,
  undo snackbars, or per-card in dense money grids (aggregate banner or
  detail surface only).
- Never celebrate gains or mock losses/overdue amounts; bubbles never
  reference amounts, names, or counts from the screen.
- Max 1 mascot instance per viewport in the app (each Lottie instance
  parses the JSON): inline EmptyState OR overlay, never both.
- Sizes are container-driven (`w-14`/`w-20`/`w-24`), aspect locked
  1138/1276, vector-sharp at any size; decorative instances are
  non-interactive. Respect `prefers-reduced-motion` (static frame).

## High priority (ship first)

| Moment | Where | Mood / pose | Animation | Bubble (ID draft) |
|---|---|---|---|---|
| Dashboard recent transactions empty | `recent-transactions.tsx:37` EmptyState | `happy` | entrance + idle loop, click-react | "Hai! Catatan pertamamu boleh mulai dari sini." |
| Dashboard due banner all-clear | `compact-due-banner.tsx:109` | `happy` (small, beside check) | entrance | "Aman semua. Sini, napas dulu." |
| Dashboard urgent due banner | `compact-due-banner.tsx:141` | **NEW `alarm`** ring bell overhead | entrance shake, then idle | "Ada yang jatuh tempo. Cek satu-satu, ya." |
| Dashboard budget widget empty (no budgets) | `budget-overview-widget.tsx:20` | **NEW `budget`** seated tapping blank calculator | entrance, click-react | "Belum ada pagarnya. Mau dipasang pelan-pelan?" |
| Accounts first empty | `accounts-manager.tsx:139` EmptyState | `happy` interim (lean-welcome pose backlog) | entrance, click-react | "Akun pertama buat rumah uangmu." |
| Transactions no results (empty + filtered) | `transaction-list.tsx:65` EmptyState | **NEW `search`** crouched, magnifier to eye | entrance, click-react | "Nggak ketemu. Kata kuncinya mungkin malu-malu." |
| Budget no results | `budget-manager.tsx:447` EmptyState | `search` (variant) | entrance | "Pencariannya kosong. Longgarkan filternya?" |
| Goals first goal | `goals-manager.tsx:434` (all tab) | `happy` interim (sprout pose backlog) | entrance, click-react | "Impian pertama dimulai dari satu celengan." |
| Goals search no results | `goals-manager.tsx:434` (search) | `search` (variant, through target rings) | entrance | "Namanya mungkin beda dikit. Coba kata lain." |
| Goal completed (detail) | `goal-detail-view.tsx` below hero card | `celebrate` | one-shot burst on entering completed state, then idle | "100%! Impiannya sampai juga." |
| Recurring first empty (all tab) | `recurring-manager.tsx:829` | `happy` interim (calendar-wave backlog) | entrance | "Tagihan rutinnya belum tercatat. Satu dulu yuk." |
| Recurring search no results | `recurring-manager.tsx:829` (search) | `search` (variant) | entrance | "Jadwalnya bersembunyi. Coba kata lain." |
| Recurring scorecard due soon | `recurring-manager.tsx:686` scorecard slot | `alarm` variant | entrance, then idle | "Ada yang mendekat. Cek tanggalnya ya." |
| Debts first empty (contracts) | `debts-manager.tsx:544` EmptyState | `happy` interim | entrance, click-react | "Buku utangnya masih kosong. Bersih, kan?" |
| Debts overdue aggregate | `debts-manager.tsx:393` scorecard | `worried` (scale/shield variant backlog) | idle only, no bounce | "Ada yang telat. Lihat yang paling lama dulu." |
| Debt paid off (detail) | `debt-detail-view.tsx` below overview card | **NEW `trophy`** lifting trophy overhead | one-shot burst, then hide/idle | "Lunas! Beban bukunya tutup." |
| Investments empty portfolio | `portfolio-investment-view.tsx:1624` | **NEW `shrug`** palms-up empty-pockets | entrance, click-react | "Portofolionya masih kosong. Santai, catat beli pertama kapan aja." |
| Net worth trend too-short | `net-worth-view.tsx:407` | `sleepy` | entrance | "Baru mulai ya. Besok grafiknya udah ada temannya." |
| Reports period empty (once per page) | `reports-view.tsx:2339` area | `sleepy` | entrance | "Periode ini masih sepi. Coba mundur sebulan?" |
| Split-bill: no bills | `split-bill-client.tsx:266` | `happy` | entrance, click-react | "Sekali foto struk, beresnya bisa bareng-bareng." |
| Split-bill: balanced/settled | result view on first balance | `celebrate` | one-shot burst on transition only | "Pembagiannya pas ya." (never "lunas semua" — app doesn't track inter-person settlement) |
| Split-bill: scan all photos fail | `split-bill-detail-client.tsx:1273` | **NEW `receipt`** holding receipt to magnifier; interim `worried` | entrance | "Struknya belum kebaca. Foto lebih tegak & terang ya." |
| Split-bill: no "Me" marked | `split-bill-detail-client.tsx:2320` | **NEW `point`** pointing at avatars; interim `idle` | entrance | "Yang mana kamu? Tahan avatarnya buat menandai ya." |
| Tags: no rules yet | `tag-rules-manager.tsx:220` | `happy` | entrance, click-react | "Sekali bikin aturan, tag-nya jalan sendiri." |
| Due Center all-clear | `due-center-view.tsx:931` | `proud` | entrance burst → idle | "Aman. Nggak ada yang ngejar-ngejar bulan ini." |
| Guide hero | `guide/page.tsx` beside title (keep BookOpen badge) | `happy` (teacher/book backlog) | click-react ON | "Halo, aku Pocky. Sini, aku temenin keliling fitur-fiturnya." |
| Quick Add bulk: all saved | `quick-add-sheet.tsx:1120` summary | `celebrate` | burst in summary | "Semua masuk. Sekali jalan, beres semua." |
| Quick Add bulk: partial | `quick-add-sheet.tsx:1127` summary | `worried` (soft) | entrance | "Sebagian udah masuk, sisanya kita benerin bareng ya." |
| Quick Add scan fail | scan sheet error state | `receipt` backlog; interim `worried` | idle | "Angkanya belum kebaca. Foto lebih dekat & tegak ya." |

## Medium priority (second wave)

- Tab-specific empties: goals in-progress/completed/paused (`sleepy`),
  recurring expense (`surprised`), income (`sleepy`), paused (`proud`),
  debts per-person (`search` variant), month payable/receivable empties
  (`proud` / `sleepy`), account detail no-mutations (`surprised` + blank
  ledger prop, interim `surprised`), goal history no deposits (`idle` +
  piggy prop backlog), debt history no payments (`sleepy`),
  transaction audit empty (`sleepy`), recurring history empty (`sleepy`).
- Aggregate scorecards/banners: budget summary over-limit (`worried`,
  single aggregate only), budget summary healthy (`proud`), goals
  scorecard any-completed (`celebrate` small), recurring suggestions
  detected-pattern header (`surprised`), debts net-position tilted
  (`surprised`).
- Detail banners below heroes (headers untouched): goal overdue
  (`worried`, serious tone, no bounce), goal paused (`sleepy`), debt due
  today (`surprised`), debt promise broken (`worried`, detail only),
  recurring amount-mismatch row (`worried`), recurring paused (`sleepy`).
- Success bursts (2s, only on the action's own surface, never in toast):
  pinned quick-log success, pin transaction, goal deposit, recurring
  pay-now, debt payment (only when it settles the debt), tag-rule bulk
  apply, split-bill record-my-portion, bill paid (only if it makes
  Due Center all-clear).
- Utilities (deferred per product decision): pre-analyze placeholders
  (`sleepy`, 8 tools), analyzed-no-data (`sleepy`, different tip),
  analyzed-clean (`proud`), debt-free simulator empty (existing
  `proud` mapping from first rollout), load-failed (`worried`).
- Investments stale price note (`sleepy` tiny beside as-of note),
  activity filter no-match (`surprised`), net-worth no-active-debts
  (`proud`), reports insights empty (`idle` interim).
- Settings FX never-synced / no rates (`sleepy` tiny, low).

## Explicitly NOT recommended

- Login/register: no mascot on login at all (user decision); credential
  failure especially never.
- App-lock hero and anti-peek cover; demo-reset button/confirm; any
  future delete-account flow; confirm-destructive dialogs; undo snackbar.
- Toasts (Sonner) for routine CRUD and all errors; form validation;
  insufficient-balance guards; scan/parse raw errors.
- Per-card mascots in dense grids (budget cards, goal cards, debt cards,
  transaction cards, account cards, heatmap days, dropdown empties).
- P&L celebrations/mocking, deficit handling, overdue counts as mascot
  moments, savings-deficit shame, slider-reactive mascots.
- Loading skeletons anywhere; dashboard hero and all `[id]` headers.

## Global overlay (companion) — phase after inline

One instance mounted in the `(main)` layout, fixed bottom-right above
the mobile nav (`bottom-nav.tsx:272`, h-14 + safe-area; Quick Add is the
raised center button at `:280`, so the right corner is clear), below
sheet/toast z-indexes. Route-aware default mood; pages may push a
momentary mood (goal completed, budget danger) via context; bubble only
on tap or momentary events, never permanently; auto-hide when an inline
EmptyState mascot is visible on the same screen; dismissible
("istirahat dulu", persisted); hidden on login/print; reduced-motion
users get a static frame. Sizes: 64-76px mobile, ~84px desktop.

## New poses — build order

Built already: happy, idle, surprised, worried, proud, celebrate,
sleepy (hybrid from idle pose in the shipped Lottie; a pure Gemini
sleepy pose also exists in the archive but its left arm came out as
an on-body line, so the hybrid stays), search, shrug, alarm (new
poses generated in Gemini, traced in FigCraft — SVG + sources in
`Documents\ArtCraft\Agents\FigCraft\ghost-*`; not yet added as
EffectCraft segments). Trophy v1 drifts from the character (small
head, upward gaze, long arms); a consistency-fix regeneration was
submitted to Gemini and is pending server-side completion — retrace
and swap when it lands.

To generate from Gemini (same reference chat), trace in FigCraft, then
add as segment in EffectCraft project:

1. `search` — crouched/leaning, magnifier to eye (transactions, budget,
   goals/recurring/debt search, global search interim `surprised`)
2. `shrug` — palms-up shrug, empty pockets (investments empty,
   all-zero net worth, generic first-empty fallback)
3. `alarm` — both arms up ringing a small bell, slight shake pose
   (dashboard urgent due, recurring scorecard)
4. `trophy` — lifting a trophy overhead, braced stance (debt paid-off
   detail peak; goal detail can reuse `celebrate`)
5. Backlog: `receipt` (scan moments), `point` (teacher/pointing for
   guide + split-bill "me" marker), `budget-calc` (dashboard budget
   widget onboarding), `calendar` (recurring first empty), `sprout`
   (goals first), `piggy` (goal/debt history first deposit), `welcome`
   (accounts/debts lean-over-card first empty), `guard` (only if
   app-lock mascot is ever approved — default recommendation: none).

Adding a mood later = generate pose → trace → add layer + segment +
marker in `pocky-ghost-poses.ecproj` → re-export Lottie → add segment
range + tip in `mascot.tsx`. Existing segments do not shift.

## Addendum — Claude consultation (2026-12-10, discussion only)

Core thesis: aliveness = contingency (reacting to what the user does),
not appearance frequency. Pocky's missing piece is triggers, not assets.
Finance role = calm pocket companion, never coach/hype man.

Presence has 3 levels, almost always level 1–2, speech rare:
1. **Presence** — exists quietly (idle), no bubbles.
2. **Glance** — expression changes, no text.
3. **Speech** — bubble appears (rare).

Rejected: always-on floating overlay (covers mobile UI, feels like
surveillance, perf/a11y cost). Chosen instead: one fixed small "home"
slot (e.g. dashboard header area, not floating) where Pocky lives
quietly; inline EmptyState placements from the High table stay.

Bubble triggers (with per-period cooldown + back-off; max 1 unprompted
bubble/session, a few per week average; dismissing twice halves
frequency; setting Rame/Santai/Diam, default Santai):
- Budget crosses 80%/100% threshold — once per threshold per period.
- Bill due — once, as messenger only (never a second alarm on top).
- Goal milestone 25/50/75/100% — once each.
- Return after long absence — one warm greeting, no absence count.
- Start/end of month — small ritual.
- After recording a transaction: glance only, no text. (This is
  Pocketly's "lesson complete" moment; Pocky is absent there today.)

Silence rules: during tasks (forms, filters with results, reports,
settings), serious states (overdue, sync errors, destructive confirms),
and after bubble dismissal (back-off).

Memory (local, simple facts only, asymmetric):
- Remember positive/neutral: cumulative pet count (reactions evolve at
  thresholds), days together (cumulative, never streak/loss),
  milestones reached, first day.
- Never remember/count negatives: missed days, bad habits, spending
  behavior. No financial-behavior memory ("you often snack-buy") —
  that reads as surveillance and slides into advice.
- Pocky reacts to states/feelings, never suggests financial actions;
  mood is never a financial-health score.

Bubble voice (3 registers: playful / calm-warning / silent-serious):
- May mock itself or neutral situations; never the user's decisions
  or financial condition. One idea per bubble, max ~2 short lines,
  exclamation rare and zero in warnings, no imperatives ("harus",
  "sebaiknya kurangi"), questions instead of instructions.
- Good examples: "Udah kucari sampai pojok saku, nggak ada. Coba kata
  lain?" / "Checked every corner of the pocket. Try another word?";
  "Ada satu anggaran yang udah mepet. Mau lihat bareng?" /
  "One of your budgets is getting close to its limit. Want a quick look?"
- Avoid praise-as-morality ("Hebat, kamu hemat banget!"), guilt,
  "Dompetnya nangis", savings rankings, sarcasm in negative states.

Attachment without gimmick: test every feature for cause + continuity
+ restraint. Healthy: pocket-contents running gag (non-financial
findings), remembering milestones, real-world contextual reactions
(payday, month-end, local holidays — no shopping hype), rare name use
(never with masked amounts). Gimmicks: random animations, gacha/
collections, push notifications from Pocky, tiny repeating tip pools
(use ~8–12 variants per situation, shuffled without near repeats).

Never copy from Duolingo: streaks/loss aversion, guilt trips,
leagues/rankings, mascot-as-upsell/paywall face, engagement
optimization, rewards for logging quantity. Never copy from GitHub:
emblem-only presence (Pocky's current failure mode is exactly this).
Success metric is calmer users with accurate data — measurable via
pet ratio, bubble-dismiss ratio, % users in Diam mode, Pocky mentions
in feedback.

First three steps if adopted: (1) transaction-record micro-reaction
(glance only) + fixed dashboard home slot; (2) the four bubble
triggers above with cooldown/back-off; (3) local cumulative memory
(days together, pet count, milestones) with zero negative memory.

## Addendum 2 — Display channels (Claude consultation 2, 2026-12-10)

Inline-in-card is only 1 of 17 real mascot display modes, grouped in
6 families: (A) ambient residence — home slot, splash/lock/icon,
widget/Live Activity; (B) reacting to user actions — micro-reaction,
completion/milestone takeover; (C) reacting to system conditions —
empty state, error/404/offline, loading personality; (D) speaking —
onboarding/tour, insight narrator, companion chat/voice panel;
(E) periodic rituals — recap, seasonal skins; (F) leaving the app —
push/email persona, share-out, care-loop/customization, easter eggs.
Corrections to our assumptions: seasonal is a *skin* (a layer on any
channel), not a channel; chat panel and insight narrator look alike
but carry very different risk (open questions vs one-way narration).

One shared "presence budget" per session across ALL channels (e.g.
1 unprompted bubble, a few glances, 1 takeover for a rare moment);
if a milestone and a recap land in the same session, one yields.
Without this, individually-reasonable features stack into noise.

Recommended for Pocketly next (beyond home slot + inline empties):
1. **Micro-reaction on completed actions** — glance only, no text,
   no celebration of spending; highest frequency, lowest risk; this
   is what makes Pocky feel reactive rather than present.
2. **Monthly recap** (+ number-free share card) — the one place
   narration may run slightly longer because the user came to
   reflect; no month-over-month number comparisons; respect masking.
3. **One-time onboarding** — introduce Pocky after login (login page
   stays mascot-free), ask language + Rame/Santai/Diam level, explain
   amount-masking. One-shot, easily dismissed, never repeated.
4. **Personality in failure moments** — 404/offline may be playful
   (Pocky lost, hole in pocket); sync/data errors stay calm and flat,
   zero humor. The contrast itself proves Pocky reads the room.

Deferred/avoid for now: chat panel and insight narrator (invite
financial advice; revisit only with an accurate insights engine, and
then Pocky points rather than analyzes); widgets/Live Activities
(need native wrapper, lock-screen privacy); push persona (guilt-trip
and permission sensitivity — functional notifications first); loading
personality (finance = speed is competence); care-loop mechanics
(guilt/gacha pull — if customization, light cumulative-unlock only);
seasonal skins (small accessories on safe days only, no shopping
hype 11.11/12.12); easter eggs (free to sprinkle anytime, never a
strategy).

Most talkable modes (surprise × emotion × specificity × shareability):
unexpected failure-moment appearances, rare milestone takeovers,
recap + share cards, and hidden conditional reactions (sleepy at
2am, payday reactions — "try opening it at 2am" discoveries).
Routine micro-reactions are rarely talked about but work
subconsciously; measure that channel by "not turned off", not by
stories.

## Addendum 4 — Floating redesign (Claude consultation 3, 2026-12-10)

Diagnosis of v1 floating (user-reported: peek reads as a bug,
long-press side-switch feels bad, corner × invisible, floating feels
inert): timer-based peek without a visible cause is exactly the
Clippy failure — a small translation with no pose change, no occluder,
fixed rhythm reads as layout glitch, not a creature. Aliveness comes
from FACE and CAUSE, not position.

Remove: timer peek cycle, long-press side switch, tiny corner ×,
any wander/follow-finger motion.

Dock redesign ("pocket lip"): a small pocket-mouth element fixed at
the dock edge; Pocky lives inside it. Resting = head+eyes peeking
~40% above the lip; peek = rises to ~75% with one hand holding the
lip, body tilted 8–12° toward the referenced content. Sequence:
anticipation (still, eyes glance at user, 150–250ms) → rise
(350–450ms ease-out, slight overshoot) → hold 2–4s → descend
(faster, ease-in). Peek ONLY with a readable cause (bill due
tomorrow, budget threshold, scroll-stop return, first route visit);
never on a timer. Eyes carry 80% of the peek read.

Side switching: primary path is a labeled button in the bubble
footer ("Pindah sisi") and in Settings — not a gesture. Optional
later: snap-drag with magnet edges (drag = one-way movement past a
12–16px threshold vs pet = touch-in-place/back-and-forth; carried
pose while dragging; y-zone clamped above nav, no-rest-middle).
Auto-move following content is rejected; dim to ~40% opacity over
dense number columns instead.

Dismiss/controls: no corner ×. Bubble gets an in-bubble footer row
(≥44px targets, text-labeled): optional contextual action
("Lihat tagihan") · "Nanti" (close this bubble only) · "Diam dulu"
(sleep until tomorrow, with undo toast). Separate the two intents
close-bubble vs stop-appearing that the × conflated. Swipe bubble
away and tap-outside also close. Every bubble carries the exit, so
control is always one tap away — no hidden gestures needed.

Floating activity repertoire (priority order): (1) lived-in idle —
breathing bob, irregular blink 3–7s, occasional glances at content;
this is the main aliveness source at 56px. (2) Sleep/wake sequence
over long idle (glance → slow blink → yawn → sleep; touch = small
startle awake). (3) Visible hide/show transitions: on keyboard/form/
sheet, duck into the pocket (±200ms) and re-emerge the same way —
sudden disappearance reads as glitch. (4) Scroll-stop return: when
returning from shrink, a small settle bounce (cause is visible).
(5) Pupil follows last touch point (cheap; body stays). (6) Bubble
with one contextual action. (7) Route-change: small head-turn/pose
glance only, bigger accent only on first visit to a route per
session. Rejected: follow-thumb trailing, bottom-edge wandering
(except the deliberate side-switch jump), random timer peek,
free-drag parking over data.

Inline vs floating decision framework (for any future moment):
- Noun test: message about an on-screen object → inline anchor;
  about the user/moment → floating.
- 10-minute test: still true in 10 minutes → status → inline;
  only true now → moment → floating.
- Missed test: if unseen causes harm → must have a persistent inline
  twin; floating may be missed and must never be the sole carrier.
- One body per screen; ideally a handoff (floating reacts, then
  "becomes" the inline mascot in the card) so it feels like one
  character moving through the same world.

Numbers in bubbles (relaxed, mask-aware): non-monetary counts
(transactions, days together, goals done, days to due) always OK;
money amounts only when masking is OFF and the amount is the core of
the message; masked = phrasing without figures; off-screen surfaces
(share/push/lock) never carry amounts. Max 1 number per bubble,
≤~100 chars, formula = fact + Pocky's feeling, never evaluation or
comparison ("lebih boros 20%" banned). Copy stays local templates.

First-session ride-along (replaces onboarding modal): contact 1 at
~5–10s (rise from pocket, wave, one bubble "Hai, aku Pocky. Aku
tinggal di sakuku." + footer "Atur aku · Nanti"); contact 2 is the
first inline empty state (same character, right place — not an
extra contact); contact 3 first successful action gets a glance +
one "first time" line, then quiet. Budget: ≤2 bubbles, 3–5 glances,
≤1 small takeover in the first 3 minutes; ≥30s between bubbles;
ignored first bubble is not repeated that session; first dismiss
auto-drops one presence level without asking. Novelty quota decays
to Santai after the first ~3 sessions.

## Addendum 3 — Floating companion (Claude consultation 2b, implemented)

User decisions overriding Addendum 2 drafts: monthly recap card and
onboarding modal are REMOVED (dashboard page restored; recap deemed
clutter, onboarding deferred — presence lib + level setting stay for
later UI). Bubble numbers rule relaxed per user: counts and the
user's own figures may appear on their own screens; judgments,
comparisons, and imperatives remain banned. Pocky must exist as BOTH
floating and inline, interactive, active from the first session.

Floating state machine (Claude): hidden (suppressed) / docked
(small ~48–64px, edge-peeking, default) / peek (offers, tap opens) /
speaking (bubble 6–8s, pauses on touch, dismissible) / reacting
(0.5–1.5s in place) / takeover (rare milestones) / asleep (night).
One Pocky per screen: inline and floating are the same entity — the
floating one hides while an inline EmptyState mascot is present.
Suppress while: keyboard open or text input focused, forms/sheets,
sensitive settings, sync/error surfaces, fast scroll (shrinks to the
edge). Toasts win over bubbles. Free-drag rejected (scroll conflicts,
can park over data); replaced by persisted left/right snap toggle
(long-press). First-session budget: ≤2 bubbles, 3–5 glances,
≤1 small takeover; ≥30s between bubbles; ignored first bubble is
not repeated that session. Ride-along onboarding (first-appearance
teaching) replaces the modal when it returns.

Implemented: `PockyCompanion` in the (main) layout — fixed
bottom-right above mobile nav (safe-area aware), route-mood map +
night sleepy override, first-contact bubble via presence cooldown,
pet via pointerdown/drag (baked `pet` segment squish), long-press
side flip persisted, `pocky:react` event for glance reactions
(pinned quick-log success dispatches it after confirmed save).
Inline placements (previous phases) unchanged; dashboard recap and
onboarding removed. Trophy segment still pending its Gemini
consistency regeneration (server-stuck request; retry in a fresh
chat with pose references when resumed).
