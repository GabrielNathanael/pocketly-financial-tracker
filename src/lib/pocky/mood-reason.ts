/**
 * Signal-driven mood + spoken reason for the floating Pocky companion.
 *
 * Priority (highest first): overdue bills -> alarm, over-limit budgets ->
 * worried, night -> sleepy, goal progress -> proud (Dashboard/Goals only),
 * otherwise idle. Near-limit budgets and bills due tomorrow stay bubble-only
 * (they surface as a soft note in the idle reason, never a mood change).
 *
 * Pure and fetch-free: every input is the already-fetched PockySignals
 * snapshot (counts/names/percentages only, never amounts), the pathname,
 * the effective-zone night flag, and any temporary mood override.
 */

export interface PockySignalLike {
  overdueCount: number;
  dueTomorrowCount: number;
  overBudgets: string[];
  nearBudgets: { name: string; pct: number }[];
  goalHalf: string[];
  goalDone: string[];
}

export type PockyOverrideSource = "react" | "wave" | "signal" | "manual" | "idle-sleepy";

export interface PockyOverrideLike {
  mood: string;
  source?: PockyOverrideSource;
}

export type PockyReasonTier =
  | "alarm"
  | "worried"
  | "sleepy-night"
  | "sleepy-idle"
  | "proud-half"
  | "proud-done"
  | "idle-near"
  | "idle-due"
  | "idle-clear"
  | "idle-loading"
  | "success"
  | "wave"
  | "manual";

export type PockyExplainedMood =
  | "idle"
  | "sleepy"
  | "proud"
  | "happy"
  | "celebrate"
  | "alarm"
  | "worried";

export interface PockyReasonLine {
  id: string;
  en: string;
}

export interface PockyExplanation {
  mood: PockyExplainedMood;
  tier: PockyReasonTier;
  /** Stable identity of the underlying cause; pet-sequence resets when it changes. */
  key: string;
  /**
   * [full reason, short confirmation, playful reminder, ...playful rotations].
   * `idle-clear` has no status to report, so its lines are the playful
   * rotations only — a poke/pet there still gets a rotating playful line
   * instead of silence.
   */
  lines: PockyReasonLine[];
}

const PLAYFUL_ROTATIONS: PockyReasonLine[] = [
  { id: "Hehe, geli!", en: "Hehe, tickles!" },
  { id: "Pocky suka dielus.", en: "Pocky loves pets." },
  { id: "Ehehe... lanjut saja!", en: "Ehehe... keep going!" },
  { id: "Aku temani di sini ya.", en: "I'm right here with you." },
];

function lines(
  full: PockyReasonLine,
  short: PockyReasonLine,
  playful: PockyReasonLine,
): PockyReasonLine[] {
  return [full, short, playful, ...PLAYFUL_ROTATIONS];
}

