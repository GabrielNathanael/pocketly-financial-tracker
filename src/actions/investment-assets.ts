"use server";

import { revalidatePath } from "next/cache";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { roundMoney } from "@/lib/utils/currency";
import { normalizeISODate, getTodayDateStringInTimeZone } from "@/lib/utils/date";
import { getUserTimeZone } from "@/lib/utils/timezone-server";
import {
  replayAssetEvents,
  type GeneralizedAssetClass,
  type GeneralizedValuationMode,
  type ReplayAssetEventInput,
} from "@/lib/investments/asset-math";
import {
  classUsesAro,
  classUsesInterestRate,
  classUsesMaturityDate,
  classUsesPrincipal,
  defaultTaxRateForClass,
  defaultValuationModeForClass,
  eventAllowsFee,
  eventAllowsTax,
  eventTypeDisallowedReason,
  isEventTypeAllowed,
  isPayoutFrequencyAllowed,
  isValuationModeAllowed,
  normalizeHeaderForClass,
} from "@/lib/investments/asset-rules";
import {
  addInvestmentAssetEventSchema,
  createInvestmentAssetSchema,
  updateInvestmentAssetEventSchema,
  updateInvestmentAssetMetaSchema,
} from "@/lib/validations/investments";
import type {
  EnrichedInvestmentAsset,
  EnrichedInvestmentAssetEvent,
} from "@/types/investments";
import type { CurrencyCode, Json } from "@/types/database";

const BALANCE_CONFLICT_ERROR =
  "Saldo akun berubah bersamaan (kemungkinan ada transaksi lain yang sedang diproses). Muat ulang lalu coba lagi.";

function revalidateInvestmentPaths() {
  revalidatePath("/investments");
  revalidatePath("/accounts");
  revalidatePath("/dashboard");
  revalidatePath("/net-worth");
  revalidatePath("/transactions");
}

async function casUpdateAccountBalance(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  accountId: string,
  userId: string,
  expectedBalance: number,
  newBalance: number,
  currency: string,
): Promise<boolean> {
  const { data, error } = await supabase
    .from("accounts")
    .update({ current_balance: roundMoney(newBalance, currency) })
    .eq("id", accountId)
    .eq("user_id", userId)
    .eq("current_balance", roundMoney(expectedBalance, currency))
    .select("id");
  if (error) throw new Error(error.message);
  return !!data?.length;
}

async function getOrCreateSystemCategory(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  userId: string,
  type: "expense" | "income",
) {
  const names =
    type === "expense"
      ? ["Investment Fees", "Trading Fees", "Biaya Investasi", "Biaya Trading"]
      : ["Investment Income", "Pendapatan Investasi", "Investment"];
  const { data: existing } = await supabase
    .from("categories")
    .select("id")
    .eq("user_id", userId)
    .eq("type", type)
    .in("name", names)
    .limit(1)
    .maybeSingle();
  if (existing) return existing;

  const { data: created, error } = await supabase
    .from("categories")
    .insert({
      user_id: userId,
      name: type === "expense" ? "Investment Fees" : "Investment Income",
      type,
      icon: type === "expense" ? "Receipt" : "TrendingUp",
      is_default: false,
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  return created;
}

async function fetchAssetEventsForReplay(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  userId: string,
  assetId: string,
): Promise<ReplayAssetEventInput[]> {
  const { data, error } = await supabase
    .from("investment_asset_events")
    .select("*")
    .eq("user_id", userId)
    .eq("asset_id", assetId)
    .order("event_date", { ascending: true })
    .order("created_at", { ascending: true })
    .order("id", { ascending: true });
  if (error) throw new Error(error.message);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return ((data || []) as any[]).map((ev) => ({
    id: String(ev.id),
    event_type: ev.event_type,
    skip_cash_impact: Boolean(ev.skip_cash_impact),
    quantity_delta: Number(ev.quantity_delta) || 0,
    unit_price: Number(ev.unit_price) || 0,
    gross_amount: Number(ev.gross_amount) || 0,
    fee_amount: Number(ev.fee_amount) || 0,
    tax_amount: Number(ev.tax_amount) || 0,
    net_amount: Number(ev.net_amount) || 0,
    event_date: String(ev.event_date),
    created_at: ev.created_at ? String(ev.created_at) : undefined,
    metadata:
      ev.metadata && typeof ev.metadata === "object"
        ? (ev.metadata as Record<string, unknown>)
        : null,
  }));
}

async function syncAssetFromEvents(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  userId: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  asset: any,
  todayDate: string,
) {
  const events = await fetchAssetEventsForReplay(supabase, userId, asset.id);
  const replay = replayAssetEvents(
    asset.asset_class as GeneralizedAssetClass,
    events,
    {
      valuationMode: asset.valuation_mode as GeneralizedValuationMode,
      currentUnitPrice:
        asset.current_unit_price !== null && asset.current_unit_price !== undefined
          ? Number(asset.current_unit_price)
          : null,
      // "other" recomputes current_value purely from events; seeding the
      // stored value would double-count every buy on each replay.
      currentValue: asset.asset_class === "other" ? 0 : Number(asset.current_value) || 0,
      priceUpdatedAt: asset.price_updated_at || null,
      maturityDate: asset.maturity_date || null,
      todayDate,
    },
  );
  if (replay.error) throw new Error(replay.error);

  for (const upd of replay.eventUpdates) {
    const { error } = await supabase
      .from("investment_asset_events")
      .update({
        cost_basis_delta: upd.cost_basis_delta,
        realized_pnl: upd.realized_pnl,
      })
      .eq("id", upd.id)
      .eq("user_id", userId);
    if (error) throw new Error(error.message);
  }

  const updatePayload: Record<string, unknown> = {
    quantity: replay.quantity,
    cost_basis: replay.cost_basis,
    avg_unit_cost: replay.avg_unit_cost,
    principal_amount: replay.principal_amount,
    current_unit_price: replay.current_unit_price,
    current_value: replay.current_value,
    price_updated_at: replay.price_updated_at,
    valuation_mode: replay.valuation_mode,
    status: replay.status,
    updated_at: new Date().toISOString(),
  };

  if (replay.latestRollover?.start_date) {
    updatePayload.start_date = replay.latestRollover.start_date;
  }
  if (replay.latestRollover?.maturity_date) {
    updatePayload.maturity_date = replay.latestRollover.maturity_date;
  }
  if (replay.latestRollover?.interest_rate !== undefined) {
    updatePayload.interest_rate = replay.latestRollover.interest_rate;
  }
  if (replay.latestRollover?.tax_rate !== undefined) {
    updatePayload.tax_rate = replay.latestRollover.tax_rate;
  }

  const { error: assetErr } = await supabase
    .from("investment_assets")
    .update(updatePayload)
    .eq("id", asset.id)
    .eq("user_id", userId);
  if (assetErr) throw new Error(assetErr.message);
}

// defaultValuationModeForClass imported from asset-rules (Phase 0 matrix).

export async function getInvestmentAssets(options?: {
  includeClosed?: boolean;
}): Promise<EnrichedInvestmentAsset[]> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return [];

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let query = (supabase.from("investment_assets") as any)
    .select("*, account:accounts(id, name, currency, type)")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false });

  if (!options?.includeClosed) {
    query = query.neq("status", "closed");
  }

  const { data, error } = await query;
  if (error) {
    console.error("Error fetching investment assets:", error);
    return [];
  }
  return (data || []) as EnrichedInvestmentAsset[];
}

