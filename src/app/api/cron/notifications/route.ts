import { NextRequest } from "next/server";
import { handleCronNotifications } from "@/lib/push/notification-cron";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  return handleCronNotifications(req);
}
