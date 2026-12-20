import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Attribution context for writes executed by Pocky.
 *
 * A confirmed Pocky action runs in-process through ordinary domain server
 * actions, each creating its own Supabase client. While the context below is
 * active, `createServerSupabaseClient` stamps every request with
 * `x-pocky-source` (and `x-pocky-action-id` when known), and migration 071's
 * column defaults turn those PostgREST headers into `audit_logs.source` /
 * `audit_logs.pocky_action_id`.
 *
 * AsyncLocalStorage is the right fit in the Next.js Node runtime: the context
 * follows the async call chain of ONE action execution and can never leak into
 * another request (unlike a session-level database GUC).
 */
export interface PockyAuditSource {
  /** `pocky_messages.id` of the confirmed action card, when known. */
  actionId?: string;
}

const auditSourceStorage = new AsyncLocalStorage<PockyAuditSource>();

/** Runs `fn` (sync or async) with the Pocky attribution context active. */
export function runWithPockyAuditSource<T>(
  source: PockyAuditSource,
  fn: () => T,
): T {
  return auditSourceStorage.run(source, fn);
}

/** The active attribution context, or undefined outside a Pocky action. */
export function getPockyAuditSource(): PockyAuditSource | undefined {
  return auditSourceStorage.getStore();
}