export async function getInvestmentAssetEvents(): Promise<EnrichedInvestmentAssetEvent[]> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return [];

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase.from("investment_asset_events") as any)
    .select(
      "*, account:accounts(id, name, currency, type), asset:investment_assets(id, name, code, asset_class, sub_type, currency, institution)",
    )
    .eq("user_id", user.id)
    .order("event_date", { ascending: false })
    .order("created_at", { ascending: false });

  if (error) {
    console.error("Error fetching investment asset events:", error);
    return [];
  }
  return (data || []) as EnrichedInvestmentAssetEvent[];
}


function feeDescriptionForAssetEvent(assetClass: string, eventType: string, assetName: string): string {
  if (eventType === "sell") {
    if (assetClass === "deposit") return `Biaya pencairan deposito - ${assetName}`;
    if (assetClass === "mutual_fund") return `Biaya jual/redeem reksa dana - ${assetName}`;
    if (assetClass === "bond") return `Biaya jual obligasi - ${assetName}`;
    if (assetClass === "gold") return `Biaya jual emas - ${assetName}`;
    if (assetClass === "other") return `Biaya jual aset lainnya - ${assetName}`;
    return `Biaya jual aset investasi - ${assetName}`;
  }
  // buy / topup
  if (assetClass === "deposit") return `Biaya penempatan deposito - ${assetName}`;
  if (assetClass === "mutual_fund") return `Biaya beli reksa dana - ${assetName}`;
  if (assetClass === "bond") return `Biaya beli obligasi - ${assetName}`;
  if (assetClass === "gold") return `Biaya beli emas - ${assetName}`;
  if (assetClass === "other") return `Biaya beli aset lainnya - ${assetName}`;
  return `Biaya beli aset investasi - ${assetName}`;
}

