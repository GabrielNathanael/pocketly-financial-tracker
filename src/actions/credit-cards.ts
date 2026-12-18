"use server";

import { getCachedAuthClient } from "@/lib/supabase/auth-cache";
import {
  computeStatements,
  nextUnpaidStatement,
  type PaymentRowInput,
  type StatementComputed,
  type StatementRowInput,
  type StatementStatus,
} from "@/lib/credit-cards/recompute";
import { transferDestinationAmount } from "@/lib/credit-cards/process";
import { getTodayDateStringInTimeZone } from "@/lib/utils/date";
import { getUserTimeZone } from "@/lib/utils/timezone-server";
import type { Account, CreditCardStatement } from "@/types/database";

/**
 * One card in the due center: the oldest unpaid statement plus the card's
 * live balance/limit. Imported by the due-center UI, keep the shape stable.
 */
export interface CreditCardDueItem {
  accountId: string;
  accountName: string;
  currency: string;
  statementId: string;
  periodEnd: string;
  totalDue: number;
  minPayment: number;
  remaining: number;
  dueDate: string;
  status: "open" | "partial" | "overdue";
  creditLimit: number | null;
  currentBalance: number;
}

/** One row of a card's statement history with computed payment state. */
export interface CreditCardStatementHistoryItem {
  id: string;
  periodStart: string;
  periodEnd: string;
  statementBalance: number;
  minPayment: number;
  dueDate: string;
  interestCharged: number;
  lateFee: number;
  totalDue: number;
  paidAmount: number;
  remaining: number;
  status: StatementStatus;
}

interface CardPaymentTransfer {
  id: string;
  to_account_id: string;
  transfer_date: string;
  amount: number;
  net_amount: number | null;
  exchange_rate_used: number | null;
}

function dateOnly(value: string | null | undefined): string {
  return String(value ?? "").slice(0, 10);
}

function statementInput(row: CreditCardStatement): StatementRowInput {
  return {
    id: row.id,
    periodEnd: dateOnly(row.period_end),
    statementBalance: Number(row.statement_balance),
    interestCharged: Number(row.interest_charged),
    lateFee: Number(row.late_fee),
    dueDate: dateOnly(row.due_date),
  };
}

function paymentsFromTransfers(
  transfers: CardPaymentTransfer[],
): PaymentRowInput[] {
  return transfers.map((transfer) => ({
    id: transfer.id,
    date: dateOnly(transfer.transfer_date),
    amount: transferDestinationAmount({
      amount: Number(transfer.amount),
      netAmount: transfer.net_amount,
      exchangeRateUsed: transfer.exchange_rate_used,
    }),
  }));
}

/**
 * Credit cards with an unpaid statement, oldest statement first per card.
 * Scoped to the authenticated user through RLS + explicit user_id filters.
 */
export async function getCreditCardsForDueCenter(): Promise<
  CreditCardDueItem[]
