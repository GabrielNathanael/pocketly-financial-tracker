"use client";

import { useEffect } from "react";
import { createClient } from "@/lib/supabase/client";
import { setPinnedTemplatesScope } from "@/lib/storage/pinned-templates";
import { setStorageScopeUserId } from "@/lib/storage/form-draft";

/**
 * Keeps the in-memory pinned-template store scoped to the logged-in user.
 * Renders nothing and only listens for authentication changes.
 */
export function PinnedTemplatesAuthSync() {
  useEffect(() => {
    const supabase = createClient();

    // Set the initial scope from whatever session already exists.
    // The storage scope is set first so subscribers reacting to the
    // pinned-templates scope change already read/write scoped keys.
    supabase.auth.getSession().then(({ data: { session } }) => {
      setStorageScopeUserId(session?.user?.id ?? null);
      setPinnedTemplatesScope(session?.user?.id ?? null);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      setStorageScopeUserId(session?.user?.id ?? null);
      setPinnedTemplatesScope(session?.user?.id ?? null);
    });

    return () => subscription.unsubscribe();
  }, []);

  return null;
}
