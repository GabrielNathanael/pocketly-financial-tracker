import { NextRequest } from "next/server";
import { handleCronNotifications } from "@/lib/push/notification-cron";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Weekly income/expense report. Scheduled daily by Vercel cron (Hobby allows
 * one run per day) and gated to each user's local Monday inside the handler.
 */
export async function GET(req: NextRequest) {
  return handleCronNotifications(req, {
    mode: "weekly",
    weekdayOnlyMonday: true,
  });
}
