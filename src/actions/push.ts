"use server";

import { createServerSupabaseClient } from "@/lib/supabase/server";

export type PushSubscriptionInput = {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
};

/**
 * Stores (or refreshes) the current device's Web Push subscription for the
 * signed-in user. The browser subscription itself lives in the client; this
 * row is what the notification cron uses to reach the device.
 */
export async function savePushSubscription(input: PushSubscriptionInput) {
  if (!input?.endpoint || !input.keys?.p256dh || !input.keys?.auth) {
    return { error: "Subscription tidak valid" };
  }

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (supabase.from("push_subscriptions") as any).upsert(
    {
      user_id: user.id,
      endpoint: input.endpoint,
      p256dh: input.keys.p256dh,
      auth: input.keys.auth,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id,endpoint" },
  );

  if (error) return { error: error.message };
  return { success: true };
}

/** Removes the current device's subscription (after the browser unsubscribes). */
export async function deletePushSubscription(endpoint: string) {
  if (!endpoint) return { error: "Endpoint tidak valid" };

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (supabase.from("push_subscriptions") as any)
    .delete()
    .eq("user_id", user.id)
    .eq("endpoint", endpoint);

  if (error) return { error: error.message };
  return { success: true };
}
