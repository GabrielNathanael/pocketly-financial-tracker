/**
 * Reply language for Pocky's deterministic template text (agent plan phase 2).
 *
 * The app language is only a default: a user with an Indonesian UI may write in
 * English, so template replies (balances, spending, draft intros, FAQ...) follow
 * the language of the message itself. Detection is conservative and returns
 * null for short/mixed messages - only then does the app language apply.
 *
 * Pure wrapper around detectMessageLanguage so the rule is unit-testable.
 */

import { detectMessageLanguage } from "./language.ts";

/** Language for template text: the message's own language, else the app one. */
export function templateLanguageFor(
  message: string,
  appLanguage: "id" | "en",
): "id" | "en" {
  return detectMessageLanguage(message) ?? appLanguage;
}