function incomeDescriptionForAsset(assetClass: string, assetName: string): string {
  if (assetClass === "deposit") return `Bunga Deposito - ${assetName}`;
  if (assetClass === "bond") return `Kupon Obligasi/SBN - ${assetName}`;
  if (assetClass === "mutual_fund") return `Distribusi Reksa Dana - ${assetName}`;
  if (assetClass === "gold") return `Pendapatan Emas - ${assetName}`;
  if (assetClass === "other") return `Pendapatan Aset Lainnya - ${assetName}`;
  return `Pendapatan Investasi - ${assetName}`;
}
export async function createInvestmentAssetAndBuy(
  rawInput: unknown,
): Promise<{ success?: boolean; assetId?: string; error?: string }> {
  const parsed = createInvestmentAssetSchema.safeParse(rawInput);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message || "Input aset tidak valid" };
  }
  const input = parsed.data;

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };

  const tz = await getUserTimeZone();
  const eventIso = normalizeISODate(input.eventDate, tz);
  const todayDate = getTodayDateStringInTimeZone(tz);

  let currency: CurrencyCode = input.currency as CurrencyCode;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let account: any = null;

  {
    const { data: acc, error: accErr } = await supabase
      .from("accounts")
      .select("id, name, currency, current_balance, type, is_active")
      .eq("id", input.accountId!)
      .eq("user_id", user.id)
      .single();
    if (accErr || !acc) return { error: "Akun tidak ditemukan." };
    if (acc.is_active === false) {
      return { error: "Akun tidak aktif." };
    }
    const allowedTypes = ["cash", "bank", "ewallet", "investment"];
    if (!allowedTypes.includes(String(acc.type || "")) || String(acc.type) === "credit_card") {
      return { error: "Akun kartu kredit / tipe akun ini tidak bisa dipakai untuk transaksi aset investasi." };
    }
    currency = (acc.currency || "IDR") as CurrencyCode;
    if (!input.skipCashImpact) {
      const needed = input.grossAmount + input.feeAmount;
      if (Number(acc.current_balance) < needed) {
        return {
          error: `Saldo ${acc.name} tidak mencukupi untuk nominal pembelian dan biaya.`,
        };
      }
    }
    account = acc;
  }

  // Matrix guard (Phase 4): reject invalid class/field combos before mutating.
  if (input.valuationMode && !isValuationModeAllowed(input.assetClass, input.valuationMode)) {
    return { error: `Mode valuasi tidak berlaku untuk kelas aset ${input.assetClass}.` };
  }
  if (input.payoutFrequency && !isPayoutFrequencyAllowed(input.assetClass, input.payoutFrequency)) {
    return { error: input.assetClass === "deposit"
      ? "Deposito hanya mendukung payout saat jatuh tempo (at_maturity)."
      : `Frekuensi payout tidak berlaku untuk kelas aset ${input.assetClass}.` };
  }

  const header = normalizeHeaderForClass({
    assetClass: input.assetClass,
    subType: input.subType,
    code: input.code,
    institution: input.institution,
    principalAmount: input.principalAmount ?? (input.assetClass === "bond" ? (input.quantity ?? input.grossAmount) : null),
    interestRate: input.interestRate,
    taxRate: input.taxRate ?? defaultTaxRateForClass(input.assetClass),
    startDate: input.startDate ?? eventIso.slice(0, 10),
    maturityDate: input.maturityDate ?? null,
    payoutFrequency: input.payoutFrequency ?? null,
    isAro: input.isAro,
  });
  // Deposit principal must equal gross placement.
  if (input.assetClass === "deposit") {
    header.principalAmount = input.grossAmount;
    header.startDate = input.startDate ?? eventIso.slice(0, 10);
  }
  // Bond principal is par.
  if (input.assetClass === "bond") {
    header.principalAmount = input.principalAmount ?? input.quantity ?? input.grossAmount;
  }

  const valuationMode = input.valuationMode ?? defaultValuationModeForClass(input.assetClass);
  const unitPrice = input.unitPrice ?? 0;
  let qtyDelta = input.quantity ?? 0;
  if (input.assetClass === "bond") {
    qtyDelta = header.principalAmount ?? input.grossAmount;
  } else if (input.assetClass === "deposit" || input.assetClass === "other") {
    qtyDelta = 1;
  } else if (qtyDelta <= 0) {
    qtyDelta = unitPrice > 0 ? input.grossAmount / unitPrice : input.grossAmount;
  }

  const initialUnitPrice =
    input.currentUnitPrice !== undefined && input.currentUnitPrice !== null
      ? input.currentUnitPrice
      : input.assetClass === "bond"
        ? (unitPrice > 0 ? unitPrice : 100)
        : unitPrice > 0
          ? unitPrice
          : null;

  const initialCurrentValue =
    input.assetClass === "other"
      ? (input.currentValue ?? (input.grossAmount + input.feeAmount))
      : input.assetClass === "bond"
        ? (valuationMode === "par_value"
            ? (header.principalAmount ?? qtyDelta)
            : (header.principalAmount ?? qtyDelta) * ((initialUnitPrice ?? 100) / 100))
        : input.grossAmount;

  const defaultTaxRate = header.taxRate ?? defaultTaxRateForClass(input.assetClass);

  if (!input.skipCashImpact && account) {
    try {
      const ok = await casUpdateAccountBalance(
        supabase,
        account.id,
        user.id,
        Number(account.current_balance),
        Number(account.current_balance) - input.grossAmount,
        currency,
      );
      if (!ok) return { error: BALANCE_CONFLICT_ERROR };
    } catch (err) {
      return { error: (err as Error).message };
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: createdAsset, error: assetErr } = await (supabase.from("investment_assets") as any)
    .insert({
      user_id: user.id,
      account_id: input.accountId ?? null,
      asset_class: input.assetClass,
      sub_type: header.subType,
      name: input.name,
      code: header.code,
      institution: header.institution,
      currency,
      quantity: qtyDelta,
      // Phase 0: buy fee capitalized into cost basis.
      cost_basis: input.grossAmount + input.feeAmount,
      avg_unit_cost:
        input.assetClass === "bond" && qtyDelta > 0
          ? ((input.grossAmount + input.feeAmount) / qtyDelta) * 100
          : qtyDelta > 0
            ? (input.grossAmount + input.feeAmount) / qtyDelta
            : 0,
      valuation_mode: valuationMode,
      current_unit_price: initialUnitPrice,
      current_value: initialCurrentValue,
      price_updated_at:
        initialUnitPrice !== null || input.assetClass === "other" ? eventIso : null,
      principal_amount: header.principalAmount,
      interest_rate: header.interestRate,
      tax_rate: header.taxRate ?? defaultTaxRate,
      start_date: header.startDate,
      maturity_date: header.maturityDate,
      payout_frequency: header.payoutFrequency,
      is_aro: header.isAro,
      status: "active",
      metadata: (input.metadata ?? {}) as Json,
      notes: input.notes ?? null,
    })
    .select("*")
    .single();

  if (assetErr || !createdAsset) {
    if (!input.skipCashImpact && account) {
      try { await casUpdateAccountBalance(supabase, account.id, user.id, Number(account.current_balance) - input.grossAmount, Number(account.current_balance), currency); } catch { /* best-effort */ }
    }
    return { error: assetErr?.message || "Gagal membuat aset investasi." };
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: createdEvent, error: evErr } = await (supabase.from("investment_asset_events") as any)
    .insert({
      user_id: user.id,
      asset_id: createdAsset.id,
      account_id: input.accountId ?? null,
      event_type: "buy",
      skip_cash_impact: input.skipCashImpact,
      quantity_delta: qtyDelta,
      unit_price: unitPrice,
      gross_amount: input.grossAmount,
      fee_amount: input.feeAmount,
      tax_amount: 0,
      net_amount: input.grossAmount + input.feeAmount,
      cost_basis_delta: input.grossAmount + input.feeAmount,
      realized_pnl: 0,
      event_date: eventIso,
      metadata: {} as Json,
      notes: input.notes ?? null,
    })
    .select("id")
    .single();

  if (evErr || !createdEvent) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (supabase.from("investment_assets") as any)
      .delete()
      .eq("id", createdAsset.id)
      .eq("user_id", user.id);
    if (!input.skipCashImpact && account) {
      try { await casUpdateAccountBalance(supabase, account.id, user.id, Number(account.current_balance) - input.grossAmount, Number(account.current_balance), currency); } catch { /* best-effort */ }
    }
    return { error: evErr?.message || "Gagal mencatat pembelian aset." };
  }

  if (!input.skipCashImpact && input.feeAmount > 0 && account) {
    const cat = await getOrCreateSystemCategory(supabase, user.id, "expense");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error: feeTxErr } = await (supabase.from("transactions") as any).insert({
      user_id: user.id,
      account_id: account.id,
      category_id: cat.id,
      investment_asset_event_id: createdEvent.id,
      type: "expense",
      amount: input.feeAmount,
      currency,
      description: feeDescriptionForAssetEvent(input.assetClass, "buy", input.name),
      transaction_date: eventIso,
    });
    if (feeTxErr) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (supabase.from("investment_asset_events") as any).delete().eq("id", createdEvent.id).eq("user_id", user.id);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (supabase.from("investment_assets") as any).delete().eq("id", createdAsset.id).eq("user_id", user.id);
      try { await casUpdateAccountBalance(supabase, account.id, user.id, Number(account.current_balance) - input.grossAmount, Number(account.current_balance), currency); } catch { /* best-effort */ }
      return { error: feeTxErr.message || "Gagal mencatat biaya investasi." };
    }
  }

  // If an "other" asset is created with a current value different from the
  // natural buy value (gross+fee), seed a revalue event so replay preserves it.
  if (input.assetClass === "other" && input.currentValue !== undefined) {
    const buyCostBasis = input.grossAmount + input.feeAmount;
    const desiredCurrentValue = input.currentValue;
    if (Math.abs(desiredCurrentValue - buyCostBasis) > 0.00000001) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (supabase.from("investment_asset_events") as any).insert({
        user_id: user.id,
        asset_id: createdAsset.id,
        account_id: null,
        event_type: "revalue",
        skip_cash_impact: true,
        quantity_delta: 0,
        unit_price: 0,
        gross_amount: desiredCurrentValue,
        fee_amount: 0,
        tax_amount: 0,
        net_amount: 0,
        cost_basis_delta: 0,
        realized_pnl: 0,
        event_date: eventIso,
        metadata: { seed: "create_current_value" } as Json,
        notes: null,
      });
    }
  }

  try {
    await syncAssetFromEvents(supabase, user.id, createdAsset, todayDate);
  } catch (err) {
    console.error("syncAssetFromEvents error:", err);
  }

  revalidateInvestmentPaths();
  return { success: true, assetId: String(createdAsset.id) };
}

