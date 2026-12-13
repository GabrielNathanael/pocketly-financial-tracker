import { sendNotification, setVapidDetails } from "web-push";

export type PushPayload = {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  icon?: string;
  badge?: string;
};

export type PushTarget = {
  endpoint: string;
  p256dh: string;
  auth: string;
};

export const DEFAULT_PUSH_ICON = "/mascot/pocky-192.png";
export const DEFAULT_PUSH_BADGE = "/mascot/pocky-badge-96.png";

let configured = false;

export function isPushConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY,
  );
}

function ensureConfigured(): boolean {
  if (configured) return true;
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  // An https URL is a valid VAPID subject, so the app domain is a safe default.
  const subject =
    process.env.VAPID_SUBJECT || "https://pocketly.gabrielnathanael.com";
  if (!publicKey || !privateKey) return false;
  setVapidDetails(subject, publicKey, privateKey);
  configured = true;
  return true;
}

export type SendPushResult =
  | { ok: true }
  | { ok: false; expired: boolean; statusCode?: number; reason: string };

/**
 * Sends one Web Push message. `expired` marks endpoints the push service
 * says are gone (404/410) so the cron can prune them.
 */
export async function sendPush(
  target: PushTarget,
  payload: PushPayload,
): Promise<SendPushResult> {
  if (!ensureConfigured()) {
    return { ok: false, expired: false, reason: "not_configured" };
  }

  try {
    await sendNotification(
      {
        endpoint: target.endpoint,
        keys: { p256dh: target.p256dh, auth: target.auth },
      },
      JSON.stringify(payload),
      { TTL: 60 * 60 * 12 },
    );
    return { ok: true };
  } catch (err) {
    const statusCode = (err as { statusCode?: number }).statusCode;
    return {
      ok: false,
      expired: statusCode === 404 || statusCode === 410,
      statusCode,
      reason: err instanceof Error ? err.message : "send_failed",
    };
  }
}