> {
  const { supabase, user } = await getCachedAuthClient();
  if (!user) return [];

  const { data: accountRows, error: accountsError } = await supabase
    .from("accounts")
    .select("*")
    .eq("user_id", user.id)
    .eq("type", "credit_card")
    .eq("is_active", true);
  if (accountsError) {
    console.error("Error fetching credit card accounts:", accountsError);
    return [];
  }

  const cards = (accountRows ?? []) as Account[];
  if (cards.length === 0) return [];
  const cardIds = cards.map((card) => card.id);

  const [statementsRes, transfersRes] = await Promise.all([
    supabase
      .from("credit_card_statements")
      .select("*")
      .eq("user_id", user.id)
      .in("account_id", cardIds),
    supabase
      .from("transfers")
      .select(
        "id, to_account_id, transfer_date, amount, net_amount, exchange_rate_used",
      )
      .eq("user_id", user.id)
      .in("to_account_id", cardIds),
  ]);
  if (statementsRes.error) {
    console.error(
      "Error fetching credit card statements:",
      statementsRes.error,
    );
    return [];
  }
  if (transfersRes.error) {
    console.error("Error fetching card payments:", transfersRes.error);
    return [];
  }

  const statements = (statementsRes.data ?? []) as CreditCardStatement[];
  const transfers = (transfersRes.data ?? []) as CardPaymentTransfer[];
  const today = getTodayDateStringInTimeZone(await getUserTimeZone());

  const items: CreditCardDueItem[] = [];
  for (const card of cards) {
    const cardStatements = statements.filter(
      (statement) => statement.account_id === card.id,
    );
    if (cardStatements.length === 0) continue;

    const payments = paymentsFromTransfers(
      transfers.filter((transfer) => transfer.to_account_id === card.id),
    );
    const computed: StatementComputed[] = computeStatements(
      cardStatements.map(statementInput),
      payments,
      today,
    );
    const next = nextUnpaidStatement(computed);
    if (!next) continue;
    const statement = cardStatements.find((row) => row.id === next.id);
    if (!statement) continue;

    items.push({
      accountId: card.id,
      accountName: card.name,
      currency: card.currency,
      statementId: next.id,
      periodEnd: dateOnly(statement.period_end),
      totalDue: next.totalDue,
      minPayment: Number(statement.min_payment),
      remaining: next.remaining,
      dueDate: dateOnly(statement.due_date),
      // nextUnpaidStatement only returns rows with remaining > 0, so "paid"
      // is unreachable; the fallback keeps the union narrow for the UI.
      status: next.status === "paid" ? "open" : next.status,
      creditLimit: card.credit_limit ?? null,
      currentBalance: Number(card.current_balance),
    });
  }

  return items.sort(
    (a, b) => a.dueDate.localeCompare(b.dueDate) || a.accountName.localeCompare(b.accountName),
  );
}

/**
 * Statement history for one card (latest 24), with FIFO-allocated paid amount,
 * remaining and status. Allocation is computed over every statement so an
 * older unpaid statement can never be skipped, then only the latest page is
 * returned.
 */
export async function getCreditCardStatements(
  accountId: string,
): Promise<CreditCardStatementHistoryItem[]> {
  const { supabase, user } = await getCachedAuthClient();
  if (!user) return [];

  const { data: account, error: accountError } = await supabase
    .from("accounts")
    .select("id")
    .eq("id", accountId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (accountError || !account) return [];

  const [statementsRes, transfersRes] = await Promise.all([
    supabase
      .from("credit_card_statements")
      .select("*")
      .eq("user_id", user.id)
      .eq("account_id", accountId)
      .order("period_end", { ascending: false }),
    supabase
      .from("transfers")
      .select(
        "id, to_account_id, transfer_date, amount, net_amount, exchange_rate_used",
      )
      .eq("user_id", user.id)
      .eq("to_account_id", accountId),
  ]);
  if (statementsRes.error) {
    console.error(
      "Error fetching credit card statement history:",
      statementsRes.error,
    );
    return [];
  }
  if (transfersRes.error) {
    console.error("Error fetching card payments:", transfersRes.error);
  }

  const statements = (statementsRes.data ?? []) as CreditCardStatement[];
  if (statements.length === 0) return [];
  const transfers = (transfersRes.data ?? []) as CardPaymentTransfer[];
  const today = getTodayDateStringInTimeZone(await getUserTimeZone());

  const computed = computeStatements(
    statements.map(statementInput),
    paymentsFromTransfers(transfers),
    today,
  );
  const computedById = new Map(computed.map((row) => [row.id, row]));

  return statements.slice(0, 24).map((statement) => {
    const result = computedById.get(statement.id);
    return {
      id: statement.id,
      periodStart: dateOnly(statement.period_start),
      periodEnd: dateOnly(statement.period_end),
      statementBalance: Number(statement.statement_balance),
      minPayment: Number(statement.min_payment),
      dueDate: dateOnly(statement.due_date),
      interestCharged: Number(statement.interest_charged),
      lateFee: Number(statement.late_fee),
      totalDue: result?.totalDue ?? Number(statement.statement_balance),
      paidAmount: result?.paidAmount ?? 0,
      remaining: result?.remaining ?? Number(statement.statement_balance),
      status: result?.status ?? "open",
    };
  });
}
