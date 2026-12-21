/**
 * Retry policy for a failed Undo restore (pure: no imports, node-testable).
 *
 * The undo claim (pocky_action_receipts.undone_at) is what stops a second Undo
 * tap from restoring the same action twice. When a restore fails, the claim may
 * only be cleared again when a retry is provably harmless:
 * - the error proves the restore stopped before its first write, or
 * - the restore path is retry-safe: an update re-applies the same captured
 *   values, deleting a row the receipt created targets the same entity, and
 *   the snapshot restores persist their progress in the receipt so a retry
 *   continues instead of starting over.
 *
 * The plain create restores (a deleted row re-created through its domain
 * create action) persist nothing: a retry can insert the row twice (duplicate
 * money rows) or move a transfer balance twice. For those an uncertain failure
 * keeps the claim and reports "may have partially restored, check the data".
 */

/**
 * Snapshot modules whose delete-restore stores its progress in the receipt
 * (restored ids / replayed rows), so a retry resumes exactly where the last
 * attempt stopped instead of re-creating anything.
 */
const PROGRESS_RESTORE_MODULES = new Set([
  "goalDelete",
  "goalDepositDelete",
  "accountDelete",
  "categoryDelete",
  "debtDelete",
  "debtPaymentDelete",
  "stockTradeDelete",
  "cryptoTradeDelete",
  "etfTradeDelete",
]);

/**
 * COPY keys of errors that prove nothing was written: payload/snapshot checks
 * and guards that return before the first insert/update/RPC in every restore
 * path. Everything else - a domain action error, a storage failure - may have
 * written, because a returned error is not proof of no write.
 */
export const UNDO_PRE_WRITE_COPY_KEYS = [
  "invalidPayload",
  "notUndoable",
  "tagRuleSlotTaken",
  "budgetSlotTaken",
  "goalDepositRestorePaused",
] as const;

/**
 * Whether a retry after a failure of this restore path is harmless.
 * Conservative on purpose: an unknown snapshot module is treated like the
 * plain create restores (not retry-safe).
 */
export function undoRetryIsSafe(input: {
  /** Receipt action: "create" | "update" | "delete". */
  action: string;
  /** Snapshot module of the receipt, when one could be read. */
  snapshotModule: string | null;
}): boolean {
  // An update writes the same captured values again: idempotent.
  if (input.action === "update") return true;
  // A create receipt deletes the row it made: a retry targets that row again.
  if (input.action !== "delete") return true;
  return (
    input.snapshotModule !== null && PROGRESS_RESTORE_MODULES.has(input.snapshotModule)
  );
}

/**
 * Whether a failed restore must keep the undo claim: only when it may have
 * written AND a retry could duplicate that write. `preWriteErrors` are the
 * localized texts of UNDO_PRE_WRITE_COPY_KEYS.
 */
export function undoFailureKeepsClaim(input: {
  action: string;
  snapshotModule: string | null;
  /** The user-facing error the restore returned (undefined on a throw). */
  error: string | undefined;
  preWriteErrors: readonly string[];
}): boolean {
  if (!input.error) return false;
  if (input.preWriteErrors.includes(input.error)) return false;
  return !undoRetryIsSafe(input);
}
