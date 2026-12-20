/**
 * Consent is stored per account (`user_settings.pocky_consent_at`, migration
 * 079) with localStorage kept only as a fast mirror. This decides what the
 * chat sheet does after comparing the two, so the whole matrix stays pure and
 * testable:
 *
 *   server consented             -> "consented"
 *   server not, local not        -> "prompt" (consent card)
 *   server not, local consented  -> "migrate" (grant once, then decide)
 *   migration succeeded          -> "consented"
 *   migration failed             -> "prompt" (never proceed silently)
 */
export type PockyConsentDecision = "consented" | "migrate" | "prompt";

export function decidePockyConsent(input: {
  serverConsented: boolean;
  localConsented: boolean;
  /** Outcome of the one-time legacy migration, when one was attempted. */
  migration?: "succeeded" | "failed";
}): PockyConsentDecision {
  if (input.serverConsented) return "consented";
  if (!input.localConsented) return "prompt";
  if (input.migration === "succeeded") return "consented";
  if (input.migration === "failed") return "prompt";
  return "migrate";
}
