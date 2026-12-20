/**
 * Pure rate-limit helpers for Pocky AI (no DB, no clock reads).
 *
 * Callers pass the last message timestamp and today's request counter from
 * pocky_messages / pocky_usage; these helpers only do the arithmetic, so they
 * are trivially testable and usable on both server and client.
 */

import { POCKY_LIMITS } from "./types.ts";

/**
 * How long the user still has to wait before sending another message.
 * Returns 0 when there is no previous message or the cooldown has elapsed.
 */
export function cooldownRemainingMs(
  lastMessageAt: number | null,
  now: number,
  cooldownMs: number = POCKY_LIMITS.cooldownMs,
): number {
  if (lastMessageAt === null) return 0;
  return Math.max(0, cooldownMs - (now - lastMessageAt));
}

/** True while the per-message cooldown is still running. */
export function isOnCooldown(
  lastMessageAt: number | null,
  now: number,
  cooldownMs: number = POCKY_LIMITS.cooldownMs,
): boolean {
  return cooldownRemainingMs(lastMessageAt, now, cooldownMs) > 0;
}

/** True once today's request count has reached the daily cap. */
export function isDailyLimitReached(
  todayRequests: number,
  maxPerDay: number = POCKY_LIMITS.maxPerDay,
): boolean {
  return todayRequests >= maxPerDay;
}

/**
 * Trim and cap a user message. Slices by code point so an emoji is never cut
 * into a broken surrogate pair.
 */
export function clampPockyMessage(
  text: string,
  maxLength: number = POCKY_LIMITS.maxMessageLength,
): string {
  if (maxLength <= 0) return "";
  const trimmed = text.trim();
  const chars = Array.from(trimmed);
  return chars.length <= maxLength ? trimmed : chars.slice(0, maxLength).join("");
}