function tierLines(
  tier: PockyReasonTier,
  p: {
    overdueCount: number;
    dueTomorrowCount: number;
    overName: string;
    nearName: string;
    nearPct: number;
    halfName: string;
    doneName: string;
  },
): PockyReasonLine[] {
  switch (tier) {
    case "alarm":
      return lines(
        {
          id: `Duh, ada ${p.overdueCount} tagihan yang sudah lewat jatuh tempo. Cek Pusat Tagihan ya.`,
          en: `Oh no, ${p.overdueCount} overdue bill${p.overdueCount > 1 ? "s" : ""} — check Due Center.`,
        },
        {
          id: `Iya, masih ${p.overdueCount} tagihan itu. Belum beres.`,
          en: `Still those ${p.overdueCount} bill${p.overdueCount > 1 ? "s" : ""}. Not sorted yet.`,
        },
        {
          id: "Hehe, geli... tapi tagihannya dicek dulu ya.",
          en: "Hehe, tickles... but let's check those bills first.",
        },
      );
    case "worried":
      return lines(
        {
          id: `Duh, budget ${p.overName} sudah lewat batas. Pelan-pelan ya.`,
          en: `Oh no, the ${p.overName} budget is over its limit. Easy now.`,
        },
        { id: "Masih lewat... Pelan-pelan saja ya.", en: "Still over... easy now." },
        {
          id: "Geli sih... tapi angkanya dicek dulu ya.",
          en: "Ticklish, yes... but let's recheck those numbers first.",
        },
      );
    case "sleepy-night":
      return lines(
        { id: "Ngantuk nih... Sudah malam, istirahat dulu ya.", en: "Sleepy now... It's late, time to rest." },
        { id: "Masih ngantuk... Sebentar lagi aku tidur ya.", en: "Still sleepy... I'll drift off soon." },
        {
          id: "Hehe... jangan diganggu terus, aku ngantuk.",
          en: "Hehe... don't keep poking me, I'm sleepy.",
        },
      );
    case "sleepy-idle":
      return lines(
        { id: "Kamu lama diam saja, aku jadi ngantuk.", en: "You've been quiet a while, so I'm sleepy." },
        { id: "Masih ngantuk nih...", en: "Still sleepy..." },
        { id: "Hehe... jangan diganggu terus ya.", en: "Hehe... don't keep poking me." },
      );
    case "proud-half":
      return lines(
        { id: `Ikut senang deh. Goal ${p.halfName} sudah setengah jalan.`, en: `So nice — the ${p.halfName} goal is halfway there.` },
        { id: `Iya, ${p.halfName} sudah setengah jalan. Sedikit lagi.`, en: `Yes, ${p.halfName} is halfway there. Almost there.` },
        { id: "Hehe, geli... nanti lanjutkan ya.", en: "Hehe, tickles... keep it up later." },
      );
    case "proud-done":
      return lines(
        { id: `Asyik! Goal ${p.doneName} akhirnya tercapai.`, en: `Yes! The ${p.doneName} goal is finally reached.` },
        { id: `Iya, ${p.doneName} sudah tercapai. Keren ya.`, en: `Yes, ${p.doneName} is reached. Amazing.` },
        { id: "Hehe, geli... senang deh.", en: "Hehe, tickles... so happy." },
      );
    case "idle-near":
      return lines(
        {
          id: `Aku masih santai kok. Cuma budget ${p.nearName} sudah ${p.nearPct}%. Hati-hati ya.`,
          en: `I'm still calm. Just ${p.nearName} is already at ${p.nearPct}%. Careful now.`,
        },
        {
          id: `Masih santai. Budget ${p.nearName} sudah ${p.nearPct}%.`,
          en: `Still calm. ${p.nearName} is at ${p.nearPct}%.`,
        },
        {
          id: `Hehe... hati-hati ya, budget ${p.nearName} sudah ${p.nearPct}%.`,
          en: `Hehe... careful, ${p.nearName} is at ${p.nearPct}%.`,
        },
      );
    case "idle-due":
      return lines(
        {
          id: `Aku santai kok. Tapi besok ada ${p.dueTomorrowCount} tagihan.`,
          en: `I'm calm. But ${p.dueTomorrowCount} bill${p.dueTomorrowCount > 1 ? "s are" : " is"} due tomorrow.`,
        },
        {
          id: `Masih santai. Besok ada ${p.dueTomorrowCount} tagihan ya.`,
          en: `Still calm. ${p.dueTomorrowCount} bill${p.dueTomorrowCount > 1 ? "s" : ""} due tomorrow.`,
        },
        {
          id: `Hehe... besok ada ${p.dueTomorrowCount} tagihan, ingat ya.`,
          en: `Hehe... ${p.dueTomorrowCount} bill${p.dueTomorrowCount > 1 ? "s" : ""} tomorrow, remember.`,
        },
      );
    case "idle-loading":
      return lines(
        { id: "Sebentar ya, aku cek dulu.", en: "Just a moment, let me check." },
        { id: "Sebentar, masih aku cek.", en: "Hang on, still checking." },
        { id: "Hehe... sebentar ya.", en: "Hehe... one moment." },
      );
    case "success":
      return lines(
        { id: "Asyik, barusan berhasil!", en: "Yay, that just worked!" },
        { id: "Iya, barusan berhasil kok.", en: "Yes, it just worked." },
        { id: "Hehe... asyik kan?", en: "Hehe... nice, right?" },
      );
    case "wave":
      return lines(
        {
          id: "Hehe, kamu sudah diam sebentar, jadi aku sapa.",
          en: "Hehe, hi there — you've been quiet a bit.",
        },
        { id: "Masih menyapa nih...", en: "Still saying hi..." },
        { id: "Hehe, geli... Aku temani di sini ya.", en: "Hehe, tickles... I'm right here with you." },
      );
    case "manual":
      return lines(
        { id: "Aku lagi ganti-ganti ekspresi saja nih.", en: "I'm just trying on expressions." },
        { id: "Iya, lagi coba ekspresi lain.", en: "Yes, trying a different expression." },
        { id: "Hehe, geli... sudah ya ekspresinya?", en: "Hehe, tickles... done with expressions?" },
      );
    case "idle-clear":
    default:
      // Nothing to explain: no overdue bills, no budget pressure, no
      // deadline. No status report, but a poke/pet still gets a playful
      // line (rotating) rather than silence — otherwise the only bubble
      // heard in this state is the fixed double-tap "Boop.".
      return [...PLAYFUL_ROTATIONS];
  }
}