export async function addInvestmentAssetEvent(
  rawInput: unknown,
): Promise<{ success?: boolean; eventId?: string; error?: string }> {
  const parsed = addInvestmentAssetEventSchema.safeParse(rawInput);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message || "Input transaksi aset tidak valid" };
  }
  const input = parsed.data;

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: asset, error: assetErr } = await (supabase.from("investment_assets") as any)
    .select("*")
    .eq("id", input.assetId)
    .eq("user_id", user.id)
    .single();
  if (assetErr || !asset) return { error: "Aset investasi tidak ditemukan." };

  const tz = await getUserTimeZone();
  const eventIso = normalizeISODate(input.eventDate, tz);
  const todayDate = getTodayDateStringInTimeZone(tz);
  const currency = String(asset.currency || "IDR");
  const assetClass = asset.asset_class as GeneralizedAssetClass;

  // Matrix guard (Phase 4).
  const disallowed = eventTypeDisallowedReason(assetClass, input.eventType);
  if (disallowed) {
    // Deposit "sell" is only allowed as a full settlement close.
    if (!(assetClass === "deposit" && input.eventType === "sell")) {
      return { error: disallowed };
    }
  }
  if (input.eventType === "buy" && assetClass === "deposit") {
    return { error: "Deposito tidak mendukung top up. Buat deposito baru atau gunakan rollover." };
  }
  if (input.eventType === "sell" && assetClass === "deposit") {
    const remainingPrincipal = Number(asset.principal_amount ?? asset.cost_basis ?? 0) || 0;
    const remainingCost = Number(asset.cost_basis ?? 0) || 0;
    const closesPosition = Math.abs(input.quantityDelta + 1) <= 1e-8 || Math.abs(input.quantityDelta) <= 1e-8 || (input.quantityDelta === 0);
    const basis = Math.max(0, remainingCost, remainingPrincipal);
    const grossOk = input.grossAmount >= 0 && input.grossAmount <= basis + 0.5;
    if (!closesPosition || !grossOk) {
      return { error: "Pencairan deposito harus berupa settlement penuh (gunakan aksi Cairkan/Settle). Nominal tidak boleh melebihi pokok/sisa biaya." };
    }
  }
  if (!eventAllowsFee(input.eventType) && (input.feeAmount ?? 0) !== 0) {
    return { error: "Biaya hanya berlaku untuk transaksi beli/jual." };
  }
  if (!eventAllowsTax(input.eventType) && (input.taxAmount ?? 0) !== 0) {
    return { error: "Pajak hanya berlaku untuk transaksi pendapatan (income) atau rollover." };
  }

  const effectiveSkipCash =
    input.eventType === "revalue" || input.eventType === "rollover"
      ? true
      : input.skipCashImpact;

  const isCashEventType =
    input.eventType === "buy" ||
    input.eventType === "sell" ||
    input.eventType === "income";
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let account: any = null;
  if (isCashEventType) {
    const targetAccountId = input.accountId ?? asset.account_id;
    if (!targetAccountId) {
      return { error: "Pilih akun investasi." };
    }
    const { data: acc, error: accErr } = await supabase
      .from("accounts")
      .select("id, name, currency, current_balance, type, is_active")
      .eq("id", targetAccountId)
      .eq("user_id", user.id)
      .single();
    if (accErr || !acc) return { error: "Akun tidak ditemukan." };
    if (acc.is_active === false) return { error: "Akun tidak aktif." };
    if (String(acc.currency || "IDR") !== currency) {
      return {
        error: `Mata uang akun (${acc.currency}) harus sama dengan mata uang aset (${currency}).`,
      };
    }

    const allowedTypes = ["cash", "bank", "ewallet", "investment"];
    if (!allowedTypes.includes(String(acc.type || "")) || String(acc.type) === "credit_card") {
      return { error: "Akun kartu kredit / tipe akun ini tidak bisa dipakai untuk transaksi aset investasi." };
    }
    if (!effectiveSkipCash && input.eventType === "buy") {
      const needed = input.grossAmount + input.feeAmount;
      if (Number(acc.current_balance) < needed) {
        return { error: `Saldo ${acc.name} tidak mencukupi.` };
      }
    }
    account = acc;
  }

  let qtyDelta = input.quantityDelta;
  if (input.eventType === "buy") {
    if (asset.asset_class === "deposit" || asset.asset_class === "other") {
      qtyDelta = 1;
    } else if (asset.asset_class === "bond") {
      // Bond unit price is % of par; quantity (par) = gross / (price%/100).
      if (qtyDelta <= 0) {
        qtyDelta =
          input.unitPrice > 0
            ? input.grossAmount / (input.unitPrice / 100)
            : input.grossAmount;
      }
    } else if (qtyDelta <= 0) {
      qtyDelta =
        input.unitPrice > 0
          ? input.grossAmount / input.unitPrice
          : input.grossAmount;
    }
  } else if (input.eventType === "sell") {
    if (asset.asset_class === "deposit") {
      qtyDelta = -1;
    } else if (asset.asset_class === "other") {
      qtyDelta = -(input.sellFraction ?? 1);
    } else {
      qtyDelta = -Math.abs(qtyDelta);
    }
  } else {
    qtyDelta = 0;
  }

  if (input.eventType === "sell" && input.feeAmount > input.grossAmount) {
    return { error: "Biaya tidak boleh melebihi hasil penjualan." };
  }
  const netAmount =
    input.eventType === "buy"
      ? input.grossAmount + input.feeAmount
      : input.eventType === "sell" || input.eventType === "income"
        ? Math.max(0, input.grossAmount - input.feeAmount - input.taxAmount)
        : input.eventType === "rollover" && input.capitalizeInterest
          ? Math.max(0, input.grossAmount - input.taxAmount)
          : 0;
  if (input.eventType === "income" && !(netAmount > 0)) {
    return { error: "Nominal income bersih harus lebih besar dari 0." };
  }

  const eventMetadata: Record<string, unknown> = { ...(input.metadata ?? {}) };
  if (input.eventType === "rollover") {
    if (input.newStartDate) eventMetadata.newStartDate = input.newStartDate;
    if (input.newMaturityDate) eventMetadata.newMaturityDate = input.newMaturityDate;
    if (input.newInterestRate !== undefined && input.newInterestRate !== null) {
      eventMetadata.newInterestRate = input.newInterestRate;
    }
    if (input.newTaxRate !== undefined && input.newTaxRate !== null) {
      eventMetadata.newTaxRate = input.newTaxRate;
    }
  }
  if (input.eventType === "sell" && input.sellFraction !== undefined) {
    eventMetadata.sellFraction = input.sellFraction;
  }

  // Pre-validate chronological replay before touching cash balances
  const existingEvents = await fetchAssetEventsForReplay(supabase, user.id, asset.id);
  const candidateEvent: ReplayAssetEventInput = {
    id: "__new__",
    event_type: input.eventType,
    skip_cash_impact: effectiveSkipCash,
    quantity_delta: qtyDelta,
    unit_price: input.unitPrice,
    gross_amount: input.grossAmount,
    fee_amount: input.feeAmount,
    tax_amount: input.taxAmount,
    net_amount: netAmount,
    event_date: eventIso,
    created_at: new Date().toISOString(),
    metadata: eventMetadata,
  };
  const preCheck = replayAssetEvents(
    asset.asset_class as GeneralizedAssetClass,
    [...existingEvents, candidateEvent],
    {
      valuationMode: asset.valuation_mode as GeneralizedValuationMode,
      currentUnitPrice:
        asset.current_unit_price !== null ? Number(asset.current_unit_price) : null,
      currentValue: Number(asset.current_value) || 0,
      priceUpdatedAt: asset.price_updated_at || null,
      maturityDate: asset.maturity_date || null,
      todayDate,
    },
  );
  if (preCheck.error) return { error: preCheck.error };

  // Apply CAS balance mutation for buy/sell principal (income uses transactions trigger)
  if (!effectiveSkipCash && account && (input.eventType === "buy" || input.eventType === "sell")) {
    const delta = input.eventType === "buy" ? -input.grossAmount : input.grossAmount;
    try {
      const ok = await casUpdateAccountBalance(
        supabase,
        account.id,
        user.id,
        Number(account.current_balance),
        Number(account.current_balance) + delta,
        currency,
      );
      if (!ok) return { error: BALANCE_CONFLICT_ERROR };
    } catch (err) {
      return { error: (err as Error).message };
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: createdEvent, error: evErr } = await (supabase.from("investment_asset_events") as any)
    .insert({
      user_id: user.id,
      asset_id: asset.id,
      account_id: isCashEventType ? account.id : null,
      event_type: input.eventType,
      skip_cash_impact: effectiveSkipCash,
      quantity_delta: qtyDelta,
      unit_price: input.unitPrice,
      gross_amount: input.grossAmount,
      fee_amount: input.feeAmount,
      tax_amount: input.taxAmount,
      net_amount: netAmount,
      cost_basis_delta: 0,
      realized_pnl: 0,
      event_date: eventIso,
      metadata: eventMetadata as Json,
      notes: input.notes ?? null,
    })
    .select("id")
    .single();

  if (evErr || !createdEvent) {
    if (!effectiveSkipCash && account && (input.eventType === "buy" || input.eventType === "sell")) {
      const delta = input.eventType === "buy" ? -input.grossAmount : input.grossAmount;
      try { await casUpdateAccountBalance(supabase, account.id, user.id, Number(account.current_balance) + delta, Number(account.current_balance), currency); } catch { /* best-effort */ }
    }
    return { error: evErr?.message || "Gagal mencatat transaksi aset." };
  }

  // Record linked transactions for fee (buy/sell) or passive income (income)
  if (!effectiveSkipCash && account) {
    if ((input.eventType === "buy" || input.eventType === "sell") && input.feeAmount > 0) {
      const cat = await getOrCreateSystemCategory(supabase, user.id, "expense");
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error: feeTxErr } = await (supabase.from("transactions") as any).insert({
        user_id: user.id,
        account_id: account.id,
        category_id: cat.id,
        investment_asset_event_id: createdEvent.id,
        type: "expense",
        amount: input.feeAmount,
        currency,
        description: feeDescriptionForAssetEvent(String(asset.asset_class), input.eventType === "sell" ? "sell" : "buy", String(asset.name)),
        transaction_date: eventIso,
      });
      if (feeTxErr) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await (supabase.from("investment_asset_events") as any).delete().eq("id", createdEvent.id).eq("user_id", user.id);
        if (account && (input.eventType === "buy" || input.eventType === "sell")) {
          const delta = input.eventType === "buy" ? -input.grossAmount : input.grossAmount;
          try { await casUpdateAccountBalance(supabase, account.id, user.id, Number(account.current_balance) + delta, Number(account.current_balance), currency); } catch { /* best-effort */ }
        }
        return { error: feeTxErr.message || "Gagal mencatat biaya investasi." };
      }
    } else if (input.eventType === "income" && netAmount > 0) {
      const cat = await getOrCreateSystemCategory(supabase, user.id, "income");
      const label = incomeDescriptionForAsset(String(asset.asset_class), String(asset.name));
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error: incErr } = await (supabase.from("transactions") as any).insert({
        user_id: user.id,
        account_id: account.id,
        category_id: cat.id,
        investment_asset_event_id: createdEvent.id,
        type: "income",
        amount: netAmount,
        currency,
        description: label,
        transaction_date: eventIso,
      });
      if (incErr) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await (supabase.from("investment_asset_events") as any)
          .delete()
          .eq("id", createdEvent.id)
          .eq("user_id", user.id);
        return { error: `Gagal mencatat transaksi pemasukan: ${incErr.message}` };
      }
    }
  }

  try {
    await syncAssetFromEvents(supabase, user.id, asset, todayDate);
  } catch (err) {
    return { error: (err as Error).message };
  }

  // Manual revalue => switch to manual valuation mode (no UI mode toggle).
  if (input.eventType === "revalue") {
    const mode = asset.asset_class === "other" ? "manual_value" : "manual_unit";
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (supabase.from("investment_assets") as any)
      .update({ valuation_mode: mode, updated_at: new Date().toISOString() })
      .eq("id", asset.id)
      .eq("user_id", user.id);
  }

  revalidateInvestmentPaths();
  return { success: true, eventId: String(createdEvent.id) };
}

