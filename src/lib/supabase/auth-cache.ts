import { cache } from "react";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getPockyAuditSource } from "@/lib/pocky/audit-source";

/**
 * Shared per-request auth client for server reads.
 *
 * React `cache()` memoizes for ONE server request only: the client and the
 * `auth.getUser()` network validation are created once and shared by every
 * read action participating in that request (layout batch, page fetches,
 * currency-context, timezone helpers). A fresh request always re-validates,
 * so this never serves a stale identity or leaks across users/requests —
 * it only removes the repeated identical validation calls that previously
 * cost one `auth.getUser()` round-trip per action (7–14× per cold load).
 */
const getCachedClient = cache(async () => {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return { supabase, user };
});

/**
 * While a Pocky action executes, the client must carry the attribution
 * headers (migration 071). The cached client was created earlier in the same
 * request without them, so the cache is bypassed and a fresh client is built
 * through the same path. Outside that context behavior is unchanged.
 */
export async function getCachedAuthClient() {
  if (getPockyAuditSource()) {
    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    return { supabase, user };
  }
  return getCachedClient();
}