export function buildPockyExplanation(input: {
  signals: PockySignalLike | null;
  pathname: string;
  isNight: boolean;
  override?: PockyOverrideLike | null;
}): PockyExplanation {
  const sig = input.signals;
  const p = {
    overdueCount: sig?.overdueCount ?? 0,
    dueTomorrowCount: sig?.dueTomorrowCount ?? 0,
    overName: sig?.overBudgets[0] ?? "",
    nearName: sig?.nearBudgets[0]?.name ?? "",
    nearPct: sig?.nearBudgets[0]?.pct ?? 0,
    halfName: sig?.goalHalf[0] ?? "",
    doneName: sig?.goalDone[0] ?? "",
  };

  const make = (mood: PockyExplainedMood, tier: PockyReasonTier, key: string): PockyExplanation => ({
    mood,
    tier,
    key,
    lines: tierLines(tier, p),
  });

  // Signal-derived base mood (no override).
  const derived = ((): PockyExplanation => {
    if (!sig) {
      return make(input.isNight ? "sleepy" : "idle", "idle-loading", "loading");
    }
    if (p.overdueCount > 0) {
      return make("alarm", "alarm", `alarm:${p.overdueCount}`);
    }
    if (p.overName) {
      return make("worried", "worried", `worried:${p.overName}`);
    }
    if (input.isNight) {
      return make("sleepy", "sleepy-night", "sleepy-night");
    }
    const proudScoped =
      input.pathname.startsWith("/dashboard") || input.pathname.startsWith("/goals");
    if (proudScoped && p.halfName) {
      return make("proud", "proud-half", `proud-half:${p.halfName}`);
    }
    if (proudScoped && p.doneName) {
      return make("proud", "proud-done", `proud-done:${p.doneName}`);
    }
    if (p.dueTomorrowCount > 0) {
      return make("idle", "idle-due", `idle-due:${p.dueTomorrowCount}`);
    }
    if (p.nearName) {
      return make("idle", "idle-near", `idle-near:${p.nearName}:${p.nearPct}`);
    }
    return make("idle", "idle-clear", "idle-clear");
  })();

  const ov = input.override;
  if (!ov || ov.mood === "pet" || ov.mood === "carried") {
    return derived;
  }

  if (ov.source === "manual") {
    return make(ov.mood as PockyExplainedMood, "manual", `manual:${ov.mood}`);
  }
  // Reactions and idle gestures never talk over a signal mood: while the
  // underlying signals are alarm/worried, the spoken reason stays that.
  if (
    (derived.tier === "alarm" || derived.tier === "worried") &&
    ov.source !== "signal"
  ) {
    return derived;
  }
  if (ov.source === "idle-sleepy") {
    return make("sleepy", "sleepy-idle", "sleepy-idle");
  }
  if (ov.source === "wave") {
    return make(ov.mood as PockyExplainedMood, "wave", "wave");
  }
  if (ov.source === "react" || ov.source === "signal") {
    // A celebrate tied to a just-finished goal keeps the concrete reason.
    if (ov.mood === "celebrate" && p.doneName) {
      return make("celebrate", "proud-done", `proud-done:${p.doneName}`);
    }
    if (derived.mood === ov.mood) {
      return derived;
    }
    if (
      (derived.tier === "proud-half" || derived.tier === "proud-done") &&
      (ov.mood === "proud" || ov.mood === "celebrate")
    ) {
      return { ...derived, mood: ov.mood as PockyExplainedMood };
    }
    return make(ov.mood as PockyExplainedMood, "success", `success:${ov.mood}`);
  }

  // Source-less happy/celebrate overrides (legacy paths) read as success.
  if (ov.mood === "happy" || ov.mood === "celebrate") {
    return make(ov.mood, "success", `success:${ov.mood}`);
  }
  return derived;
}