export async function settleDepositAsset(input: {
  income?: unknown;
  settlement: unknown;
}): Promise<{ success?: boolean; error?: string }> {
  // Atomic-at-action-level: run sequentially; rollback income if settlement fails.
  let incomeEventId: string | null = null;
  if (input.income) {
    const inc = await addInvestmentAssetEvent(input.income);
    if (inc.error) return { error: inc.error };
    incomeEventId = (inc as { eventId?: string }).eventId || null;
  }
  const sell = await addInvestmentAssetEvent(input.settlement);
  if (sell.error) {
    if (incomeEventId) {
      try { await deleteInvestmentAssetEvent(incomeEventId); } catch { /* best-effort rollback */ }
    }
    return { error: sell.error || "Gagal mencatat pencairan deposito." };
  }
  return { success: true };
}

export async function updateInvestmentAssetMeta(
  rawInput: unknown,
): Promise<{ success?: boolean; error?: string }> {
  const parsed = updateInvestmentAssetMetaSchema.safeParse(rawInput);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message || "Input pembaruan aset tidak valid" };
  }
  const input = parsed.data;
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };

  // Load asset for class-aware matrix enforcement.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: asset, error: assetErr } = await (supabase.from("investment_assets") as any)
    .select("id, asset_class")
    .eq("id", input.id)
    .eq("user_id", user.id)
    .single();
  if (assetErr || !asset) return { error: "Aset investasi tidak ditemukan." };
  const assetClass = asset.asset_class as GeneralizedAssetClass;

  if (input.valuationMode !== undefined && !isValuationModeAllowed(assetClass, input.valuationMode)) {
    return { error: `Mode valuasi tidak berlaku untuk kelas aset ${assetClass}.` };
  }
  if (input.payoutFrequency !== undefined && !isPayoutFrequencyAllowed(assetClass, input.payoutFrequency)) {
    return { error: assetClass === "deposit"
      ? "Deposito hanya mendukung payout saat jatuh tempo (at_maturity)."
      : `Frekuensi payout tidak berlaku untuk kelas aset ${assetClass}.` };
  }
  if (input.isAro !== undefined && input.isAro && !classUsesAro(assetClass)) {
    return { error: "ARO hanya berlaku untuk deposito." };
  }
  if (input.interestRate !== undefined && input.interestRate !== null && !classUsesInterestRate(assetClass)) {
    return { error: "Bunga/kupon hanya berlaku untuk obligasi/deposito." };
  }
  if (input.maturityDate !== undefined && input.maturityDate !== null && !classUsesMaturityDate(assetClass)) {
    return { error: "Tanggal jatuh tempo hanya berlaku untuk obligasi/deposito." };
  }

  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (input.name !== undefined) patch.name = input.name;
  if (input.subType !== undefined) patch.sub_type = (assetClass === "deposit") ? null : input.subType;
  if (input.code !== undefined) patch.code = (assetClass === "mutual_fund" || assetClass === "bond") ? input.code : null;
  if (input.institution !== undefined) patch.institution = (assetClass === "gold" || assetClass === "other") ? null : input.institution;
  if (input.valuationMode !== undefined) patch.valuation_mode = input.valuationMode;
  if (input.interestRate !== undefined) patch.interest_rate = classUsesInterestRate(assetClass) ? input.interestRate : null;
  // Strip fields that don't apply to this class (Phase 4 matrix).
  if (input.taxRate !== undefined) patch.tax_rate = (assetClass === "bond" || assetClass === "deposit") ? input.taxRate : null;
  if (input.maturityDate !== undefined) patch.maturity_date = classUsesMaturityDate(assetClass) ? input.maturityDate : null;
  if (input.payoutFrequency !== undefined) patch.payout_frequency = (assetClass === "bond" || assetClass === "deposit") ? input.payoutFrequency : null;
  if (input.isAro !== undefined) patch.is_aro = classUsesAro(assetClass) ? input.isAro : false;
  // Also null out contract fields when class doesn't use them, even if not explicitly passed (defensive on explicit null clears are ok).
  if (!classUsesPrincipal(assetClass)) {
    // principal_amount is managed by replay; don't touch here.
  }
  if (input.notes !== undefined) patch.notes = input.notes;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (supabase.from("investment_assets") as any)
    .update(patch)
    .eq("id", input.id)
    .eq("user_id", user.id);

  if (error) return { error: error.message };
  revalidateInvestmentPaths();
  return { success: true };
}

