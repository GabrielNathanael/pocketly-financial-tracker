import { AuditLog } from "@/types/database";
import {
  auditHumanizerHandlers,
  getTxItems,
  sameItems,
  type AuditHumanizerContext,
  type HumanizedAuditLog,
} from "@/lib/utils/audit-humanizer-handlers";

export type { HumanizedAuditLog };

export function humanizeAuditLog(
  log: AuditLog,
  lang: "id" | "en" = "id",
  timeZone: string = "UTC",
): HumanizedAuditLog {
  const ctx: AuditHumanizerContext = {
    log,
    lang,
    isId: lang === "id",
    table: log.table_name,
    timeZone,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    oldVal: (log.old_values || {}) as Record<string, any>,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    newVal: (log.new_values || {}) as Record<string, any>,
    getTxItems,
    sameItems,
  };

  for (const handler of auditHumanizerHandlers) {
    const result = handler(ctx);
    if (result) return result;
  }

  // Unreachable: handleUnknownAuditLog always returns a result.
  throw new Error("Unhandled audit log entry");
}
