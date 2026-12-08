import { cache } from "react";
import { createServerSupabaseClient } from "@/lib/supabase/server";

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
export const getCachedAuthClient = cache(async () => {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return { supabase, user };
});