export async function deleteInvestmentAssetEvent(
  eventId: string,
): Promise<{ success?: boolean; error?: string }> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: ev, error: evErr } = await (supabase.from("investment_asset_events") as any)
    .select("*")
    .eq("id", eventId)
    .eq("user_id", user.id)
    .single();
  if (evErr || !ev) return { error: "Riwayat aset tidak ditemukan." };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: asset, error: assetErr } = await (supabase.from("investment_assets") as any)
    .select("*")
    .eq("id", ev.asset_id)
    .eq("user_id", user.id)
    .single();
  if (assetErr || !asset) return { error: "Aset induk tidak ditemukan." };

  const tz = await getUserTimeZone();
  const todayDate = getTodayDateStringInTimeZone(tz);
  const remainingEvents = (
    await fetchAssetEventsForReplay(supabase, user.id, asset.id)
  ).filter((item) => item.id !== eventId);

  const checkReplay = replayAssetEvents(
    asset.asset_class as GeneralizedAssetClass,
    remainingEvents,
    {
      valuationMode: asset.valuation_mode as GeneralizedValuationMode,
      maturityDate: asset.maturity_date || null,
      todayDate,
    },
  );
  if (checkReplay.error) return { error: checkReplay.error };

  const { error: rpcError } = await (supabase as unknown as { rpc: (fn: string, args: Record<string, unknown>) => Promise<{ error: { message?: string } | null }> }).rpc("atomic_delete_investment_asset_event", {
    p_user_id: user.id,
    p_event_id: eventId,
  });
  if (rpcError) {
    const msg = String(rpcError.message || "Gagal menghapus riwayat aset.");
    if (msg.includes("Insufficient balance to reverse sell")) return { error: `Saldo tidak mencukupi untuk membatalkan pencairan ini.` };
    if (msg.includes("Insufficient balance to reverse income")) return { error: `Saldo tidak mencukupi untuk membatalkan pendapatan ini.` };
    if (msg.includes("Insufficient balance")) return { error: "Saldo tidak mencukupi untuk membatalkan perubahan ini." };
    return { error: msg };
  }

  if (remainingEvents.length === 0) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (supabase.from("investment_assets") as any)
      .delete()
      .eq("id", asset.id)
      .eq("user_id", user.id);
  } else {
    await syncAssetFromEvents(supabase, user.id, asset, todayDate);
  }

  revalidateInvestmentPaths();
  return { success: true };
}

export async function updateInvestmentAssetEvent(
  rawInput: unknown,
): Promise<{ success?: boolean; error?: string }> {
  const parsed = updateInvestmentAssetEventSchema.safeParse(rawInput);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message || "Input edit tidak valid" };
  }
  const input = parsed.data;
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: oldEv, error: evErr } = await (supabase.from("investment_asset_events") as any)
    .select("*")
    .eq("id", input.id)
    .eq("user_id", user.id)
    .single();
  if (evErr || !oldEv) return { error: "Riwayat aset tidak ditemukan." };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: asset, error: assetErr } = await (supabase.from("investment_assets") as any)
    .select("*")
    .eq("id", oldEv.asset_id)
    .eq("user_id", user.id)
    .single();
  if (assetErr || !asset) return { error: "Aset induk tidak ditemukan." };

  const tz = await getUserTimeZone();
  const todayDate = getTodayDateStringInTimeZone(tz);
  const assetClass = asset.asset_class as GeneralizedAssetClass;
  const eventType = String(oldEv.event_type) as import("@/lib/investments/asset-math").GeneralizedEventType;

  // Matrix guard (Phase 4).
  if (!isEventTypeAllowed(assetClass, eventType) && !(assetClass === "deposit" && eventType === "sell")) {
    return { error: eventTypeDisallowedReason(assetClass, eventType) || "Kombinasi event/kelas aset tidak valid." };
  }
  if (!eventAllowsFee(eventType) && (input.feeAmount ?? 0) !== 0) {
    return { error: "Biaya hanya berlaku untuk transaksi beli/jual." };
  }
  if (!eventAllowsTax(eventType) && (input.taxAmount ?? 0) !== 0) {
    return { error: "Pajak hanya berlaku untuk transaksi pendapatan (income) atau rollover." };
  }
  if (eventType !== "rollover" && input.rolloverMetadata) {
    return { error: "Metadata rollover hanya berlaku untuk event rollover." };
  }

  const newDate = input.eventDate ? normalizeISODate(input.eventDate, tz) : String(oldEv.event_date);
  let newQtyDelta =
    input.quantityDelta !== undefined ? input.quantityDelta : Number(oldEv.quantity_delta);
  const newUnitPrice =
    input.unitPrice !== undefined ? input.unitPrice : Number(oldEv.unit_price);
  if (oldEv.event_type === "buy") {
    if (asset.asset_class === "deposit" || asset.asset_class === "other") {
      newQtyDelta = 1;
    } else if (asset.asset_class === "bond") {
      // Bond unit price is % of par; quantity (par) = gross / (price%/100).
      if (newQtyDelta <= 0) {
        newQtyDelta = newUnitPrice > 0 ? input.grossAmount / (newUnitPrice / 100) : input.grossAmount;
      }
    } else if (newQtyDelta <= 0) {
      newQtyDelta = newUnitPrice > 0 ? input.grossAmount / newUnitPrice : input.grossAmount;
    }
  } else if (oldEv.event_type === "sell") {
    if (asset.asset_class === "deposit") {
      newQtyDelta = -1;
    } else if (asset.asset_class === "other") {
      newQtyDelta = -(input.quantityDelta ?? 1);
    } else {
      newQtyDelta = -Math.abs(newQtyDelta);
    }
  }
  if (oldEv.event_type === "sell" && input.feeAmount > input.grossAmount) {
    return { error: "Biaya tidak boleh melebihi hasil penjualan." };
  }
  if (eventType === "sell" && assetClass === "deposit") {
    // Deposit settlement must remain a full close; gross cannot exceed remaining principal/cost basis.
    const remainingPrincipal = Number(asset.principal_amount ?? asset.cost_basis ?? 0) || 0;
    const remainingCost = Number(asset.cost_basis ?? 0) || 0;
    const basis = Math.max(0, remainingCost, remainingPrincipal);
    newQtyDelta = -1;
    if (input.grossAmount > basis + 0.5) {
      return { error: "Nominal pencairan deposito tidak boleh melebihi pokok/sisa biaya. Gunakan aksi Cairkan/Settle." };
    }
  }
  const rolloverCapitalize =
    input.rolloverMetadata?.capitalizeInterest !== undefined
      ? input.rolloverMetadata.capitalizeInterest
      : Boolean(((oldEv.metadata || {}) as Record<string, unknown>).capitalizeInterest);
  const newNet =
    oldEv.event_type === "buy"
      ? input.grossAmount + input.feeAmount
      : oldEv.event_type === "sell" || oldEv.event_type === "income"
        ? Math.max(0, input.grossAmount - input.feeAmount - input.taxAmount)
        : oldEv.event_type === "rollover"
          ? (rolloverCapitalize ? Math.max(0, input.grossAmount - input.taxAmount) : 0)
          : Number(oldEv.net_amount);
  if (oldEv.event_type === "income" && !(newNet > 0)) {
    return { error: "Nominal income bersih harus lebih besar dari 0." };
  }

  let newSkip = input.skipCashImpact !== undefined ? input.skipCashImpact : Boolean(oldEv.skip_cash_impact);
  const newAccountId = input.accountId !== undefined ? input.accountId : (oldEv.account_id ?? null);
  // Match create/add semantics: revalue/rollover never move cash.
  if (oldEv.event_type === "revalue" || oldEv.event_type === "rollover") {
    newSkip = true;
  }

  const loadAccount = async (accountId: string | null) => {
    if (!accountId) return null;
    const { data: acc } = await supabase
      .from("accounts")
      .select("id, name, currency, current_balance, type, is_active")
      .eq("id", accountId)
      .eq("user_id", user.id)
      .maybeSingle();
    return acc as null | { id: string; name: string; currency: string; current_balance: number; type: string; is_active: boolean };
  };

  const newAccount = newAccountId ? await loadAccount(newAccountId) : null;
  if (newAccountId && !newAccount) return { error: "Akun tidak ditemukan." };
  if (newAccount) {
    if (newAccount.is_active === false) return { error: "Akun tidak aktif." };
    const allowedTypes = ["cash", "bank", "ewallet", "investment"];
    if (!allowedTypes.includes(String(newAccount.type || "")) || String(newAccount.type) === "credit_card") {
      return { error: "Akun kartu kredit / tipe akun ini tidak bisa dipakai untuk transaksi aset investasi." };
    }
  }
  const cashRelevant = oldEv.event_type === "buy" || oldEv.event_type === "sell" || oldEv.event_type === "income";
  if (cashRelevant && !newAccountId) {
    return { error: "Pilih akun investasi." };
  }
  if (newAccount && String(newAccount.currency || "IDR") !== String(asset.currency || "IDR")) {
    return { error: `Mata uang akun (${newAccount.currency}) harus sama dengan aset (${asset.currency}).` };
  }

  const allEvents = await fetchAssetEventsForReplay(supabase, user.id, asset.id);
  const updatedList = allEvents.map((ev) =>
    ev.id === input.id
      ? {
          ...ev,
          quantity_delta: newQtyDelta,
          unit_price: newUnitPrice,
          gross_amount: input.grossAmount,
          fee_amount: input.feeAmount,
          tax_amount: input.taxAmount,
          net_amount: newNet,
          event_date: newDate,
          skip_cash_impact: newSkip,
          account_id: newAccountId,
        }
      : ev,
  );

  const checkReplay = replayAssetEvents(
    asset.asset_class as GeneralizedAssetClass,
    updatedList,
    {
      valuationMode: asset.valuation_mode as GeneralizedValuationMode,
      maturityDate: asset.maturity_date || null,
      todayDate,
    },
  );
  if (checkReplay.error) return { error: checkReplay.error };

  const nextMetadata: Record<string, unknown> = (oldEv.event_type === "rollover" && input.rolloverMetadata)
    ? { ...((oldEv.metadata as Record<string, unknown>) || {}), ...input.rolloverMetadata }
    : { ...((oldEv.metadata as Record<string, unknown>) || {}) };
  // Keep sellFraction metadata in sync with edited quantity (other sells).
  if (oldEv.event_type === "sell" && asset.asset_class === "other") {
    nextMetadata.sellFraction = Math.min(1, Math.max(0, Math.abs(newQtyDelta)));
  }

  let feeCategoryId: string | null = null;
  let incomeCategoryId: string | null = null;
  if ((oldEv.event_type === "buy" || oldEv.event_type === "sell") && !newSkip && input.feeAmount > 0 && newAccountId) {
    const cat = await getOrCreateSystemCategory(supabase, user.id, "expense");
    feeCategoryId = (cat as { id: string }).id;
  }
  if (oldEv.event_type === "income" && !newSkip && newNet > 0 && newAccountId) {
    const cat = await getOrCreateSystemCategory(supabase, user.id, "income");
    incomeCategoryId = (cat as { id: string }).id;
  }

  const linkedCurrency = String(newAccount?.currency || asset.currency || "IDR");
  const { error: rpcError } = await (supabase as unknown as { rpc: (fn: string, args: Record<string, unknown>) => Promise<{ error: { message?: string } | null }> }).rpc("atomic_update_investment_asset_event", {
    p_user_id: user.id,
    p_event_id: input.id,
    p_new_account_id: newAccountId,
    p_new_skip_cash_impact: newSkip,
    p_quantity_delta: newQtyDelta,
    p_unit_price: newUnitPrice,
    p_gross_amount: input.grossAmount,
    p_fee_amount: input.feeAmount,
    p_tax_amount: input.taxAmount,
    p_net_amount: newNet,
    p_event_date: newDate,
    p_notes: input.notes !== undefined ? input.notes : oldEv.notes,
    p_metadata: nextMetadata,
    p_fee_category_id: feeCategoryId,
    p_income_category_id: incomeCategoryId,
    p_linked_currency: linkedCurrency,
    p_linked_description: feeDescriptionForAssetEvent(String(asset.asset_class), eventType === "sell" ? "sell" : "buy", String(asset.name)),
    p_income_description: incomeDescriptionForAsset(String(asset.asset_class), String(asset.name)),
  });
  if (rpcError) {
    const msg = String(rpcError.message || "Gagal memperbarui riwayat aset.");
    if (msg.includes("Insufficient balance")) return { error: "Saldo akun tidak mencukupi untuk perubahan ini." };
    if (msg.includes("Event not found")) return { error: "Riwayat aset tidak ditemukan." };
    return { error: msg };
  }

  if (oldEv.event_type === "rollover" && input.rolloverMetadata) {
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (input.rolloverMetadata.newStartDate) patch.start_date = input.rolloverMetadata.newStartDate;
    if (input.rolloverMetadata.newMaturityDate) patch.maturity_date = input.rolloverMetadata.newMaturityDate;
    if (typeof input.rolloverMetadata.newInterestRate === "number") patch.interest_rate = input.rolloverMetadata.newInterestRate;
    if (typeof input.rolloverMetadata.principalAmount === "number") patch.principal_amount = input.rolloverMetadata.principalAmount;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (supabase.from("investment_assets") as any).update(patch).eq("id", asset.id).eq("user_id", user.id);
  }

  await syncAssetFromEvents(supabase, user.id, asset, todayDate);
  revalidateInvestmentPaths();
  return { success: true };
}

export async function deleteInvestmentAsset(
  assetId: string,
): Promise<{ success?: boolean; error?: string }> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };

  const { error: rpcError } = await (supabase as unknown as { rpc: (fn: string, args: Record<string, unknown>) => Promise<{ error: { message?: string } | null }> }).rpc("atomic_delete_investment_asset", {
    p_user_id: user.id,
    p_asset_id: assetId,
  });
  if (rpcError) {
    const msg = String(rpcError.message || "Gagal menghapus aset.");
    if (msg.includes("Insufficient balance to reverse sell")) return { error: "Saldo tidak mencukupi untuk membatalkan pencairan aset." };
    if (msg.includes("Insufficient balance to reverse income")) return { error: "Saldo tidak mencukupi untuk membatalkan pendapatan aset." };
    if (msg.includes("Asset not found")) return { error: "Aset investasi tidak ditemukan." };
    if (msg.includes("Insufficient balance")) return { error: "Saldo tidak mencukupi untuk membatalkan transaksi aset." };
    return { error: msg };
  }

  revalidateInvestmentPaths();
  return { success: true };
}
