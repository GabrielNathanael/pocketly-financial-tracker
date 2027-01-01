"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useId,
  useRef,
  type CSSProperties,
} from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import {
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  Calendar,
  Edit2,
  History,
  Layers,
  Percent,
  Plus,
  RefreshCw,
  ChevronDown,
  Search,
  Trash2,
  Wallet,
} from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  format,
  parseISO,
  startOfMonth,
  endOfMonth,
  startOfYear,
  endOfYear,
  endOfDay,
  isWithinInterval,
} from "date-fns";
import {
  Account,
  EnrichedCryptoHolding,
  EnrichedCryptoTrade,
  EnrichedEtfHolding,
  EnrichedEtfTrade,
  EnrichedStockHolding,
  EnrichedStockTrade,
  EnrichedTransfer,
} from "@/types/database";
import {
  deleteStockTrade,
} from "@/actions/investments";
import {
  deleteCryptoTrade,
} from "@/actions/crypto";
import { deleteEtfTrade } from "@/actions/etf";
import { deleteInvestmentAssetEvent } from "@/actions/investment-assets";
import type {
  EnrichedInvestmentAsset,
  EnrichedInvestmentAssetEvent,
} from "@/types/investments";
import {
  HoldingsFilterBar,
  GeneralizedHoldingsSections,
  type HoldingsClassFilter,
} from "@/components/investments/portfolio-holdings-tab";
import { GeneralizedAssetIcon } from "@/components/investments/cards/asset-card-shell";
import type { GeneralizedAssetClass, GeneralizedEventType } from "@/lib/investments/asset-math";
import type { LegacyInvestmentIncome } from "@/types/investments";
import type { CryptoSwap } from "@/types/database";
import { GeneralizedReportingSection } from "@/components/investments/portfolio-reporting-tab";
import {
  AttentionStrip,
  buildAttentionItems,
} from "@/components/investments/portfolio-header";
import {
  ALLOCATION_COLORS,
  GENERALIZED_CLASS_ORDER,
  getGeneralizedEventLabel,
  getSpotGold,
  isDepositLikeAsset,
  passiveIncomeByAsset,
  toIdr as generalizedToIdr,
  valuationForAsset,
} from "@/components/investments/generalized-utils";
import { AssetTradeSheet, type AssetTradeMode } from "@/components/investments/forms/asset-trade-sheet";
import { CryptoSwapSheet } from "@/components/investments/forms/crypto-swap-sheet";

import { QuickRevalueSheet } from "@/components/investments/forms/quick-revalue-sheet";
import { QuickIncomeSheet } from "@/components/investments/forms/quick-income-sheet";
import { LegacyIncomeSheet, type LegacyIncomeOpen } from "@/components/investments/forms/legacy-income-sheet";
import { DepositActionSheet } from "@/components/investments/forms/deposit-action-sheet";
import { EditEventSheet } from "@/components/investments/forms/edit-event-sheet";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { SegmentedSwitch } from "@/components/ui/segmented-switch";
import { Input } from "@/components/ui/input";

import { DateRangePicker } from "@/components/ui/date-range-picker";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Mascot } from "@/components/ui/mascot";
import { formatCurrency, formatCurrencyCompactAxis, convertAmountSafe, type ForexRatesMap } from "@/lib/utils/currency";
import { MoneyValue } from "@/components/ui/money-display";
import { LoadMore } from "@/components/ui/load-more";
import { MultiCurrencyKpi } from "@/components/ui/multi-currency-kpi";
import { usePreferredCurrency } from "@/lib/storage/preferred-currency";
import { usePrivacyMode, maskCurrency } from "@/lib/storage/privacy-mode";
import { DataAsOfNote, FxAsOfNote, MoneyWithConversion } from "@/components/ui/money-display";
import { formatDate, getTodayDateStringInTimeZone, instantToDateStringInTimeZone, zonedTodayLocalNoon } from "@/lib/utils/date";
import { useTimeZone } from "@/lib/timezone/timezone-context";
import { useLanguage } from "@/lib/i18n/language-context";
import { cn } from "@/lib/utils/cn";
import { usePrefersReducedMotion } from "@/lib/hooks/use-prefers-reduced-motion";
import { ViewportAnimation } from "@/components/ui/viewport-animation";
import {
  PieChart,
  Pie,
  Cell,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  LineChart,
  Line,
  CartesianGrid,
} from "recharts";
import { getStorageScopeUserId } from "@/lib/storage/form-draft";
import { CryptoCard, EtfCard, StockCard } from "@/components/investments/portfolio-cards";
import {
  AssetLogo,
  formatCryptoQuantity,
} from "@/components/investments/portfolio-widgets";

// Each celestial hue blends into the next for the iridescent chart series.
const CELESTIAL_NEXT_HUE: Record<string, string> = {
  "var(--token-chart-1)": "var(--token-chart-2)",
  "var(--token-chart-2)": "var(--token-chart-3)",
  "var(--token-chart-3)": "var(--token-chart-4)",
  "var(--token-chart-4)": "var(--token-chart-5)",
  "var(--token-chart-5)": "var(--token-chart-1)",
};

const INVESTMENT_LAST_ACCOUNT_KEY = "investment_last_account_id";

function getInvestmentLastAccountStorageKey(): string {
  let scope = "anon";
  try {
    scope = getStorageScopeUserId() ?? "anon";
  } catch {
    scope = "anon";
  }
  return `${INVESTMENT_LAST_ACCOUNT_KEY}:${scope}`;
}

type AssetKind = "stock" | "crypto" | "etf";
type Activity = EnrichedStockTrade | EnrichedCryptoTrade | EnrichedEtfTrade;
type TradeCurrencySource = {
  currency?: string | null;
  fee_currency?: string | null;
  price_currency?: string | null;
  account?: { currency?: string | null } | null;
};

const getTradeCurrency = (trade: TradeCurrencySource, kind: AssetKind) =>
  trade.currency ||
  (kind === "crypto" ? trade.fee_currency || trade.price_currency : null) ||
  trade.account?.currency ||
  "IDR";

const getActivityKind = (a: Activity): AssetKind =>
  "lots" in a ? "stock" : "symbol" in a ? "crypto" : "etf";
const getActivityTicker = (a: Activity, kind: AssetKind): string =>
  kind === "stock"
    ? (a as EnrichedStockTrade).ticker || ""
    : kind === "etf"
      ? (a as EnrichedEtfTrade).ticker || ""
      : (a as EnrichedCryptoTrade).symbol || "";
const getActivityGross = (a: Activity, kind: AssetKind): number =>
  Number(
    kind === "stock"
      ? (a as EnrichedStockTrade).net_amount
      : (a as unknown as { gross_amount?: number }).gross_amount ?? 0,
  ) || 0;
type TabKey = "portfolio" | "activity" | "reporting";
type ReportPeriod = "all" | "this_month" | "this_year" | "custom";

interface PortfolioInvestmentViewProps {
  stocks: EnrichedStockHolding[];
  stockTrades: EnrichedStockTrade[];
  cryptos: EnrichedCryptoHolding[];
  cryptoTrades: EnrichedCryptoTrade[];
  etfs: EnrichedEtfHolding[];
  etfTrades: EnrichedEtfTrade[];
  generalizedAssets?: EnrichedInvestmentAsset[];
  accounts: Account[];
  transfers: EnrichedTransfer[];
  rates?: ForexRatesMap;
  ratesAsOf?: string | null;
  prices?: Array<{ kind: string; symbol: string; price: number; currency: string; fetchedAt: string }>;
}

export function PortfolioInvestmentView({
  stocks,
  stockTrades: initialStockTrades,
  cryptos,
  cryptoTrades: initialCryptoTrades,
  etfs,
  etfTrades: initialEtfTrades,
  generalizedAssets = [],
  accounts,
  transfers: initialTransfers,
  rates,
  ratesAsOf,
  prices: initialPrices = [],
}: PortfolioInvestmentViewProps) {
  const { t, language } = useLanguage();
  const router = useRouter();
  const i18n = t.investments;
  const cryptoI18n = i18n.crypto;
  const isEn = language === "en";
  const isPrivate = usePrivacyMode();
  const prefersReducedMotion = usePrefersReducedMotion();
  const displayCurrency = usePreferredCurrency();
  const timeZone = useTimeZone();
  const rateUnavailableLabel = isEn ? "FX unavailable" : "Kurs tidak tersedia";
  const effectiveDisplayCurrency =
    convertAmountSafe(1, "IDR", displayCurrency, rates) === null
      ? "IDR"
      : displayCurrency;
  // Stable per-instance prefix keeps SVG gradient IDs collision-free.
  const chartUid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const fmt = (amount: number, currency: string = "IDR") => {
    const converted = convertAmountSafe(amount, currency, effectiveDisplayCurrency, rates);
    if (converted === null) {
      return `${maskCurrency(formatCurrency(amount, currency), isPrivate)} (${currency}, ${rateUnavailableLabel})`;
    }
    return maskCurrency(
      formatCurrency(converted, effectiveDisplayCurrency),
      isPrivate,
    );
  };

  const investmentAccounts = accounts.filter(
    (account) => account.type === "investment" && account.is_active,
  );
  const investmentAccountIds = useMemo(
    () => new Set(investmentAccounts.map((account) => account.id)),
    [investmentAccounts],
  );

  // Trade histories + transfers are lazy-loaded on first open of the
  // Activity/Reporting tabs (the page no longer ships them with the
  // initial Portfolio payload). Prices are local state so a manual
  // price refresh can update them without a full route refresh.
  // All of this resets when fresh holdings/prices props arrive (e.g.
  // after a buy/sell refresh), so stale trades are never shown.
  const [stockTrades, setStockTrades] = useState(initialStockTrades);
  const [cryptoTrades, setCryptoTrades] = useState(initialCryptoTrades);
  const [etfTrades, setEtfTrades] = useState(initialEtfTrades);
  const [transfers, setTransfers] = useState(initialTransfers);
  const [pricesState, setPricesState] = useState(initialPrices);
  const [tradesLoaded, setTradesLoaded] = useState(
    () =>
      initialStockTrades.length + initialCryptoTrades.length + initialEtfTrades.length + initialTransfers.length > 0,
  );
  const [isTradesLoading, setIsTradesLoading] = useState(false);
  const [generalizedEvents, setGeneralizedEvents] = useState<EnrichedInvestmentAssetEvent[]>([]);
  const [generalizedEventsLoaded, setGeneralizedEventsLoaded] = useState(false);
  const [legacyIncomes, setLegacyIncomes] = useState<LegacyInvestmentIncome[]>([]);
  const [legacyIncomeOpen, setLegacyIncomeOpen] = useState<LegacyIncomeOpen>(null);
  const [swapHolding, setSwapHolding] = useState<EnrichedCryptoHolding | null>(null);
  const [editingSwap, setEditingSwap] = useState<CryptoSwap | null>(null);
  const [cryptoSwaps, setCryptoSwaps] = useState<CryptoSwap[]>([]);
  const [tradeSheet, setTradeSheet] = useState<{
    open: boolean;
    mode: AssetTradeMode;
    initialClass?: (typeof GENERALIZED_CLASS_ORDER)[number] | "stock" | "crypto" | "etf" | null;
    lockedAsset?: EnrichedInvestmentAsset | null;
    legacyHoldingId?: string;
    legacyEdit?: import("@/components/investments/forms/legacy-trade-form").LegacyEditInitial | null;
  }>({ open: false, mode: "create", initialClass: null, lockedAsset: null, legacyEdit: null });
  const [revalueAsset, setRevalueAsset] = useState<EnrichedInvestmentAsset | null>(null);
  const [incomeAsset, setIncomeAsset] = useState<EnrichedInvestmentAsset | null>(null);
  const [depositAsset, setDepositAsset] = useState<EnrichedInvestmentAsset | null>(null);
  const [editGenEvent, setEditGenEvent] = useState<{
    event: EnrichedInvestmentAssetEvent;
    asset: EnrichedInvestmentAsset | null;
  } | null>(null);
  const [deleteGenEvent, setDeleteGenEvent] = useState<EnrichedInvestmentAssetEvent | null>(null);
  const [holdingsFilter, setHoldingsFilter] = useState<HoldingsClassFilter>("all");
  const [holdingsSearch, setHoldingsSearch] = useState("");
  const [prevHoldings, setPrevHoldings] = useState({ stocks, cryptos, etfs, prices: initialPrices, generalizedAssets });
  if (
    stocks !== prevHoldings.stocks ||
    cryptos !== prevHoldings.cryptos ||
    etfs !== prevHoldings.etfs ||
    generalizedAssets !== prevHoldings.generalizedAssets ||
    initialPrices !== prevHoldings.prices
  ) {
    setPrevHoldings({ stocks, cryptos, etfs, prices: initialPrices, generalizedAssets });
    setGeneralizedEvents([]);
    setGeneralizedEventsLoaded(false);
    setLegacyIncomes([]);
    setStockTrades(initialStockTrades);
    setCryptoTrades(initialCryptoTrades);
    setEtfTrades(initialEtfTrades);
    setTransfers(initialTransfers);
    setPricesState(initialPrices);
    setTradesLoaded(
      initialStockTrades.length + initialCryptoTrades.length + initialEtfTrades.length + initialTransfers.length > 0,
    );
    setIsTradesLoading(false);
  }

  const latestPriceFetchedAt = pricesState.reduce<string | null>(
    (latest, p) => (!latest || p.fetchedAt > latest ? p.fetchedAt : latest),
    null,
  );

  // Transfers strictly relevant to investment accounts (funding or withdrawals)
  const investmentTransfers = useMemo(
    () =>
      transfers.filter(
        (transfer) =>
          (transfer.from_account_id &&
            investmentAccountIds.has(transfer.from_account_id)) ||
          (transfer.to_account_id &&
            investmentAccountIds.has(transfer.to_account_id)) ||
          transfer.from_account?.type === "investment" ||
          transfer.to_account?.type === "investment",
      ),
    [transfers, investmentAccountIds],
  );

  const [tab, setTab] = useState<TabKey>("portfolio");
  const tabScrollPositions = useRef<Record<TabKey, number>>({
    portfolio: 0,
    activity: 0,
    reporting: 0,
  });
  const pendingTabScrollPosition = useRef<number | null>(null);
  const tradesReloadAttempts = useRef(0);
  useEffect(() => {
    const position = pendingTabScrollPosition.current;
    if (position === null) return;

    const frame = window.requestAnimationFrame(() => {
      window.scrollTo(0, position);
      pendingTabScrollPosition.current = null;
    });

    return () => window.cancelAnimationFrame(frame);
  }, [tab]);

  // #4: preload generalized events so portfolio passive income/KPI isn't stale on first paint.
  useEffect(() => {
    if (generalizedEventsLoaded || generalizedAssets.length === 0) return;
    let cancelled = false;
    import("@/actions/investment-assets")
      .then(({ getInvestmentAssetEvents }) => getInvestmentAssetEvents())
      .then((genEvents) => {
        if (!cancelled) {
          setGeneralizedEvents(genEvents);
          setGeneralizedEventsLoaded(true);
        }
      })
      .catch(() => {
        // keep lazy-load fallback path
      });
    return () => {
      cancelled = true;
    };
  }, [generalizedEventsLoaded, generalizedAssets.length]);
  const [modal, setModal] = useState<"buy" | "sell" | "edit" | null>(null);
  const [assetKind] = useState<AssetKind>("crypto");
  const [accountId, setAccountId] = useState(() => {
    if (typeof window === "undefined") return investmentAccounts[0]?.id || "";
    const scopedKey = getInvestmentLastAccountStorageKey();
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(scopedKey);
      if (!saved) {
        // One-time migration from the legacy unscoped key (validated below
        // against this user's accounts before it is ever used).
        const legacy = localStorage.getItem(INVESTMENT_LAST_ACCOUNT_KEY);
        if (legacy) {
          if (investmentAccounts.some((a) => a.id === legacy)) {
            saved = legacy;
            try {
              localStorage.setItem(scopedKey, legacy);
            } catch {
              // Ignore storage errors.
            }
          }
          try {
            localStorage.removeItem(INVESTMENT_LAST_ACCOUNT_KEY);
          } catch {
            // Ignore storage errors.
          }
        }
      }
    } catch {
      saved = null;
    }
    const isValid = investmentAccounts.some((a) => a.id === saved);
    return isValid ? saved : investmentAccounts[0]?.id || "";
  });
  const [selectedId, setSelectedId] = useState("");
  const [ticker, setTicker] = useState("");
  const [symbol, setSymbol] = useState("BTC");
  const [lots, setLots] = useState("1");
  const [quantity, setQuantity] = useState("");
  const [amount, setAmount] = useState("");
  const [requestedAmount, setRequestedAmount] = useState("");
  const [price, setPrice] = useState("");
  const [fee, setFee] = useState("");
  const [date, setDate] = useState(() => getTodayDateStringInTimeZone(timeZone));
  const [notes, setNotes] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<Activity | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isRefreshingPrices, setIsRefreshingPrices] = useState(false);
  const [refreshMenuOpen, setRefreshMenuOpen] = useState(false);
  const [showCashBreakdown, setShowCashBreakdown] = useState(false);

  // --- Unsaved-changes guard for the trade sheet --------------------------
  // The baseline is captured one tick after the sheet opens so auto-filled
  // defaults (asset/price/date) are not mistaken for user edits.
  const tradeSnapshot = useMemo(
    () => ({
      assetKind,
      accountId,
      selectedId,
      ticker,
      symbol,
      lots,
      quantity,
      amount,
      requestedAmount,
      price,
      fee,
      date,
      notes,
    }),
    [
      assetKind,
      accountId,
      selectedId,
      ticker,
      symbol,
      lots,
      quantity,
      amount,
      requestedAmount,
      price,
      fee,
      date,
      notes,
    ],
  );

  // Filter states for Buku Transaksi (Activity Tab)
  const [activityKindFilter, setActivityKindFilter] = useState<
    "all" | "stock" | "crypto" | "etf" | "mutual_fund" | "bond" | "deposit" | "gold" | "other"
  >("all");
  const [activityActionFilter, setActivityActionFilter] = useState<
    "all" | "buy" | "sell" | "swap" | "income" | "revalue" | "rollover"
  >("all");
  const [activitySearch, setActivitySearch] = useState("");
  const ACTIVITY_PAGE_SIZE = 50;
  const [visibleActivityCount, setVisibleActivityCount] = useState(50);
  useEffect(() => {
    setVisibleActivityCount(ACTIVITY_PAGE_SIZE);
  }, [activityKindFilter, activityActionFilter, activitySearch]);

  // Period and Custom Range for Reporting Tab (Without "last_month")
  const [reportPeriod, setReportPeriod] = useState<ReportPeriod>("all");
  const [customRange, setCustomRange] = useState<{
    start: string;
    end: string;
  }>({
    start: format(startOfMonth(zonedTodayLocalNoon(timeZone)), "yyyy-MM-dd"),
    end: format(endOfMonth(zonedTodayLocalNoon(timeZone)), "yyyy-MM-dd"),
  });

  const priceMap = useMemo(
    () => new Map(pricesState.map((p) => [`${p.kind}:${p.symbol.toUpperCase()}`, p])),
    [pricesState],
  );
  const toIdr = useCallback(
    (amount: number, currency: string) => convertAmountSafe(amount, currency, "IDR", rates),
    [rates],
  );
  const portfolioCurrencies = new Set<string>(
    investmentAccounts.map((account) => account.currency || "IDR"),
  );
  for (const holding of stocks) {
    const costCurrency = holding.currency || holding.account?.currency || "IDR";
    const quote = priceMap.get(`stock:${(holding.ticker || "").toUpperCase()}`);
    portfolioCurrencies.add(costCurrency);
    if (quote && quote.price > 0) portfolioCurrencies.add(quote.currency);
  }
  for (const holding of cryptos) {
    const costCurrency = holding.price_currency || "IDR";
    const quote = priceMap.get(`crypto:${(holding.symbol || "").toUpperCase()}`);
    portfolioCurrencies.add(costCurrency);
    if (quote && quote.price > 0) portfolioCurrencies.add(quote.currency);
  }
  for (const holding of etfs) {
    const costCurrency = holding.currency || holding.account?.currency || "IDR";
    const quote = priceMap.get(`etf:${(holding.ticker || "").toUpperCase()}`);
    portfolioCurrencies.add(costCurrency);
    if (quote && quote.price > 0) portfolioCurrencies.add(quote.currency);
  }
  for (const asset of generalizedAssets) {
    portfolioCurrencies.add(asset.currency || "IDR");
    if (asset.asset_class === "gold" && asset.valuation_mode === "spot_auto") {
      portfolioCurrencies.add("USD");
    }
  }
  const hasMissingPortfolioFx = Array.from(portfolioCurrencies).some(
    (currency) => convertAmountSafe(1, currency, "IDR", rates) === null,
  );
  const marketValue = (
    kind: "stock" | "crypto" | "etf",
    symbol: string,
    quantity: number,
    cost: number,
    costCurrency: string,
  ): number | null => {
    const qty = Number(quantity) || 0;
    if (qty <= 0) return 0;
    const costIdr = toIdr(cost, costCurrency);
    const cached = priceMap.get(`${kind}:${symbol.toUpperCase()}`);
    if (!cached || !(cached.price > 0)) return costIdr;
    const conv = convertAmountSafe(qty * cached.price, cached.currency, "IDR", rates);
    // FX unknown: don't fake PnL as 0 by falling back to cost.
    if (conv === null) return null;
    return conv;
  };

  const stockCost = stocks.reduce(
    (total, holding) =>
      total +
      (toIdr(Number(holding.total_cost) || 0, holding.currency || holding.account?.currency || "IDR") ?? 0),
    0,
  );
  const cryptoCost = cryptos.reduce(
    (total, holding) =>
      total +
      (toIdr(Number(holding.cost_basis) || 0, holding.price_currency || "IDR") ?? 0),
    0,
  );
  const etfCost = etfs.reduce(
    (total, holding) =>
      total +
      (toIdr(Number(holding.total_cost) || 0, holding.currency || holding.account?.currency || "IDR") ?? 0),
    0,
  );
  const stockValue = stocks.reduce((total, holding) => {
    const shares =
      Number((holding as { total_shares?: number }).total_shares) ||
      Number(holding.lots || 0) * 100 ||
      0;
    return (
      total +
      (marketValue(
        "stock",
        holding.ticker || "",
        shares,
        Number(holding.total_cost) || 0,
        holding.currency || holding.account?.currency || "IDR",
      ) ?? 0)
    );
  }, 0);
  const cryptoValue = cryptos.reduce(
    (total, holding) =>
      total +
      (marketValue(
        "crypto",
        holding.symbol || "",
        Number(holding.quantity) || 0,
        Number(holding.cost_basis) || 0,
        holding.price_currency || "IDR",
      ) ?? 0),
    0,
  );
  const etfValue = etfs.reduce(
    (total, holding) =>
      total +
      (marketValue(
        "etf",
        holding.ticker || "",
        Number(holding.quantity) || 0,
        Number(holding.total_cost) || 0,
        holding.currency || holding.account?.currency || "IDR",
      ) ?? 0),
    0,
  );
  const cashValue = investmentAccounts.reduce(
    (total, account) =>
      total + (toIdr(Number(account.current_balance) || 0, account.currency || "IDR") ?? 0),
    0,
  );
  const spotGold = getSpotGold(pricesState);
  const generalizedValuations = useMemo(
    () =>
      new Map(
        generalizedAssets.map((asset) => [
          asset.id,
          valuationForAsset(asset, spotGold, rates),
        ]),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [generalizedAssets, rates, spotGold?.price, spotGold?.fetchedAt],
  );
  const generalizedValue = generalizedAssets.reduce((total, asset) => {
    const valuation = generalizedValuations.get(asset.id);
    if (!valuation) return total;
    return total + (generalizedToIdr(valuation.marketValueNative, asset.currency, rates) ?? 0);
  }, 0);
  const generalizedCost = generalizedAssets.reduce(
    (total, asset) =>
      total + (generalizedToIdr(Number(asset.cost_basis) || 0, asset.currency, rates) ?? 0),
    0,
  );
  const generalizedPassiveByAsset = useMemo(
    () => passiveIncomeByAsset(generalizedEvents),
    [generalizedEvents],
  );
  const generalizedPassiveIdr = useMemo(
    () =>
      generalizedEvents
        .filter((event) => event.event_type === "income")
        .reduce((total, event) => {
          const asset = generalizedAssets.find((a) => a.id === event.asset_id);
          return (
            total +
            (generalizedToIdr(Number(event.net_amount) || 0, asset?.currency || "IDR", rates) ?? 0)
          );
        }, 0),
    [generalizedEvents, generalizedAssets, rates],
  );
  const totalPortfolioValue = stockValue + cryptoValue + etfValue + generalizedValue + cashValue;
  const totalCostValue = stockCost + cryptoCost + etfCost + generalizedCost + cashValue;
  const unrealizedPnl = totalPortfolioValue - totalCostValue;
  const formatPortfolioValue = (amount: number) =>
    hasMissingPortfolioFx ? rateUnavailableLabel : fmt(amount, "IDR");

  type UnifiedActivity =
    | { source: "legacy"; kind: "stock" | "crypto" | "etf"; activity: Activity; date: string; createdAt: string; action: "buy" | "sell"; label: string; accountName: string; notes: string; currency: string }
    | { source: "legacyIncome"; kind: "stock" | "crypto" | "etf"; income: LegacyInvestmentIncome; date: string; createdAt: string; action: "income"; label: string; accountName: string; notes: string; currency: string }
    | { source: "cryptoSwap"; kind: "crypto"; swap: CryptoSwap; date: string; createdAt: string; action: "swap"; label: string; accountName: string; notes: string; currency: string }
    | { source: "generalized"; kind: GeneralizedAssetClass; event: EnrichedInvestmentAssetEvent; asset: EnrichedInvestmentAsset | undefined; date: string; createdAt: string; action: GeneralizedEventType; label: string; accountName: string; notes: string; currency: string };

  // Consolidated & sorted activity transactions (legacy + generalized)
  const allActivities = useMemo<UnifiedActivity[]>(
    () => {
      const swapTradeIds = new Set(
        cryptoTrades
          .filter((trade) => Boolean((trade as EnrichedCryptoTrade & { swap_id?: string | null }).swap_id))
          .map((trade) => trade.id),
      );
      const legacy: UnifiedActivity[] = [...stockTrades, ...cryptoTrades, ...etfTrades]
        .filter((activity) => !swapTradeIds.has(activity.id))
        .map((activity) => {
        const kind = getActivityKind(activity);
        return {
          source: "legacy" as const,
          kind,
          activity,
          date: activity.trade_date,
          createdAt: activity.created_at || "",
          action: activity.type,
          label: getActivityTicker(activity, kind),
          accountName: activity.account?.name || "",
          notes: activity.notes || "",
          currency:
            (activity as { currency?: string }).currency ||
            (kind === "crypto" ? (activity as { price_currency?: string }).price_currency : undefined) ||
            activity.account?.currency ||
            "IDR",
        };
      });
      const gen: UnifiedActivity[] = generalizedEvents.map((event) => {
        const asset = generalizedAssets.find((a) => a.id === event.asset_id) ?? event.asset;
        return {
          source: "generalized" as const,
          kind: (asset?.asset_class || "other") as GeneralizedAssetClass,
          event,
          asset: asset ?? undefined,
          date: event.event_date,
          createdAt: event.created_at || "",
          action: event.event_type,
          label: asset?.name || "?",
          accountName: event.account?.name || "",
          notes: event.notes || "",
          currency: asset?.currency || event.account?.currency || "IDR",
        };
      });
      const legacyIncomeRows: UnifiedActivity[] = legacyIncomes.map((income) => ({
        source: "legacyIncome" as const,
        kind: income.asset_kind,
        income,
        date: income.income_date,
        createdAt: income.created_at || "",
        action: "income" as const,
        label: income.symbol,
        accountName: ((income as LegacyInvestmentIncome & { account?: { name?: string } | null }).account?.name) || "",
        notes: income.notes || "",
        currency: income.currency || "IDR",
      }));
      const swapRows: UnifiedActivity[] = cryptoSwaps.map((swap) => ({
        source: "cryptoSwap" as const,
        kind: "crypto" as const,
        swap,
        date: swap.trade_date,
        createdAt: swap.created_at || "",
        action: "swap" as const,
        label: `${swap.source_symbol} → ${swap.destination_symbol}`,
        accountName: swap.account?.name || "",
        notes: swap.notes || "",
        currency: swap.quote_currency || "IDR",
      }));
      return [...legacy, ...gen, ...legacyIncomeRows, ...swapRows].sort(
        (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime() || new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
      );
    },
    [stockTrades, cryptoTrades, etfTrades, generalizedEvents, generalizedAssets, legacyIncomes, cryptoSwaps],
  );

  // Filtered activity for Buku Transaksi tab
  const filteredActivities = useMemo(() => {
    const query = activitySearch.trim().toLowerCase();
    return allActivities.filter((row) => {
      if (activityKindFilter !== "all" && row.kind !== activityKindFilter) return false;
      if (activityActionFilter !== "all" && row.action !== activityActionFilter) return false;
      if (query) {
        const hay = `${row.label} ${row.notes} ${row.accountName}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });
  }, [allActivities, activityKindFilter, activityActionFilter, activitySearch]);

  const visibleActivities = useMemo(
    () => filteredActivities.slice(0, visibleActivityCount),
    [filteredActivities, visibleActivityCount],
  );

  const groupedActivities = useMemo(() => {
    const groups: Array<{ dateKey: string; items: UnifiedActivity[] }> = [];
    const index = new Map<string, number>();
    for (const row of visibleActivities) {
      const dateKey = instantToDateStringInTimeZone(row.date, timeZone);
      const existing = index.get(dateKey);
      if (existing === undefined) {
        index.set(dateKey, groups.length);
        groups.push({ dateKey, items: [row] });
      } else {
        groups[existing].items.push(row);
      }
    }
    return groups;
  }, [visibleActivities, timeZone]);

  const activitySummary = useMemo(() => {
    const byCurrency: Record<string, { buy: number; sell: number; income: number; count: number }> = {};
    for (const row of filteredActivities) {
      const currency = row.currency || "IDR";
      const bucket = byCurrency[currency] || (byCurrency[currency] = { buy: 0, sell: 0, income: 0, count: 0 });
      bucket.count += 1;
      if (row.source === "legacy") {
        const gross = getActivityGross(row.activity, row.kind as AssetKind);
        if (row.action === "buy") bucket.buy += gross;
        else bucket.sell += gross;
      } else if (row.source === "cryptoSwap") {
        // Quote value is internal, not cash in or out.
      } else if (row.source === "legacyIncome") {
        bucket.income += Number(row.income.amount) || 0;
      } else {
        const action = row.action;
        if (action === "income") {
          bucket.income += Number(row.event.net_amount) || 0;
        } else if (action === "buy") {
          bucket.buy += Number(row.event.gross_amount) || 0;
        } else if (action === "sell") {
          bucket.sell += Number(row.event.gross_amount) || 0;
        }
        // revalue/rollover have no cash-flow bucket total; counted in entries only
      }
    }
    return Object.entries(byCurrency).sort(([a], [b]) => a.localeCompare(b));
  }, [filteredActivities]);

  // Interval calculation for Reporting Tab
  const { intervalStart, intervalEnd } = useMemo(() => {
    const now = zonedTodayLocalNoon(timeZone);
    if (reportPeriod === "this_month") {
      return {
        intervalStart: startOfMonth(now),
        intervalEnd: endOfMonth(now),
      };
    }
    if (reportPeriod === "this_year") {
      return {
        intervalStart: startOfYear(now),
        intervalEnd: endOfYear(now),
      };
    }
    if (reportPeriod === "custom") {
      return {
        intervalStart: customRange.start
          ? parseISO(customRange.start)
          : startOfMonth(now),
        intervalEnd: customRange.end
          ? endOfDay(parseISO(customRange.end))
          : endOfMonth(now),
      };
    }
    return { intervalStart: null, intervalEnd: null };
  }, [reportPeriod, customRange, timeZone]);

  const isDateInInterval = useCallback(
    (dateStr: string) => {
      if (!intervalStart || !intervalEnd) return true;
      try {
        const d = parseISO(instantToDateStringInTimeZone(dateStr, timeZone));
        return isWithinInterval(d, { start: intervalStart, end: intervalEnd });
      } catch {
        return true;
      }
    },
    [intervalStart, intervalEnd, timeZone],
  );

  const reportStockTrades = useMemo(
    () => stockTrades.filter((tr) => isDateInInterval(tr.trade_date)),
    [stockTrades, isDateInInterval],
  );

  const reportCryptoTrades = useMemo(
    () => cryptoTrades.filter((tr) => isDateInInterval(tr.trade_date)),
    [cryptoTrades, isDateInInterval],
  );

  const reportEtfTrades = useMemo(
    () => etfTrades.filter((tr) => isDateInInterval(tr.trade_date)),
    [etfTrades, isDateInInterval],
  );

  const reportTransfers = useMemo(
    () => investmentTransfers.filter((tr) => isDateInInterval(tr.transfer_date)),
    [investmentTransfers, isDateInInterval],
  );

  const reportGeneralizedEvents = useMemo(
    () => generalizedEvents.filter((ev) => isDateInInterval(ev.event_date)),
    [generalizedEvents, isDateInInterval],
  );
  const reportLegacyIncomes = useMemo(
    () => legacyIncomes.filter((ev) => isDateInInterval(ev.income_date)),
    [legacyIncomes, isDateInInterval],
  );
  const reportCryptoSwaps = useMemo(
    () => cryptoSwaps.filter((swap) => isDateInInterval(swap.trade_date)),
    [cryptoSwaps, isDateInInterval],
  );

  const reportCurrencies = useMemo(() => {
    const currencies = new Set<string>();
    for (const trade of reportStockTrades) currencies.add(getTradeCurrency(trade, "stock"));
    for (const trade of reportCryptoTrades) currencies.add(getTradeCurrency(trade, "crypto"));
    for (const trade of reportEtfTrades) currencies.add(getTradeCurrency(trade, "etf"));
    for (const ev of reportGeneralizedEvents) {
      const asset = generalizedAssets.find((a) => a.id === ev.asset_id) ?? ev.asset;
      currencies.add(asset?.currency || "IDR");
    }
    for (const ev of reportLegacyIncomes) {
      currencies.add(ev.currency || "IDR");
    }
    for (const swap of reportCryptoSwaps) currencies.add(swap.quote_currency || "IDR");
    return Array.from(currencies).sort((a, b) => a.localeCompare(b));
  }, [reportStockTrades, reportCryptoTrades, reportEtfTrades, reportGeneralizedEvents, generalizedAssets, reportLegacyIncomes, reportCryptoSwaps]);
  const [selectedReportCurrency, setSelectedReportCurrency] = useState(displayCurrency);
  const reportCurrency = reportCurrencies.includes(selectedReportCurrency)
    ? selectedReportCurrency
    : reportCurrencies.includes(displayCurrency)
      ? displayCurrency
      : reportCurrencies[0] || displayCurrency;

  // Historical trading results remain in their settlement currencies.
  const reportingStats = useMemo(() => {
    const stockSales = reportStockTrades.filter((tr) => tr.type === "sell");
    const cryptoSales = reportCryptoTrades.filter((tr) => {
      if (tr.type !== "sell") return false;
      // Fee-disposal leg of a crypto swap is not a trading sale; the source leg carries the realized PnL.
      const side = (tr as { swap_side?: string | null }).swap_side;
      return side !== "fee";
    });
    const etfSales = reportEtfTrades.filter((tr) => tr.type === "sell");
    const allSales = [...stockSales, ...cryptoSales, ...etfSales];
    const netPnlByCurrency: Record<string, number> = {};
    const gainByCurrency: Record<string, number> = {};
    const lossByCurrency: Record<string, number> = {};
    const feesByCurrency: Record<string, number> = {};
    const passiveIncomeByCurrency: Record<string, number> = {};
    let winningTradesCount = 0;
    let losingTradesCount = 0;
    const assetMap = new Map<string, {
      kind: AssetKind;
      symbol: string;
      currency: string;
      netPnl: number;
      gain: number;
      loss: number;
      tradesCount: number;
      winCount: number;
      tradeLike: boolean;
    }>();
    const addSale = (trade: Activity, kind: AssetKind, symbol: string) => {
      const currency = getTradeCurrency(trade, kind);
      const pnl = Number(trade.realized_pnl) || 0;
      netPnlByCurrency[currency] = (netPnlByCurrency[currency] || 0) + pnl;
      if (pnl > 0) {
        gainByCurrency[currency] = (gainByCurrency[currency] || 0) + pnl;
        winningTradesCount += 1;
      } else if (pnl < 0) {
        lossByCurrency[currency] = (lossByCurrency[currency] || 0) + Math.abs(pnl);
        losingTradesCount += 1;
      }

      const key = `${kind}:${symbol}:${currency}`;
      const asset = assetMap.get(key) || {
        kind,
        symbol,
        currency,
        netPnl: 0,
        gain: 0,
        loss: 0,
        tradesCount: 0,
        winCount: 0,
        tradeLike: true,
      };
      asset.netPnl += pnl;
      asset.tradesCount += 1;
      if (pnl > 0) {
        asset.gain += pnl;
        asset.winCount += 1;
      } else if (pnl < 0) {
        asset.loss += Math.abs(pnl);
      }
      assetMap.set(key, asset);
    };

    for (const trade of stockSales) addSale(trade, "stock", trade.ticker);
    for (const trade of cryptoSales) addSale(trade, "crypto", trade.symbol);
    for (const trade of etfSales) addSale(trade, "etf", trade.ticker);

    // Include generalized asset sell realized PnL in main KPIs (same currency buckets).
    // Deposit settlements are not trading sales; they must not inflate win rate / "penjualan".
    for (const ev of reportGeneralizedEvents) {
      if (ev.event_type === "income") {
        const asset = generalizedAssets.find((a) => a.id === ev.asset_id) ?? ev.asset;
        const currency = asset?.currency || "IDR";
        const amount = Number(ev.net_amount) || 0;
        if (amount > 0) passiveIncomeByCurrency[currency] = (passiveIncomeByCurrency[currency] || 0) + amount;
        continue;
      }
      if (ev.event_type !== "sell") continue;
      const asset = generalizedAssets.find((a) => a.id === ev.asset_id) ?? ev.asset;
      const currency = asset?.currency || "IDR";
      const symbol = asset?.name || "?";
      const pnl = Number(ev.realized_pnl) || 0;
      const tradeLike = !isDepositLikeAsset(asset?.asset_class);
      if (tradeLike) {
        netPnlByCurrency[currency] = (netPnlByCurrency[currency] || 0) + pnl;
        if (pnl > 0) {
          gainByCurrency[currency] = (gainByCurrency[currency] || 0) + pnl;
          winningTradesCount += 1;
        } else if (pnl < 0) {
          lossByCurrency[currency] = (lossByCurrency[currency] || 0) + Math.abs(pnl);
          losingTradesCount += 1;
        }
      }
      const gKind = (asset?.asset_class || "other") as AssetKind;
      const key = `${gKind}:${symbol}:${currency}`;
      const row = assetMap.get(key) ?? { kind: gKind, symbol, currency, netPnl: 0, gain: 0, loss: 0, tradesCount: 0, winCount: 0, tradeLike };
      row.netPnl += pnl;
      row.tradesCount += 1;
      if (pnl > 0) { row.gain += pnl; if (tradeLike) row.winCount += 1; }
      else if (pnl < 0) { row.loss += Math.abs(pnl); }
      assetMap.set(key, row);
    }

    const feeRecords: Array<{
      id: string;
      date: string;
      type: string;
      reference: string;
      amount: number;
      currency: string;
    }> = [];
    const addFee = (
      id: string,
      date: string,
      type: string,
      reference: string,
      amount: number,
      currency: string,
    ) => {
      if (amount <= 0) return;
      feesByCurrency[currency] = (feesByCurrency[currency] || 0) + amount;
      feeRecords.push({ id, date, type, reference, amount, currency });
    };

    for (const trade of reportStockTrades) {
      addFee(`stock-${trade.id}`, trade.trade_date, i18n.feesStock, "", Number(trade.stamp_duty) || 0, getTradeCurrency(trade, "stock"));
    }
    for (const trade of reportCryptoTrades) {
      addFee(
        `crypto-${trade.id}`,
        trade.trade_date,
        i18n.feesCrypto,
        `${trade.symbol} Ã‚Â· ${trade.type === "buy" ? i18n.buy : i18n.sell}`,
        Number(trade.fee_amount) || 0,
        trade.fee_currency || getTradeCurrency(trade, "crypto"),
      );
    }
    for (const trade of reportEtfTrades) {
      addFee(
        `etf-${trade.id}`,
        trade.trade_date,
        isEn ? "US ETF broker fee" : "Fee broker ETF AS",
        `${trade.ticker} Ã‚Â· ${trade.type === "buy" ? i18n.buy : i18n.sell}`,
        Number(trade.fee_amount) || 0,
        getTradeCurrency(trade, "etf"),
      );
    }
    for (const swap of reportCryptoSwaps) {
      // Cash fee is already carried by the source trade's fee_amount; add only asset-denominated fees here.
      if (swap.fee_asset_kind === "cash" || swap.fee_asset_kind === "none") continue;
      const amount = Number(swap.fee_quote_amount) || 0;
      if (amount <= 0) continue;
      addFee(
        `crypto-swap-fee-${swap.id}`,
        swap.trade_date,
        isEn ? "Crypto swap fee" : "Biaya swap kripto",
        `${swap.source_symbol} -> ${swap.destination_symbol}`,
        amount,
        swap.fee_currency || swap.quote_currency || "IDR",
      );
    }

    for (const ev of reportGeneralizedEvents) {
      const fee = Number(ev.fee_amount) || 0;
      if (fee <= 0) continue;
      const asset = generalizedAssets.find((a) => a.id === ev.asset_id) ?? ev.asset;
      const currency = asset?.currency || "IDR";
      const label = (i18n.generalized.classes as Record<string, string>)[asset?.asset_class || "other"] || (isEn ? "Other asset" : "Aset lain");
      addFee(`gen-${ev.id}`, ev.event_date, label, asset?.name || "?", fee, currency);
    }

    for (const income of reportLegacyIncomes) {
      const currency = income.currency || "IDR";
      const amount = Number(income.amount) || 0;
      if (amount <= 0) continue;
      passiveIncomeByCurrency[currency] = (passiveIncomeByCurrency[currency] || 0) + amount;
    }
    for (const transfer of reportTransfers) {
      const fields = transfer as { from_currency?: string | null; fee_currency?: string | null };
      addFee(
        `transfer-${transfer.id}`,
        transfer.transfer_date,
        i18n.feesTransfer,
        transfer.description || `${transfer.from_account?.name || "-"} -> ${transfer.to_account?.name || "-"}`,
        Number(transfer.fee_amount) || 0,
        fields.from_currency || fields.fee_currency || "IDR",
      );
    }

    const assetPerformance = Array.from(assetMap.values()).sort(
      (a, b) => a.currency.localeCompare(b.currency) || b.netPnl - a.netPnl,
    );
    feeRecords.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    const generalizedSellCount = reportGeneralizedEvents.filter((ev) => {
      if (ev.event_type !== "sell") return false;
      const asset = generalizedAssets.find((a) => a.id === ev.asset_id) ?? ev.asset;
      return !isDepositLikeAsset(asset?.asset_class);
    }).length;
    const totalClosedCount = allSales.length + generalizedSellCount;

    return {
      netPnlByCurrency,
      gainByCurrency,
      lossByCurrency,
      feesByCurrency,
      passiveIncomeByCurrency,
      totalClosedCount,
      winningTradesCount,
      losingTradesCount,
      winRate: totalClosedCount > 0 ? Math.round((winningTradesCount / totalClosedCount) * 100) : 0,
      assetPerformance,
      feeRecords,
    };
  }, [reportStockTrades, reportCryptoTrades, reportEtfTrades, reportTransfers, reportGeneralizedEvents, reportLegacyIncomes, reportCryptoSwaps, generalizedAssets, i18n, isEn]);

  // Donut chart data - warna paten per jenis aset (biar ETF & Kas beda,
  // dan nggak geser kalau salah satu nilainya 0)
  const allocationData = useMemo(
    () =>
      hasMissingPortfolioFx ? [] : [
        { key: "cash", name: isEn ? "Cash" : "Kas", value: cashValue, color: "var(--token-chart-1)" },
        { key: "stock", name: isEn ? "Stocks" : "Saham", value: stockValue, color: "var(--token-chart-2)" },
        { key: "crypto", name: isEn ? "Crypto" : "Kripto", value: cryptoValue, color: "var(--token-chart-3)" },
        { key: "etf", name: isEn ? "US ETFs" : "ETF AS", value: etfValue, color: "var(--token-chart-4)" },
      ...GENERALIZED_CLASS_ORDER.map((assetClass) => ({
        key: assetClass,
        name:
          (t.investments.generalized.classes as Record<string, string>)[assetClass] ||
          assetClass,
        value: generalizedAssets
          .filter((a) => a.asset_class === assetClass)
          .reduce((total, asset) => {
            const valuation = generalizedValuations.get(asset.id);
            return total + (valuation ? (generalizedToIdr(valuation.marketValueNative, asset.currency, rates) ?? 0) : 0);
          }, 0),
        color: ALLOCATION_COLORS[assetClass] || "var(--token-chart-5)",
      })),
      ].filter((d) => d.value > 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cashValue, stockValue, cryptoValue, etfValue, generalizedAssets, generalizedValuations, rates, isEn, hasMissingPortfolioFx],
  );
  const attentionItems = useMemo(
    () => buildAttentionItems(generalizedAssets, getTodayDateStringInTimeZone(timeZone)),
    [generalizedAssets, timeZone],
  );
  const holdingsQuery = holdingsSearch.trim().toLowerCase();
  const matchesHoldingsSearch = (...texts: Array<string | null | undefined>) =>
    !holdingsQuery ||
    texts
      .filter(Boolean)
      .join(" ")
      .toLowerCase()
      .includes(holdingsQuery);
  const filteredStocks =
    holdingsFilter === "all" || holdingsFilter === "stock"
      ? stocks.filter((h) => matchesHoldingsSearch(h.ticker, h.account?.name))
      : [];
  const filteredCryptos =
    holdingsFilter === "all" || holdingsFilter === "crypto"
      ? cryptos.filter((h) => matchesHoldingsSearch(h.symbol, h.account?.name))
      : [];
  const filteredEtfs =
    holdingsFilter === "all" || holdingsFilter === "etf"
      ? etfs.filter((h) => matchesHoldingsSearch(h.ticker, h.account?.name))
      : [];
  const filteredGeneralizedAssets = generalizedAssets.filter(
    (a) =>
      (holdingsFilter === "all" || holdingsFilter === a.asset_class) &&
      matchesHoldingsSearch(a.name, a.institution, a.code),
  );
  const todayDateStr = getTodayDateStringInTimeZone(timeZone);

  // Bar chart data - P&L per aset (dari reportingStats yang sudah ada)
  const [showAllPnl, setShowAllPnl] = useState(false);
  const pnlBarDataFull = useMemo(
    () =>
      reportingStats.assetPerformance
        .filter((a) => a.currency === reportCurrency)
        .map((a) => ({
        symbol: a.symbol,
        pnl: a.netPnl,
      })),
    [reportingStats.assetPerformance, reportCurrency],
  );
  const pnlBarData = useMemo(
    () =>
      showAllPnl
        ? pnlBarDataFull
        : [...pnlBarDataFull]
            .sort((a, b) => Math.abs(b.pnl) - Math.abs(a.pnl))
            .slice(0, 5),
    [pnlBarDataFull, showAllPnl],
  );

  // Line chart - kumulatif P&L over time (ikut filter periode), normalized to IDR
  const cumulativePnlData = useMemo(() => {
    const dailyPnl = new Map<string, number>();
    const addSell = (date: string, pnl: number, currency: string) => {
      if (currency !== reportCurrency) return;
      dailyPnl.set(date, (dailyPnl.get(date) || 0) + pnl);
    };
    for (const t of reportStockTrades) {
      if (t.type === "sell")
        addSell(instantToDateStringInTimeZone(t.trade_date, timeZone), Number(t.realized_pnl) || 0, getTradeCurrency(t, "stock"));
    }
    for (const t of reportCryptoTrades) {
      if (t.type === "sell")
        addSell(instantToDateStringInTimeZone(t.trade_date, timeZone), Number(t.realized_pnl) || 0, getTradeCurrency(t, "crypto"));
    }
    for (const t of reportEtfTrades) {
      if (t.type === "sell")
        addSell(instantToDateStringInTimeZone(t.trade_date, timeZone), Number(t.realized_pnl) || 0, getTradeCurrency(t, "etf"));
    }
    for (const ev of reportGeneralizedEvents) {
      if (ev.event_type !== "sell") continue;
      const asset = generalizedAssets.find((a) => a.id === ev.asset_id) ?? ev.asset;
      if (isDepositLikeAsset(asset?.asset_class)) continue;
      addSell(
        instantToDateStringInTimeZone(ev.event_date, timeZone),
        Number(ev.realized_pnl) || 0,
        asset?.currency || "IDR",
      );
    }
    const sorted = Array.from(dailyPnl.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([date, pnl]) => ({ date, pnl }));

    return sorted.reduce<Array<{ date: string; cumulative: number }>>(
      (result, trade) => {
        const previous = result[result.length - 1]?.cumulative || 0;
        return [
          ...result,
          { date: trade.date, cumulative: previous + trade.pnl },
        ];
      },
      [],
    );
  }, [reportStockTrades, reportCryptoTrades, reportEtfTrades, reportGeneralizedEvents, generalizedAssets, reportCurrency, timeZone]); // Real-time calculation helpers for modals


  const selectedCrypto = cryptos.find((holding) => holding.id === selectedId);
  const selectedEtf = etfs.find((holding) => holding.id === selectedId);
  const selectedAccount = accounts.find((account) => account.id === accountId);


  const loadTradesIfNeeded = async (force = false) => {
    if ((!force && tradesLoaded) || isTradesLoading) return;
    setIsTradesLoading(true);
    try {
      const [{ getInvestmentTradesHistory, getLegacyInvestmentIncomes }, { getCryptoTrades, getCryptoSwaps }, { getEtfTrades }, { getTransfers }, { getInvestmentAssetEvents }] =
        await Promise.all([
          import("@/actions/investments"),
          import("@/actions/crypto"),
          import("@/actions/etf"),
          import("@/actions/transfers"),
          import("@/actions/investment-assets"),
        ]);
      const investmentIds = accounts
        .filter((a) => a.type === "investment")
        .map((a) => a.id);
      const [stockHistory, cryptoHistory, etfHistory, investmentTransfersList, legacyIncomeRows, swapHistory] =
        await Promise.all([
          getInvestmentTradesHistory(),
          getCryptoTrades(),
          getEtfTrades(),
          getTransfers(investmentIds),
          getLegacyInvestmentIncomes(),
          getCryptoSwaps(),
        ]);
      setStockTrades(stockHistory);
      setCryptoTrades(cryptoHistory);
      setCryptoSwaps(swapHistory);
      setEtfTrades(etfHistory);
      setTransfers(investmentTransfersList);
      setLegacyIncomes((legacyIncomeRows as LegacyInvestmentIncome[]) || []);
      setTradesLoaded(true);
      if (!generalizedEventsLoaded) {
        try {
          const genEvents = await getInvestmentAssetEvents();
          setGeneralizedEvents(genEvents);
          setGeneralizedEventsLoaded(true);
        } catch {
          // Generalized history is supplementary; legacy tabs keep working.
        }
      }
    } catch {
      toast.error(isEn ? "Failed to load trade history" : "Gagal memuat riwayat transaksi");
    } finally {
      setIsTradesLoading(false);
    }
  };

  const changeTab = (nextTab: TabKey) => {
    if (nextTab === tab) return;
    tabScrollPositions.current[tab] = window.scrollY;
    pendingTabScrollPosition.current = tabScrollPositions.current[nextTab];
    setTab(nextTab);
    if (nextTab !== "portfolio") {
      void loadTradesIfNeeded();
    }
  };

  // After a save/edit elsewhere, router.refresh() delivers fresh holdings
  // props and the render-phase reset above clears the lazy trade lists
  // (tradesLoaded -> false). Reload them when the user is still looking at
  // Activity/Reporting instead of leaving an empty book; the attempt cap
  // prevents a retry loop if loading keeps failing.
  useEffect(() => {
    if (tradesLoaded) tradesReloadAttempts.current = 0;
  }, [tradesLoaded]);
  useEffect(() => {
    if (tab === "portfolio" || tradesLoaded || isTradesLoading) return;
    if (tradesReloadAttempts.current >= 2) return;
    tradesReloadAttempts.current += 1;
    void loadTradesIfNeeded();
  }, [tab, tradesLoaded, isTradesLoading, loadTradesIfNeeded]);

  // Synchronize crypto percentage slider
  // Switcher Saham/Kripto/ETF di form yang sama: jangan bawa symbol antar
  // jenis biar BTC gak nyangkut ke ETF (dan sebaliknya).


  // Buy/sell legacy (stock/crypto/etf) uses the unified AssetTradeSheet.
  // Edit from trade book still uses the legacy modal below.
  const openBuy = (
    kind: AssetKind,
    holding?: EnrichedStockHolding | EnrichedCryptoHolding | EnrichedEtfHolding,
  ) => {
    setTradeSheet({ open: true, mode: "buy", initialClass: kind, lockedAsset: null, legacyHoldingId: holding?.id });
  };

  const openSell = (
    kind: AssetKind,
    holding?: EnrichedStockHolding | EnrichedCryptoHolding | EnrichedEtfHolding,
  ) => {
    setTradeSheet({ open: true, mode: "legacy-sell", initialClass: kind, lockedAsset: null, legacyHoldingId: holding?.id });
  };

  const handleDelete = (trade: Activity) => {
    setDeleteTarget(trade);
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    const kind = getActivityKind(deleteTarget);
    const result =
      kind === "etf"
        ? await deleteEtfTrade(deleteTarget.id)
        : kind === "crypto"
          ? await deleteCryptoTrade(deleteTarget.id)
          : await deleteStockTrade(deleteTarget.id);
    if (result.error) {
      toast.error(result.error);
    } else {
      toast.success(
        kind === "etf"
          ? i18n.etf.deleted
          : kind === "crypto"
            ? i18n.deleteCryptoSuccess
            : i18n.deleteSuccess,
      );
      router.refresh();
      void loadTradesIfNeeded(true);
    }
    setIsDeleting(false);
    setDeleteTarget(null);
  };

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-3.5 px-1 pb-20 sm:gap-4 sm:px-2">
      {/* Header: title row + total row, actions compact */}
      <header className="glass-soft rounded-2xl p-3.5 sm:p-5">
        {/* flex-wrap + basis-56: on narrow screens the action buttons drop
            below the title instead of squeezing it into a truncated ellipsis */}
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-3">
          <div className="flex min-w-0 flex-1 basis-56 items-center gap-2.5">
            <div className="min-w-0">
              <h1 className="text-2xl font-extrabold leading-tight tracking-tight text-foreground sm:text-3xl">
                {i18n.title}
              </h1>
              <p className="mt-1 text-sm text-foreground-secondary">
                {i18n.subtitle}
              </p>
            </div>
          </div>
          {/* Mobile: compact equal-width action buttons under the title;
              sm+: icon pills inline with the title */}
          <div className="grid w-full shrink-0 grid-cols-2 gap-2 sm:flex sm:w-auto sm:items-center sm:gap-1.5">
            <Popover open={refreshMenuOpen} onOpenChange={setRefreshMenuOpen}>
              <PopoverTrigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={isRefreshingPrices}
                  title={isEn ? "Refresh Prices" : "Refresh Harga"}
                  className="min-h-11 gap-1.5 rounded-xl px-3 py-2 text-xs font-bold leading-tight sm:min-h-11 sm:rounded-full sm:px-3 sm:py-2"
                >
                  <RefreshCw className={cn("h-4 w-4 shrink-0", isRefreshingPrices && "animate-spin")} />
                  <span className="leading-tight sm:hidden">{isEn ? "Refresh" : "Refresh"}</span>
                  <span className="hidden leading-tight sm:inline">{isEn ? "Refresh" : "Refresh"}</span>
                  <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-70" />
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-56 p-1.5">
                <p className="px-2 py-1.5 text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                  {isEn ? "Refresh prices" : "Pilih yang di-refresh"}
                </p>
                {([
                  ["all", isEn ? "All prices" : "Semua harga"],
                  ["stock", isEn ? "Stocks" : "Saham"],
                  ["crypto", isEn ? "Crypto" : "Kripto"],
                  ["etf", isEn ? "ETF" : "ETF"],
                  ["gold", isEn ? "Gold price" : "Harga emas"],
                  ["mutual_fund", isEn ? "Mutual fund NAV" : "NAB reksadana"],
                ] as const).map(([scope, label]) => (
                  <button
                    key={scope}
                    type="button"
                    disabled={isRefreshingPrices}
                    onClick={async () => {
                      setRefreshMenuOpen(false);
                      setIsRefreshingPrices(true);
                      try {
                        const { refreshAssetPricesAction, getHeldAssetPricesAction } =
                          await import("@/actions/asset-prices");
                        const res = await refreshAssetPricesAction(scope);
                        if (res?.error) {
                          toast.error(res.error);
                        } else {
                          toast.success(
                            "updated" in res && res.updated === 0
                              ? (isEn ? "Prices are already fresh" : "Harga sudah mutakhir")
                              : (scope === "mutual_fund"
                                  ? (isEn ? "Mutual fund NAV updated" : "NAB reksadana diperbarui")
                                  : scope === "gold"
                                    ? (isEn ? "Gold price updated" : "Harga emas diperbarui")
                                    : (isEn ? "Market prices updated" : "Harga pasar diperbarui")),
                          );
                          try {
                            const fresh = await getHeldAssetPricesAction();
                            if (!("error" in fresh) && fresh.prices) {
                              setPricesState(fresh.prices);
                              if (scope === "gold" || scope === "mutual_fund" || scope === "all") {
                                router.refresh();
                              }
                            } else {
                              router.refresh();
                            }
                          } catch {
                            router.refresh();
                          }
                        }
                      } finally {
                        setIsRefreshingPrices(false);
                      }
                    }}
                    className="flex w-full items-center rounded-lg px-2 py-2 text-left text-xs font-bold text-foreground hover:glass-soft disabled:opacity-50"
                  >
                    {label}
                  </button>
                ))}
              </PopoverContent>
            </Popover>
            <Button
              variant="outline"
              onClick={() =>
                setTradeSheet({ open: true, mode: "create", initialClass: null, lockedAsset: null })
              }
              title={i18n.generalized.addAsset}
              className="min-h-11 gap-1.5 rounded-xl px-3 py-2 text-xs font-bold leading-tight shadow-xs sm:h-11 sm:rounded-full sm:px-4 sm:py-2.5 sm:text-sm"
            >
              <Plus className="h-4 w-4 shrink-0" />
              <span className="leading-tight">{i18n.generalized.addAsset}</span>
            </Button>
          </div>
        </div>
        <div className="mt-3">
          <div className="relative">
              <button
                type="button"
                onClick={() => setShowCashBreakdown((prev) => !prev)}
                className="glass-soft flex w-full flex-col items-start gap-2.5 rounded-xl px-4 py-3 text-left transition-colors hover:text-primary min-[480px]:flex-row min-[480px]:items-end min-[480px]:justify-between min-[480px]:gap-3"
              >
                <span className="flex min-w-0 flex-col">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary leading-none">
                    {i18n.totalPortfolio} ({effectiveDisplayCurrency})
                  </span>
                  <span className="mt-1 break-words font-mono text-lg font-black leading-none text-foreground sm:text-2xl">
                    {isRefreshingPrices ? (
                      <span className="inline-block h-6 w-32 animate-pulse rounded-md bg-secondary sm:h-8 sm:w-40" />
                    ) : (
                      formatPortfolioValue(totalPortfolioValue)
                    )}
                  </span>
                </span>
                <span className="flex min-w-0 flex-col items-start min-[480px]:shrink-0 min-[480px]:items-end">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary leading-none">
                    {isEn ? "Unrealized P&L" : "Unrealized P&L"} ({effectiveDisplayCurrency})
                  </span>
                  {isRefreshingPrices ? (
                    <>
                      <span className="mt-1 inline-block h-3.5 w-20 animate-pulse rounded bg-secondary" />
                      <span className="mt-0.5 inline-block h-2.5 w-14 animate-pulse rounded bg-surface-subtle" />
                    </>
                  ) : (
                    <>
                      <span
                        className={cn(
                          "mt-1 break-words font-mono text-xs font-black leading-none",
                          hasMissingPortfolioFx
                            ? "text-warning"
                            : unrealizedPnl >= 0
                            ? "text-success"
                            : "text-destructive",
                        )}
                      >
                        {hasMissingPortfolioFx
                          ? rateUnavailableLabel
                          : `${unrealizedPnl >= 0 ? "+" : ""}${fmt(unrealizedPnl, "IDR")}`}
                      </span>
                      <span
                        className={cn(
                          "mt-0.5 font-mono text-[10px] font-bold leading-none",
                          unrealizedPnl >= 0
                            ? "text-success"
                            : "text-destructive",
                        )}
                      >
                        {!hasMissingPortfolioFx && (() => {
                          const base = totalCostValue - cashValue;
                          const pct = base > 0 ? (unrealizedPnl / base) * 100 : 0;
                          return `${pct >= 0 ? "+" : ""}${pct.toFixed(2)}%`;
                        })()}
                      </span>
                    </>
                  )}
                </span>
              </button>

              {(latestPriceFetchedAt || (ratesAsOf && rates) || hasMissingPortfolioFx) && (
                <div className="mt-2 flex flex-col gap-1 px-1">
                  {latestPriceFetchedAt && (
                    <DataAsOfNote
                      label={t.common.marketPricesUpdated}
                      asOf={latestPriceFetchedAt}
                      className="w-full justify-between"
                    />
                  )}
                  {ratesAsOf && rates && (
                    <FxAsOfNote asOf={ratesAsOf} className="w-full justify-between" />
                  )}
                  {hasMissingPortfolioFx && (
                    <p className="text-[11px] font-semibold text-warning">{rateUnavailableLabel}</p>
                  )}
                </div>
              )}
              {hasMissingPortfolioFx && !latestPriceFetchedAt && !ratesAsOf && (
                <p className="mt-1.5 px-1 text-[10px] font-semibold text-warning">{rateUnavailableLabel}</p>
              )}

              {showCashBreakdown && (
                <>
                  {/* Backdrop */}
                  <div
                    className="fixed inset-0 z-10"
                    onClick={() => setShowCashBreakdown(false)}
                  />

                  {/* Popover */}
                  <div className="glass absolute left-0 top-full z-20 mt-2 max-h-[min(70vh,28rem)] w-80 max-w-[calc(100vw-2rem)] overflow-y-auto overscroll-contain rounded-2xl">
                    {/* Kas per akun */}
                    <div className="border-b border-border px-4 py-3 dark:border-border">
                      <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                        <Wallet className="h-3 w-3" />
                        {isEn ? "Liquid Cash" : "Kas Liquid"}
                      </div>
                      <div className="mt-2 flex flex-col gap-1.5">
                        {investmentAccounts.map((account) => (
                          <div
                            key={account.id}
                            className="flex items-center justify-between gap-3"
                          >
                            <span className="truncate text-xs text-foreground-secondary">
                              {account.name}
                            </span>
                            <MoneyWithConversion
                              amount={Number(account.current_balance)}
                              currency={account.currency}
                              displayCurrency={displayCurrency}
                              rates={rates}
                              className="shrink-0 items-end text-right"
                              amountClassName="text-xs font-bold text-foreground"
                              approxClassName="text-[10px]"
                            />
                          </div>
                        ))}
                        <div className="mt-1 flex items-center justify-between gap-3 border-t border-border pt-1.5 dark:border-border">
                          <span className="text-xs font-bold text-foreground">
                            {isEn ? "Total Cash" : "Total Kas"}
                          </span>
                          <span className="whitespace-nowrap font-mono text-xs font-black text-foreground">
                            {formatPortfolioValue(cashValue)}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Saham & Kripto */}
                    <div className="flex flex-col gap-1.5 px-4 py-3">
                      <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                        <BarChart3 className="h-3 w-3" />
                        {isEn ? "Investments" : "Investasi"}
                      </div>
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-xs text-foreground-secondary">
                          {i18n.stock}
                        </span>
                        {isRefreshingPrices ? (
                          <span className="inline-block h-3.5 w-20 animate-pulse rounded bg-secondary" />
                        ) : (
                          <span className="font-mono text-xs font-bold text-foreground">
                            {formatPortfolioValue(stockValue)}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-xs text-foreground-secondary">
                          {i18n.cryptoAsset}
                        </span>
                        {isRefreshingPrices ? (
                          <span className="inline-block h-3.5 w-20 animate-pulse rounded bg-secondary" />
                        ) : (
                          <span className="font-mono text-xs font-bold text-foreground">
                            {formatPortfolioValue(cryptoValue)}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-xs text-foreground-secondary">
                          {i18n.etf.title}
                        </span>
                        {isRefreshingPrices ? (
                          <span className="inline-block h-3.5 w-20 animate-pulse rounded bg-secondary" />
                        ) : (
                          <span className="font-mono text-xs font-bold text-foreground">
                            {formatPortfolioValue(etfValue)}
                          </span>
                        )}
                      </div>
                      {GENERALIZED_CLASS_ORDER.map((assetClass) => {
                        const classValue = generalizedAssets
                          .filter((a) => a.asset_class === assetClass)
                          .reduce((sum, asset) => {
                            const valuation = generalizedValuations.get(asset.id);
                            return sum + (valuation ? (generalizedToIdr(valuation.marketValueNative, asset.currency, rates) ?? 0) : 0);
                          }, 0);
                        if (classValue <= 0) return null;
                        return (
                          <div key={assetClass} className="flex items-center justify-between gap-3">
                            <span className="text-xs text-foreground-secondary">
                              {(i18n.generalized.classes as Record<string, string>)[assetClass]}
                            </span>
                            <span className="font-mono text-xs font-bold text-foreground">
                              {formatPortfolioValue(classValue)}
                            </span>
                          </div>
                        );
                      })}
                      {generalizedPassiveIdr > 0 && (
                        <div className="flex items-center justify-between gap-3">
                          <span className="text-xs text-foreground-secondary">
                            {i18n.generalized.passiveIncome}
                          </span>
                          <span className="font-mono text-xs font-bold text-success">
                            +{formatPortfolioValue(generalizedPassiveIdr)}
                          </span>
                        </div>
                      )}
                      <div className="mt-1 flex items-center justify-between gap-3 border-t border-border pt-1.5 dark:border-border">
                        <span className="text-xs font-bold text-foreground">
                          {i18n.totalPortfolio}
                        </span>
                        {isRefreshingPrices ? (
                          <span className="inline-block h-3.5 w-24 animate-pulse rounded bg-secondary" />
                        ) : (
                          <span className="whitespace-nowrap font-mono text-xs font-black text-foreground">
                            {formatPortfolioValue(totalPortfolioValue)}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>
        </div>
      </header>

      {attentionItems.length > 0 && (
        <div className="flex flex-col gap-2.5">
          <AttentionStrip
            items={attentionItems}
            todayDate={getTodayDateStringInTimeZone(timeZone)}
            onManage={(asset) => {
              if (asset.asset_class === "deposit") {
                setDepositAsset(asset);
              } else {
                setRevalueAsset(asset);
              }
            }}
            onUpdate={(asset) => setRevalueAsset(asset)}
          />
        </div>
      )}

      {/* Segmented Control 3-Tab Bar (shared SegmentedSwitch) */}
      <SegmentedSwitch
        ariaLabel={i18n.title}
        layout="grid"
        gridColumnsClassName="grid-cols-3"
        paddingPx={4}
        gapPx={4}
        containerClassName="glass-soft rounded-2xl w-full sm:max-w-md lg:max-w-none"
        buttonClassName="min-h-10.5 min-w-0 px-1 py-2 text-[11px] font-bold sm:min-h-11 sm:px-2 sm:text-xs"
        value={tab}
        onChange={(value) => changeTab(value as TabKey)}
        options={(
          [
            ["portfolio", isEn ? "Portfolio" : "Portofolio", Layers],
            ["activity", isEn ? "Trade Book" : "Buku Transaksi", History],
            ["reporting", isEn ? "Reports" : "Laporan", BarChart3],
          ] as const
        ).map(([value, label, Icon]) => ({
          value,
          label: (
            <>
              {/* Icon yields to the label on narrow screens so "Buku
                  Transaksi" fits instead of truncating to an ellipsis */}
              <Icon className="hidden h-3.5 w-3.5 shrink-0 min-[480px]:block" />
              <span className="min-w-0 break-words">{label}</span>
            </>
          ),
          ariaLabel: label,
          title: label,
        }))}
      />

      {/* TAB 1: PORTFOLIO HOLDINGS */}
      {tab === "portfolio" && (
        <section className="flex animate-in fade-in slide-in-from-bottom-1 duration-200 flex-col gap-3 sm:gap-4">
          <HoldingsFilterBar
            filter={holdingsFilter}
            onFilterChange={setHoldingsFilter}
            search={holdingsSearch}
            onSearchChange={setHoldingsSearch}
          />
          <div className="grid gap-3 sm:grid-cols-2">
            {filteredStocks.map((holding) => {
              const shares =
                Number((holding as { total_shares?: number }).total_shares) ||
                Number(holding.lots || 0) * 100 ||
                0;
              const quote = priceMap.get(`stock:${(holding.ticker || "").toUpperCase()}`);
              const market = marketValue(
                "stock",
                holding.ticker || "",
                shares,
                Number(holding.total_cost) || 0,
                holding.currency || holding.account?.currency || "IDR",
              );
              return (
                <StockCard
                  key={holding.id}
                  holding={holding}
                  quote={quote}
                  marketValue={market}
                  costIdr={toIdr(Number(holding.total_cost) || 0, holding.currency || holding.account?.currency || "IDR")}
                  rates={rates}
                  isRefreshing={isRefreshingPrices}
                  onBuy={() => openBuy("stock", holding)}
                  onSell={() => openSell("stock", holding)}
                  onIncome={() => setLegacyIncomeOpen({ holding: { kind: "stock", symbol: holding.ticker, currency: holding.currency || holding.account?.currency || "IDR", accountId: holding.account_id || null } })}
                />
              );
            })}
            {filteredCryptos.map((holding) => {
              const quote = priceMap.get(`crypto:${(holding.symbol || "").toUpperCase()}`);
              const market = marketValue(
                "crypto",
                holding.symbol || "",
                Number(holding.quantity) || 0,
                Number(holding.cost_basis) || 0,
                holding.price_currency || "IDR",
              );
              return (
                <CryptoCard
                  key={holding.id}
                  holding={holding}
                  quote={quote}
                  marketValue={market}
                  costIdr={toIdr(Number(holding.cost_basis) || 0, holding.price_currency || "IDR")}
                  rates={rates}
                  isRefreshing={isRefreshingPrices}
                  onBuy={() => openBuy("crypto", holding)}
                  onSell={() => openSell("crypto", holding)}
                  onIncome={() => setLegacyIncomeOpen({ holding: { kind: "crypto", symbol: holding.symbol, currency: holding.price_currency || holding.account?.currency || "IDR", accountId: holding.account_id || null } })}
                />
              );
            })}
            {filteredEtfs.map((holding) => {
              const quote = priceMap.get(`etf:${(holding.ticker || "").toUpperCase()}`);
              const market = marketValue(
                "etf",
                holding.ticker || "",
                Number(holding.quantity) || 0,
                Number(holding.total_cost) || 0,
                holding.currency || holding.account?.currency || "IDR",
              );
              return (
                <EtfCard
                  key={holding.id}
                  holding={holding}
                  quote={quote}
                  marketValue={market}
                  costIdr={toIdr(Number(holding.total_cost) || 0, holding.currency || holding.account?.currency || "IDR")}
                  rates={rates}
                  isRefreshing={isRefreshingPrices}
                  onBuy={() => openBuy("etf", holding)}
                  onSell={() => openSell("etf", holding)}
                  onIncome={() => setLegacyIncomeOpen({ holding: { kind: "etf", symbol: holding.ticker, currency: holding.currency || holding.account?.currency || "IDR", accountId: holding.account_id || null } })}
                />
              );
            })}
          <GeneralizedHoldingsSections
            assets={filteredGeneralizedAssets}
            spotGold={spotGold}
            rates={rates}
            todayDate={todayDateStr}
            totalPortfolioIdr={totalPortfolioValue}
            passiveByAsset={generalizedPassiveByAsset}
            onTopUp={(asset) =>
              setTradeSheet({ open: true, mode: "topup", initialClass: asset.asset_class, lockedAsset: asset })
            }
            onSell={(asset) =>
              setTradeSheet({ open: true, mode: "sell", initialClass: asset.asset_class, lockedAsset: asset })
            }
            onIncome={(asset) => setIncomeAsset(asset)}
            onDepositAction={(asset) => setDepositAsset(asset)}
            onRevalue={(asset) => setRevalueAsset(asset)}
          />
          </div>
          {stocks.length + cryptos.length + etfs.length + generalizedAssets.length > 0 &&
            filteredStocks.length + filteredCryptos.length + filteredEtfs.length + filteredGeneralizedAssets.length === 0 &&
            (holdingsFilter !== "all" || holdingsSearch.trim()) && (
              <div className="glass rounded-2xl p-8 text-center text-xs text-foreground-secondary">
                <p className="font-bold text-foreground">
                  {isEn ? "No holdings match this filter" : "Tidak ada holding yang cocok dengan filter ini"}
                </p>
                <p className="mt-1 text-[11px] text-foreground-secondary">
                  {isEn
                    ? "Try a different asset type or search keyword."
                    : "Coba jenis aset atau kata pencarian lain."}
                </p>
                <div className="mt-4 flex justify-center">
                  <Button
                    variant="outline"
                    onClick={() => {
                      setHoldingsFilter("all");
                      setHoldingsSearch("");
                    }}
                    className="min-h-10"
                  >
                    {t.common.resetFilter}
                  </Button>
                </div>
              </div>
            )}
          {stocks.length + cryptos.length + etfs.length + generalizedAssets.length === 0 && (
            <div className="glass rounded-2xl p-12 text-center text-xs text-foreground-secondary">
              <Mascot mood="shrug" interactive={false} showTip={false} className="w-16 h-16 mx-auto mb-2" />
              <p className="font-bold">{i18n.emptyHoldingsTitle}</p>
              <p className="mt-1 text-[11px] text-foreground-secondary">
                {i18n.emptyHoldingsDesc}
              </p>
              <div className="mt-4 flex justify-center gap-2">
                <Button
                  onClick={() =>
                    setTradeSheet({ open: true, mode: "create", initialClass: null, lockedAsset: null })
                  }
                  className="min-h-10"
                >
                  <Plus className="mr-1 h-3.5 w-3.5" />
                  {i18n.addTradeBtn}
                </Button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* TAB 2: BUKU TRANSAKSI (REDESIGNED TRADE BOOK) */}
      {tab === "activity" && (isTradesLoading ? (
        <InvestmentActivitySkeleton />
      ) : (
        <section className="flex animate-in fade-in slide-in-from-bottom-1 duration-200 flex-col gap-3">
          {/* Filter Bar */}
          <div className="glass-soft flex flex-col gap-3 rounded-2xl p-3 sm:p-4">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <Select value={activityKindFilter} onValueChange={(v) => setActivityKindFilter(v as typeof activityKindFilter)}>
                <SelectTrigger className="h-10 text-xs font-bold">
                  <SelectValue placeholder={isEn ? "All assets" : "Semua aset"} />
                </SelectTrigger>
                <SelectContent>
                  {([
                    ["all", isEn ? "All assets" : "Semua aset"],
                    ["stock", i18n.stock],
                    ["crypto", i18n.cryptoAsset],
                    ["etf", i18n.etf.title],
                    ["mutual_fund", i18n.generalized.classes.mutual_fund],
                    ["bond", i18n.generalized.classes.bond],
                    ["deposit", i18n.generalized.classes.deposit],
                    ["gold", i18n.generalized.classes.gold],
                    ["other", i18n.generalized.classes.other],
                  ] as const).map(([kind, label]) => (
                    <SelectItem key={kind} value={kind}>{label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select value={activityActionFilter} onValueChange={(v) => setActivityActionFilter(v as typeof activityActionFilter)}>
                <SelectTrigger className="h-10 text-xs font-bold">
                  <SelectValue placeholder={isEn ? "All types" : "Semua tipe"} />
                </SelectTrigger>
                <SelectContent>
                  {([
                    ["all", isEn ? "All types" : "Semua tipe"],
                    ["buy", i18n.buy],
                    ["sell", i18n.sell],
                    ["swap", isEn ? "Swap" : "Tukar"],
                    ["income", i18n.generalized.eventTypes.income],
                    ["revalue", i18n.generalized.eventTypes.revalue],
                    ["rollover", i18n.generalized.eventTypes.rollover],
                  ] as const).map(([act, label]) => (
                    <SelectItem key={act} value={act}>{label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <div className="relative w-full">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-foreground-secondary" />
                <Input
                  value={activitySearch}
                  onChange={(e) => setActivitySearch(e.target.value)}
                  placeholder={isEn ? "Search asset, account, notes..." : "Cari aset, akun, atau catatan..."}
                  className="pl-9"
                  aria-label={isEn ? "Search transactions" : "Cari transaksi"}
                />
              </div>
            </div>

            {/* Summary strip (per currency, never mixed) */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-2.5">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="inline-flex items-center rounded-full bg-surface-subtle px-2.5 py-1 text-[10px] font-bold text-foreground-secondary">
                  {filteredActivities.length} {isEn ? "entries" : "entri"}
                </span>
                {activitySummary.map(([currency, s]) => (
                  <div key={currency} className="inline-flex flex-wrap items-center gap-x-2 gap-y-1 rounded-full border border-border/70 bg-background/60 px-2.5 py-1 text-[10px]">
                    <span className="font-bold text-foreground">{currency}</span>
                    {s.buy > 0 && (
                      <span className="inline-flex items-center gap-1 text-foreground-secondary">
                        <span className="font-medium">{isEn ? "Buy" : "Beli"}</span>
                        <MoneyValue amount={s.buy} currency={currency} className="font-semibold text-foreground" />
                      </span>
                    )}
                    {s.sell > 0 && (
                      <span className="inline-flex items-center gap-1 text-foreground-secondary">
                        <span className="font-medium">{isEn ? "Sell" : "Jual"}</span>
                        <MoneyValue amount={s.sell} currency={currency} className="font-semibold text-foreground" />
                      </span>
                    )}
                    {s.income > 0 && (
                      <span className="inline-flex items-center gap-1 text-foreground-secondary">
                        <span className="font-medium">{isEn ? "Income" : "Pendapatan"}</span>
                        <MoneyValue amount={s.income} currency={currency} className="font-semibold text-success" />
                      </span>
                    )}
                  </div>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setLegacyIncomeOpen({})}
                className="glass-soft inline-flex min-h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold text-foreground transition-all hover:text-primary"
              >
                <Plus className="h-3.5 w-3.5" />
                {isEn ? "Record income" : "Catat pendapatan"}
              </button>
            </div>
          </div>

          {/* Timeline Trade Book */}
          <div className="flex flex-col gap-4">
            {groupedActivities.map((group) => (
              <div key={group.dateKey} className="flex flex-col gap-2">
                <div className="flex items-center gap-3 px-1">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="text-[11px] font-black uppercase tracking-[0.12em] text-foreground">
                      {formatDate(group.dateKey, isEn ? "EEE, MMM d yyyy" : "EEE, d MMM yyyy", language)}
                    </span>
                    <span className="text-[10px] font-medium text-foreground-secondary">
                      {group.items.length} {isEn ? "entries" : "entri"}
                    </span>
                  </div>
                  <div className="h-px flex-1 bg-border/70" />
                </div>

                <div className="glass overflow-hidden rounded-2xl divide-y divide-border/70">
                  {group.items.map((row) => {
                    if (row.source === "generalized") {
                      const event = row.event;
                      const asset = row.asset;
                      const isIncome = event.event_type === "income";
                      const isBuyLike = event.event_type === "buy" || event.event_type === "rollover";
                      const isSellLike = event.event_type === "sell";
                      const amount = (event.event_type === "revalue" || event.event_type === "rollover")
                        ? Number(event.net_amount) || 0
                        : isIncome ? Number(event.net_amount) || 0 : Number(event.gross_amount) || 0;
                      const pnl = Number(event.realized_pnl) || 0;
                      const hasPnl = event.event_type === "sell" && pnl !== 0;
                      const qty = Math.abs(Number(event.quantity_delta) || 0);
                      return (
                        <div key={`gen-${event.id}`} className="p-3 sm:p-4">
                          <div className="flex items-start gap-3">
                            {asset ? <GeneralizedAssetIcon assetClass={asset.asset_class as GeneralizedAssetClass} /> : <div className="h-8 w-8 shrink-0 rounded-full bg-secondary sm:h-9 sm:w-9" />}
                            <div className="min-w-0 flex-1">
                              <div className="flex items-start justify-between gap-3">
                                <div className="min-w-0">
                                  <p className="break-words text-[13px] font-black tracking-tight text-foreground sm:text-sm">{row.label}</p>
                                  <p className="mt-0.5 text-[11px] text-foreground-secondary">
                                    <span className={cn("font-semibold", isSellLike ? "text-destructive" : isIncome ? "text-success" : isBuyLike ? "text-foreground" : "text-info")}>
                                      {getGeneralizedEventLabel(row.kind, event.event_type, isEn)}
                                    </span>
                                    <span className="text-foreground-muted">{"  "}{(i18n.generalized.classes as Record<string, string>)[row.kind] || row.kind}</span>
                                  </p>
                                  {event.event_type !== "revalue" && (
                                    <div className="mt-1.5">
                                      <span className="inline-flex max-w-full items-center rounded-full glass-soft px-2 py-0.5 text-[10px] font-semibold text-foreground-secondary">
                                        <span className="truncate">{row.accountName || (isEn ? "No account" : "Tanpa akun")}</span>
                                      </span>
                                    </div>
                                  )}
                                  <div className="mt-2 min-w-0 space-y-0.5 text-[10px] text-foreground-secondary">
                                    {qty > 0 && !((row.kind === "deposit" || row.kind === "other") && Math.abs(qty - 1) < 0.0001) && (
                                      <div className="flex items-center gap-1.5 whitespace-nowrap">
                                        <span className="text-foreground-muted">{row.kind === "bond" ? (isEn ? "Par" : "Nominal") : row.kind === "gold" ? (isEn ? "Weight" : "Berat") : row.kind === "mutual_fund" ? "Unit" : (isEn ? "Qty" : "Qty")}</span>
                                        <span className="font-mono tabular-nums text-foreground-secondary">{row.kind === "bond" ? `${qty.toLocaleString("id-ID", { maximumFractionDigits: 0 })}` : `${qty.toLocaleString("id-ID", { maximumFractionDigits: 4 })}${row.kind === "gold" ? " g" : row.kind === "mutual_fund" ? " UP" : ""}`}</span>
                                      </div>
                                    )}
                                    {Number(event.unit_price) > 0 && row.kind !== "deposit" && row.kind !== "other" && (
                                      <div className="flex items-center gap-1.5 whitespace-nowrap">
                                        {row.kind === "bond" ? (
                                          <><span className="text-foreground-muted">{isEn ? "Price" : "Harga"}</span><span className="font-mono tabular-nums">{Number(event.unit_price).toLocaleString("id-ID", { maximumFractionDigits: 2 })}%</span></>
                                        ) : (
                                          <><span className="text-foreground-muted">{row.kind === "mutual_fund" ? "NAV" : row.kind === "gold" ? (isEn ? "Price/g" : "Harga/g") : (isEn ? "Price" : "Harga")}</span><MoneyValue amount={Number(event.unit_price)} currency={row.currency} className="font-mono text-[10px]" /></>
                                        )}
                                      </div>
                                    )}
                                    {Number(event.fee_amount) > 0 && (
                                      <div className="flex items-center gap-1.5 whitespace-nowrap">
                                        <span className="text-foreground-muted">{isEn ? "Fee" : "Biaya"}</span>
                                        <MoneyValue amount={Number(event.fee_amount)} currency={row.currency} className="font-mono text-[10px]" />
                                      </div>
                                    )}
                                    {event.skip_cash_impact && event.event_type !== "revalue" && (
                                      <span className="font-semibold text-warning">{isEn ? "No cash impact" : "Tanpa ubah saldo"}</span>
                                    )}
                                  </div>
                                </div>
                                <div className="shrink-0 text-right">
                                  {event.event_type === "revalue" ? (
                                    <p className="text-[13px] font-black tabular-nums text-foreground sm:text-sm">
                                      {row.kind === "bond"
                                        ? `${Number(event.unit_price || 0).toLocaleString("id-ID", { maximumFractionDigits: 2 })}%`
                                        : row.kind === "other"
                                          ? <MoneyValue amount={Number(event.gross_amount) || 0} currency={row.currency} className="text-[13px] font-black text-foreground sm:text-sm" />
                                          : <MoneyValue amount={Number(event.unit_price) || 0} currency={row.currency} className="text-[13px] font-black text-foreground sm:text-sm" />}
                                    </p>
                                  ) : (
                                    <MoneyValue amount={amount} currency={row.currency} className="block text-[13px] font-black text-foreground sm:text-sm" />
                                  )}
                                  {event.event_type === "revalue" && (
                                    <p className="mt-0.5 text-[10px] text-foreground-secondary">{isEn ? "Value update" : "Update nilai"}</p>
                                  )}
                                  {isIncome && Number(event.tax_amount) > 0 && (
                                    <p className="mt-0.5 text-[10px] text-foreground-secondary">{isEn ? "Net after tax" : "Bersih setelah pajak"}</p>
                                  )}
                                  {hasPnl && (
                                    <MoneyValue amount={pnl} currency={row.currency} showSign className={cn("mt-0.5 block text-[11px] font-bold", pnl >= 0 ? "text-success" : "text-destructive")} />
                                  )}
                                  <div className="mt-1.5 flex items-center justify-end gap-0.5">
                                    <button type="button" onClick={() => setEditGenEvent({ event, asset: asset ?? null })} className="flex h-8 w-8 items-center justify-center rounded-lg text-foreground-muted transition-colors hover:glass-soft hover:text-foreground" title={i18n.generalized.editEvent}>
                                      <Edit2 className="h-3.5 w-3.5" />
                                    </button>
                                    <button type="button" onClick={() => setDeleteGenEvent(event)} className="flex h-8 w-8 items-center justify-center rounded-lg text-foreground-muted transition-colors hover:bg-destructive/12 hover:text-destructive" title={i18n.generalized.deleteEvent}>
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                </div>
                              </div>
                              {event.notes && <p className="mt-1.5 text-[11px] italic text-foreground-secondary">&ldquo;{event.notes}&rdquo;</p>}
                            </div>
                          </div>
                        </div>
                      );
                    }

                    if (row.source === "cryptoSwap") {
                      const swap = row.swap;
                      return (
                        <div key={`swap-${swap.id}`} className="p-3 sm:p-4">
                          <div className="flex items-start gap-3">
                            <AssetLogo kind="crypto" symbol={swap.destination_symbol} />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-start justify-between gap-3">
                                <div className="min-w-0">
                                  <p className="break-words text-[13px] font-black tracking-tight text-foreground sm:text-sm">{row.label}</p>
                                  <p className="mt-0.5 text-[11px] text-foreground-secondary">
                                    <span className="font-semibold text-foreground">{isEn ? "Swap" : "Tukar"}</span>
                                    <span className="text-foreground-muted">{"  "}{i18n.cryptoAsset}</span>
                                  </p>
                                  <div className="mt-1.5">
                                    <span className="inline-flex max-w-full items-center rounded-full glass-soft px-2 py-0.5 text-[10px] font-semibold text-foreground-secondary">
                                      <span className="truncate">{row.accountName || (isEn ? "No account" : "Tanpa akun")}</span>
                                    </span>
                                  </div>
                                  <div className="mt-2 space-y-0.5 text-[10px] text-foreground-secondary">
                                    <div>{formatCryptoQuantity(Number(swap.source_quantity))} {swap.source_symbol} → {formatCryptoQuantity(Number(swap.destination_quantity))} {swap.destination_symbol}</div>
                                    {swap.fee_asset_kind !== "none" && (
                                      <div>{isEn ? "Fee" : "Biaya"}: {swap.fee_asset_kind === "cash" ? maskCurrency(formatCurrency(Number(swap.fee_cash_amount) || 0, row.currency), isPrivate) : `${swap.fee_quantity} ${swap.fee_asset_symbol || (swap.fee_asset_kind === "source" ? swap.source_symbol : swap.destination_symbol)}`}</div>
                                    )}
                                  </div>
                                </div>
                                <div className="shrink-0 text-right">
                                  <MoneyValue amount={Number(swap.quote_amount) || 0} currency={row.currency} className="block text-[13px] font-black text-foreground sm:text-sm" />
                                  <p className="mt-0.5 text-[10px] text-foreground-secondary">{isEn ? "Quote value" : "Nilai quote"}</p>
                                  {swap.pnl_status === "calculated" && swap.realized_pnl != null && (
                                    <MoneyValue amount={Number(swap.realized_pnl)} currency={swap.pnl_currency || row.currency} showSign className={cn("mt-0.5 block text-[11px] font-bold", Number(swap.realized_pnl) >= 0 ? "text-success" : "text-destructive")} />
                                  )}
                                  <div className="mt-1.5 flex items-center justify-end gap-0.5">
                                    <button type="button" onClick={() => { setSwapHolding(null); setEditingSwap(swap); }} className="flex h-8 w-8 items-center justify-center rounded-lg text-foreground-muted transition-colors hover:glass-soft hover:text-foreground" title={isEn ? "Edit" : "Edit"}>
                                      <Edit2 className="h-3.5 w-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        if (!window.confirm(isEn ? "Delete this crypto swap and both legs?" : "Hapus swap ini beserta kedua sisinya?")) return;
                                        const { deleteCryptoSwap } = await import("@/actions/crypto");
                                        const res = await deleteCryptoSwap(swap.id);
                                        if (res?.error) { toast.error(res.error); return; }
                                        setCryptoSwaps((prev) => prev.filter((item) => item.id !== swap.id));
                                        router.refresh();
                                        void loadTradesIfNeeded(true);
                                        toast.success(isEn ? "Swap deleted" : "Swap dihapus");
                                      }}
                                      className="flex h-8 w-8 items-center justify-center rounded-lg text-foreground-muted transition-colors hover:bg-destructive/12 hover:text-destructive"
                                      title={isEn ? "Delete" : "Hapus"}
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                </div>
                              </div>
                              {swap.notes && <p className="mt-1.5 truncate text-[11px] italic text-foreground-secondary">&ldquo;{swap.notes}&rdquo;</p>}
                            </div>
                          </div>
                        </div>
                      );
                    }

                    if (row.source === "legacyIncome") {
                      const income = row.income;
                      return (
                        <div key={`inc-${income.id}`} className="p-3 sm:p-4">
                          <div className="flex items-start gap-3">
                            <AssetLogo kind={row.kind} symbol={row.label} />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-start justify-between gap-3">
                                <div className="min-w-0">
                                  <p className="break-words text-[13px] font-black tracking-tight text-foreground sm:text-sm">{row.label}</p>
                                  <p className="mt-0.5 text-[11px] text-foreground-secondary">
                                    <span className="font-semibold text-success">{isEn ? "Income" : "Pendapatan"}</span>
                                    <span className="text-foreground-muted">{"  "}{row.kind === "stock" ? i18n.stock : row.kind === "etf" ? i18n.etf.title : i18n.cryptoAsset}</span>
                                  </p>
                                </div>
                                <div className="shrink-0 text-right">
                                  <MoneyValue amount={Number(income.amount) || 0} currency={row.currency} className="block text-[13px] font-black text-success sm:text-sm" />
                                  <p className="mt-0.5 text-[10px] text-foreground-secondary">{isEn ? "Cash in" : "Uang masuk"}</p>
                                </div>
                              </div>

                              <div className="mt-1.5 flex items-end justify-between gap-2">
                                <span className="inline-flex max-w-full min-w-0 items-center rounded-full glass-soft px-2 py-0.5 text-[10px] font-semibold text-foreground-secondary">
                                  <span className="truncate">{row.accountName || (isEn ? "No account" : "Tanpa akun")}</span>
                                </span>
                                <div className="flex shrink-0 items-center gap-0.5 -mr-1">
                                  <button
                                    type="button"
                                    onClick={() => setLegacyIncomeOpen({
                                      editingId: income.id,
                                      initial: {
                                        kind: income.asset_kind,
                                        symbol: income.symbol,
                                        amount: Number(income.amount),
                                        feeAmount: Number(income.fee_amount || 0),
                                        currency: income.currency || "IDR",
                                        accountId: income.account_id || null,
                                        hasTransaction: !!income.transaction_id,
                                        date: instantToDateStringInTimeZone(income.income_date, timeZone),
                                        notes: income.notes || "",
                                      },
                                    })}
                                    className="flex h-8 w-8 items-center justify-center rounded-lg text-foreground-muted transition-colors hover:glass-soft hover:text-foreground"
                                    title={isEn ? "Edit" : "Edit"}
                                  >
                                    <Edit2 className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      if (!window.confirm(isEn ? "Delete this income record?" : "Hapus catatan income ini?")) return;
                                      const { deleteLegacyInvestmentIncome } = await import("@/actions/investments");
                                      const res = await deleteLegacyInvestmentIncome(income.id);
                                      if (res?.error) { toast.error(res.error); return; }
                                      setLegacyIncomes((prev) => prev.filter((x) => x.id !== income.id));
                                      router.refresh();
                                      void loadTradesIfNeeded(true);
                                      toast.success(isEn ? "Income deleted" : "Income dihapus");
                                    }}
                                    className="flex h-8 w-8 items-center justify-center rounded-lg text-foreground-muted transition-colors hover:bg-destructive/12 hover:text-destructive"
                                    title={isEn ? "Delete" : "Hapus"}
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </div>
                              {income.notes && <p className="mt-1.5 truncate text-[11px] italic text-foreground-secondary">&ldquo;{income.notes}&rdquo;</p>}
                            </div>
                          </div>
                        </div>
                      );
                    }

                    const activity = row.activity;
                    const kind = row.kind as "stock" | "crypto" | "etf";
                    const isStock = kind === "stock";
                    const isEtf = kind === "etf";
                    const isBuy = activity.type === "buy";
                    const symbolText = row.label;
                    const totalAmount = getActivityGross(activity, kind);
                    const pnl = Number(activity.realized_pnl) || 0;
                    const hasPnl = !isBuy;
                    const settlementCurrency = row.currency;
                    const qtyText = isStock
                      ? `${(activity as EnrichedStockTrade).lots || 0} lot (${Number((activity as EnrichedStockTrade).shares || ((Number((activity as EnrichedStockTrade).lots) || 0) * 100)).toLocaleString(isEn ? "en-US" : "id-ID")} ${isEn ? "shares" : "lbr"})`
                      : isEtf
                        ? `${formatCryptoQuantity((activity as EnrichedEtfTrade).quantity)} unit`
                        : `${formatCryptoQuantity((activity as EnrichedCryptoTrade).quantity)} ${symbolText}`;
                    const priceValue = isStock
                      ? Number((activity as EnrichedStockTrade).price_per_share || 0)
                      : isEtf
                        ? Number((activity as EnrichedEtfTrade).price_per_unit || 0)
                        : Number((activity as EnrichedCryptoTrade).price_per_unit || 0);
                    const feeValue = !isStock ? Number((activity as EnrichedEtfTrade | EnrichedCryptoTrade).fee_amount || 0) : 0;

                    return (
                      <div key={activity.id} className="p-3 sm:p-4">
                        <div className="flex items-start gap-3">
                          <AssetLogo kind={kind} symbol={symbolText} />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0">
                                <p className="break-words text-[13px] font-black tracking-tight text-foreground sm:text-sm">{symbolText}</p>
                                <p className="mt-0.5 text-[11px] text-foreground-secondary">
                                  <span className={cn("font-semibold", isBuy ? "text-success" : "text-destructive")}>
                                    {isBuy ? (isEn ? "Buy" : "Beli") : (isEn ? "Sell" : "Jual")}
                                  </span>
                                  <span className="text-foreground-muted">{"  "}{isEtf ? i18n.etf.title : isStock ? i18n.stock : i18n.cryptoAsset}</span>
                                </p>
                                <div className="mt-1.5">
                                  <span className="inline-flex max-w-full items-center rounded-full glass-soft px-2 py-0.5 text-[10px] font-semibold text-foreground-secondary">
                                    <span className="truncate">{activity.account?.name || (isEn ? "No account" : "Tanpa akun")}</span>
                                  </span>
                                </div>
                                <div className="mt-2 min-w-0 space-y-0.5 text-[10px] text-foreground-secondary">
                                  <div className="flex items-center gap-1.5 whitespace-nowrap">
                                    <span className="text-foreground-muted">{isStock ? (isEn ? "Qty" : "Jumlah") : (isEn ? "Qty" : "Qty")}</span>
                                    <span className="font-mono tabular-nums text-foreground-secondary">{qtyText}</span>
                                  </div>
                                  {priceValue > 0 && (
                                    <div className="flex items-center gap-1.5 whitespace-nowrap">
                                      <span className="text-foreground-muted">{isEn ? "Price" : "Harga"}{isStock ? "/lbr" : ""}</span>
                                      <MoneyValue amount={priceValue} currency={settlementCurrency} className="font-mono text-[10px]" />
                                    </div>
                                  )}
                                  {feeValue > 0 && (
                                    <div className="flex items-center gap-1.5 whitespace-nowrap">
                                      <span className="text-foreground-muted">{isEn ? "Fee" : "Biaya"}</span>
                                      <MoneyValue amount={feeValue} currency={settlementCurrency} className="font-mono text-[10px]" />
                                    </div>
                                  )}
                                </div>
                              </div>
                              <div className="shrink-0 text-right">
                                <MoneyValue amount={totalAmount} currency={settlementCurrency} className="block text-[13px] font-black text-foreground sm:text-sm" />
                                <p className="mt-0.5 text-[10px] text-foreground-secondary">{isEn ? "Total" : "Total"}</p>
                                {hasPnl && (
                                  <MoneyValue amount={pnl} currency={settlementCurrency} showSign className={cn("mt-0.5 block text-[11px] font-bold", pnl >= 0 ? "text-success" : "text-destructive")} />
                                )}
                                <div className="mt-1.5 flex items-center justify-end gap-0.5">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (isEtf) {
                                        const trade = activity as EnrichedEtfTrade;
                                        setTradeSheet({ open: true, mode: "legacy-edit", initialClass: "etf", lockedAsset: null, legacyEdit: { id: trade.id, type: trade.type, accountId: trade.account_id ?? undefined, symbolOrTicker: trade.ticker, quantity: Number(trade.quantity), amount: Number(trade.gross_amount), price: Number(trade.price_per_unit), fee: Number(trade.fee_amount || 0), date: instantToDateStringInTimeZone(trade.trade_date, timeZone), notes: trade.notes || "", skipCashImpact: !!trade.skip_cash_impact } });
                                      } else if (isStock) {
                                        const trade = activity as EnrichedStockTrade;
                                        setTradeSheet({ open: true, mode: "legacy-edit", initialClass: "stock", lockedAsset: null, legacyEdit: { id: trade.id, type: trade.type, accountId: trade.account_id ?? undefined, symbolOrTicker: trade.ticker, lots: Number(trade.lots || 1), amount: Number(trade.net_amount), price: trade.price_per_share ? Number(trade.price_per_share) : undefined, date: instantToDateStringInTimeZone(trade.trade_date, timeZone), notes: trade.notes || "", skipCashImpact: !!trade.skip_cash_impact } });
                                      } else {
                                        const trade = activity as EnrichedCryptoTrade;
                                        setTradeSheet({ open: true, mode: "legacy-edit", initialClass: "crypto", lockedAsset: null, legacyEdit: { id: trade.id, type: trade.type, accountId: trade.account_id ?? undefined, symbolOrTicker: trade.symbol, quantity: Number(trade.quantity), amount: Number(trade.gross_amount), requestedAmount: Number(trade.requested_amount ?? trade.gross_amount), price: Number(trade.price_per_unit), fee: Number(trade.fee_amount || 0), date: instantToDateStringInTimeZone(trade.trade_date, timeZone), notes: trade.notes || "", skipCashImpact: !!trade.skip_cash_impact } });
                                      }
                                    }}
                                    className="flex h-8 w-8 items-center justify-center rounded-lg text-foreground-muted transition-colors hover:glass-soft hover:text-foreground"
                                    title={isEn ? "Edit" : "Edit"}
                                  >
                                    <Edit2 className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      isEtf
                                        ? handleDelete(activity as EnrichedEtfTrade)
                                        : isStock
                                          ? handleDelete(activity as EnrichedStockTrade)
                                          : handleDelete(activity as EnrichedCryptoTrade)
                                    }
                                    className="flex h-8 w-8 items-center justify-center rounded-lg text-foreground-muted transition-colors hover:bg-destructive/12 hover:text-destructive"
                                    title={isEn ? "Delete" : "Hapus"}
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </div>
                            </div>
                            {activity.notes && <p className="mt-1.5 truncate text-[11px] italic text-foreground-secondary">&ldquo;{activity.notes}&rdquo;</p>}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}

            {filteredActivities.length > visibleActivityCount && (
              <LoadMore
                shown={visibleActivities.length}
                total={filteredActivities.length}
                onLoadMore={() => setVisibleActivityCount((c) => c + ACTIVITY_PAGE_SIZE)}
                onLoadAll={() => setVisibleActivityCount(filteredActivities.length)}
                nextCount={Math.min(ACTIVITY_PAGE_SIZE, filteredActivities.length - visibleActivities.length)}
                className="pt-1"
              />
            )}

            {filteredActivities.length === 0 && (
              <div className="glass rounded-2xl p-12 text-center text-xs text-foreground-secondary">
                <History className="mx-auto mb-2 h-8 w-8 text-foreground-secondary" />
                <p className="font-bold">
                  {isEn ? "No transactions found" : "Tidak ada transaksi yang cocok"}
                </p>
                <p className="mt-1 text-[11px] text-foreground-secondary">
                  {isEn
                    ? "Try adjusting your filter or search query."
                    : "Ubah filter atau kata kunci pencarian."}
                </p>
              </div>
            )}
          </div>
        </section>
      ))}

      {/* TAB 3: REPORTING & ANALYTICS WITH CUSTOM DATE RANGE */}
      {tab === "reporting" && (isTradesLoading ? (
        <InvestmentReportingSkeleton />
      ) : (
        <section className="flex animate-in fade-in slide-in-from-bottom-1 duration-200 flex-col gap-3.5 sm:gap-4">
          {/* Period Filter Card (Without "last_month", perfectly balanced 4-columns) */}
          <div className="glass-soft flex flex-col gap-2.5 rounded-2xl p-3 sm:p-4">
            <div className="flex items-center gap-2">
              <Calendar className="h-4 w-4 text-foreground-secondary" />
              <span className="text-xs font-bold text-foreground">
                {isEn ? "Analysis Period" : "Periode Analisis"}
              </span>
            </div>

            {/* Segmented Controls (4 Equal Columns) */}
            <div className="glass-soft grid grid-cols-2 gap-1 rounded-xl p-1 sm:grid-cols-4">
              {(
                [
                  ["all", isEn ? "All Time" : "Semua Waktu"],
                  ["this_month", isEn ? "This Month" : "Bulan Ini"],
                  ["this_year", isEn ? "This Year" : "Tahun Ini"],
                  ["custom", isEn ? "Custom" : "Kustom"],
                ] as const
              ).map(([periodKey, label]) => (
                <button
                  key={periodKey}
                  type="button"
                  onClick={() => setReportPeriod(periodKey)}
                  className={cn(
                    "cursor-pointer rounded-lg px-2.5 py-2 text-center text-xs font-bold transition-all",
                    reportPeriod === periodKey
                      ? "glass text-foreground"
                      : "text-foreground-secondary hover:text-foreground",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* Custom Date Range Picker Input */}
            {reportPeriod === "custom" && (
              <div className="glass-soft flex flex-col gap-2 rounded-xl p-3 sm:flex-row sm:items-center sm:justify-between">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground-secondary">
                  <Calendar className="h-3.5 w-3.5" />
                  <span>
                    {isEn ? "Custom Date Interval:" : "Rentang Tanggal:"}
                  </span>
                </span>
                <DateRangePicker
                  startDate={customRange.start}
                  endDate={customRange.end}
                  onChange={(s, e) => setCustomRange({ start: s, end: e })}
                  placeholder={
                    isEn ? "Select date range" : "Pilih rentang tanggal"
                  }
                />
              </div>
            )}
          </div>

          {/* Key Analytics Cards: True Net PnL (Already Net of Costs) */}
          <div className="glass min-w-0 rounded-2xl p-4 sm:p-5">
            <p className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
              {isEn ? "Performance Summary" : "Ringkasan Hasil"}
            </p>
            <div className="mt-2 min-w-0">
              <p className="text-[11px] font-semibold text-foreground-secondary">{isEn ? "Net P&L" : "P&L Bersih"}</p>
              <div className="mt-1 min-w-0 break-words font-mono text-lg font-black leading-tight tabular-nums text-foreground sm:text-2xl">
                <MultiCurrencyKpi
                  byCurrency={reportingStats.netPnlByCurrency}
                  isPrivate={isPrivate}
                  showSign
                  valueClassName="text-lg sm:text-2xl font-black font-mono break-words"
                />
              </div>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-3 border-t border-border pt-4 dark:border-border sm:grid-cols-2 lg:grid-cols-4">
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">{isEn ? "Total Realized Profit" : "Total Cuan Bersih"}</p>
                <div className="mt-1 min-w-0 break-words font-mono text-sm font-bold tabular-nums text-success sm:text-base">
                  <MultiCurrencyKpi byCurrency={reportingStats.gainByCurrency} isPrivate={isPrivate} prefix="+" valueClassName="text-sm sm:text-base font-bold font-mono text-success break-words" />
                </div>
              </div>
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">{isEn ? "Total Cut Loss" : "Total Rugi Bersih"}</p>
                <div className="mt-1 min-w-0 break-words font-mono text-sm font-bold tabular-nums text-destructive sm:text-base">
                  <MultiCurrencyKpi byCurrency={reportingStats.lossByCurrency} isPrivate={isPrivate} prefix="-" valueClassName="text-sm sm:text-base font-bold font-mono text-destructive break-words" />
                </div>
              </div>
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">{isEn ? "Total Paid Fees" : "Total Biaya Terbayar"}</p>
                <div className="mt-1 min-w-0 break-words font-mono text-sm font-bold tabular-nums text-foreground sm:text-base">
                  <MultiCurrencyKpi byCurrency={reportingStats.feesByCurrency} isPrivate={isPrivate} valueClassName="text-sm sm:text-base font-bold font-mono break-words" />
                </div>
              </div>
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">{isEn ? "Passive Income (Dividends/Income)" : "Passive Income (Dividen/Income)"}</p>
                <div className="mt-1 min-w-0 break-words font-mono text-sm font-bold tabular-nums text-success sm:text-base">
                  <MultiCurrencyKpi byCurrency={reportingStats.passiveIncomeByCurrency} isPrivate={isPrivate} prefix="+" valueClassName="text-sm sm:text-base font-bold font-mono text-success break-words" />
                </div>
              </div>
            </div>
          </div>

          {/* Win Rate & Trading Efficiency Card */}
          <div className="glass flex flex-col gap-4 rounded-2xl p-3.5 sm:p-5">
            <div className="flex items-center gap-2">
              <Percent className="h-4 w-4 text-success" />
              <h3 className="text-xs font-black uppercase tracking-wider text-foreground">
                {isEn
                  ? "Trading Win Rate & Discipline"
                  : "Win Rate & Hasil Penjualan"}
              </h3>
            </div>

            <div className="flex items-center gap-4 sm:gap-5">
              {(() => {
                const size = 120;
                const stroke = 10;
                const r = (size - stroke) / 2;
                const c = 2 * Math.PI * r;
                const win = Math.min(100, Math.max(0, reportingStats.winRate));
                const offset = c * (1 - win / 100);
                return (
                  <div className="relative shrink-0" style={{ width: size, height: size }}>
                    <svg width={size} height={size} className="-rotate-90">
                      <circle
                        cx={size / 2}
                        cy={size / 2}
                        r={r}
                        fill="none"
                        strokeWidth={stroke}
                        className="stroke-border"
                      />
                      <circle
                        cx={size / 2}
                        cy={size / 2}
                        r={r}
                        fill="none"
                        strokeWidth={stroke}
                        strokeLinecap="round"
                        className="chart-ring-enter stroke-[var(--token-chart-1)] transition-[stroke-dashoffset] duration-500 ease-out"
                        strokeDasharray={c}
                        strokeDashoffset={offset}
                        style={{
                          "--chart-ring-circumference": c,
                          "--chart-ring-offset": offset,
                        } as CSSProperties & {
                          "--chart-ring-circumference": number;
                          "--chart-ring-offset": number;
                        }}
                      />
                    </svg>
                    <div className="absolute inset-0 flex flex-col items-center justify-center">
                      <span className="font-mono text-2xl font-black leading-none text-foreground">
                        {win}%
                      </span>
                      <span className="mt-1 text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                        Win Rate
                      </span>
                    </div>
                  </div>
                );
              })()}

              <div className="flex flex-1 flex-col divide-y divide-border text-xs">
                <div className="flex items-center justify-between gap-3 py-2.5">
                  <span className="text-[11px] font-semibold text-foreground-secondary">
                    {isEn ? "Total Closed" : "Total Penjualan"}
                  </span>
                  <span className="font-mono text-sm font-black text-foreground">
                    {reportingStats.totalClosedCount}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3 py-2.5">
                  <span className="text-[11px] font-semibold text-foreground-secondary">
                    {isEn ? "Profitable" : "Untung"}
                  </span>
                  <span className="font-mono text-sm font-black text-success">
                    {reportingStats.winningTradesCount}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3 py-2.5">
                  <span className="text-[11px] font-semibold text-foreground-secondary">
                    {isEn ? "Losses" : "Rugi"}
                  </span>
                  <span className="font-mono text-sm font-black text-destructive">
                    {reportingStats.losingTradesCount}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Charts Row Ã¢-- stretch aja biar tinggi sama,
              whitespace di P&L dipindah ke atas, chart nempel bawah */}
          <div className="flex flex-col gap-3">
            {/* Donut Ã¢-- Alokasi Portofolio */}
            <div className="glass flex flex-col gap-3 rounded-2xl p-4">
              <h3 className="text-xs font-black uppercase tracking-wider text-foreground">
                {isEn ? "Portfolio Allocation" : "Alokasi Portofolio"}
                <span className="ml-1 font-semibold text-foreground-secondary">({effectiveDisplayCurrency})</span>
              </h3>
              {allocationData.length > 0 ? (
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
                  <ViewportAnimation
                    className="w-full sm:w-[220px] sm:shrink-0"
                    resetKey={`${effectiveDisplayCurrency}:${JSON.stringify(allocationData.map(({ key, value }) => [key, value]))}`}
                  >
                    {(isInViewport) => (
                  <ResponsiveContainer width="100%" height={180}>
                    <PieChart>
                      <defs>
                        {allocationData.map((d) => (
                          <linearGradient
                            key={d.key}
                            id={`${chartUid}-alloc-${d.key}`}
                            x1="0" y1="0" x2="1" y2="1"
                          >
                            <stop offset="0%" stopColor={d.color} />
                            <stop
                              offset="100%"
                              stopColor={CELESTIAL_NEXT_HUE[d.color] ?? d.color}
                            />
                          </linearGradient>
                        ))}
                      </defs>
                      <Pie
                        key={isInViewport ? "visible" : "waiting"}
                        data={allocationData}
                        cx="50%"
                        cy="50%"
                        innerRadius={50}
                        outerRadius={75}
                        paddingAngle={3}
                        dataKey="value"
                        isAnimationActive={!prefersReducedMotion && isInViewport}
                        animationDuration={1000}
                        animationEasing="ease-in-out"
                      >
                        {allocationData.map((d) => (
                          <Cell key={d.key} fill={`url(#${chartUid}-alloc-${d.key})`} />
                        ))}
                      </Pie>
                      <Tooltip
                        content={({ active, payload }) => {
                          if (!active || !payload?.length) return null;
                          const entry = payload[0];
                          const name = String(entry.name ?? "");
                          const val = Number(entry.value ?? 0);
                          return (
                            <div style={{ fontSize: 11, borderRadius: 12, border: "1px solid var(--token-border)", backgroundColor: "var(--token-surface)", color: "var(--token-foreground)" }} className="px-2.5 py-1.5 shadow-lg">
                              <span className="font-bold text-foreground">{name}</span>
                              <span className="ml-2 font-mono font-bold text-foreground">{fmt(val, "IDR")}</span>
                            </div>
                          );
                        }}
                        contentStyle={{
                          fontSize: 11,
                          borderRadius: 12,
                          border: "1px solid var(--token-border)",
                          backgroundColor: "var(--token-surface)",
                          color: "var(--token-foreground)",
                        }}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                    )}
                  </ViewportAnimation>
                  <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                    {allocationData.map((d) => (
                      <div
                        key={d.key}
                        className="flex items-center justify-between gap-2"
                      >
                        <div className="flex items-center gap-1.5">
                          <div
                            className="h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: d.color }}
                          />
                          <span className="text-xs text-foreground-secondary">
                            {d.name}
                          </span>
                        </div>
                        <span className="font-mono text-xs font-bold text-foreground">
                          {totalPortfolioValue > 0
                            ? `${Math.round((d.value / totalPortfolioValue) * 100)}%`
                            : "-"}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <p className="text-center text-xs text-foreground-secondary py-8">-</p>
              )}
            </div>

            {/* Bar Chart - P&L per Aset */}
            <div className="glass flex flex-col gap-3 rounded-2xl p-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-black uppercase tracking-wider text-foreground">
                  {isEn ? "P&L by Asset" : "P&L per Aset"}
                </h3>
                <Select value={reportCurrency} onValueChange={setSelectedReportCurrency}>
                  <SelectTrigger className="h-7 w-[88px] px-2 text-[10px] font-bold">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(reportCurrencies.length > 0 ? reportCurrencies : [reportCurrency]).map((currency) => (
                      <SelectItem key={currency} value={currency}>{currency}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="mt-auto mb-2 w-full">
              {pnlBarData.length > 0 ? (
                <ViewportAnimation
                  className="w-full"
                  resetKey={`${reportPeriod}:${customRange.start}:${customRange.end}:${reportCurrency}:${showAllPnl}:${JSON.stringify(pnlBarData)}`}
                >
                  {(isInViewport) => (
                <ResponsiveContainer
                  width="100%"
                  height={Math.max(180, pnlBarData.length * 56 + 24)}
                >
                  <BarChart
                    data={pnlBarData}
                    layout="vertical"
                    margin={{ top: 8, right: 12, left: 0, bottom: 8 }}
                    barCategoryGap="18%"
                  >
                    <defs>
                      <linearGradient id={`${chartUid}-pnl-gain`} x1="0" y1="0" x2="1" y2="0">
                        <stop offset="0%" stopColor="var(--token-chart-5)" />
                        <stop offset="100%" stopColor="var(--token-chart-3)" />
                      </linearGradient>
                      <linearGradient id={`${chartUid}-pnl-loss`} x1="0" y1="0" x2="1" y2="0">
                        <stop offset="0%" stopColor="var(--token-chart-2)" />
                        <stop offset="100%" stopColor="var(--token-chart-4)" />
                      </linearGradient>
                    </defs>
                    <XAxis
                      type="number"
                      domain={[
                        (dataMin: number) => Math.min(0, dataMin),
                        (dataMax: number) =>
                          dataMax > 0 ? dataMax * 1.05 : dataMax,
                      ]}
                      allowDataOverflow={false}
                      tickFormatter={(v) => {
                        if (isPrivate) return "\u2022\u2022\u2022";
                        return formatCurrencyCompactAxis(v, reportCurrency);
                      }}
                      tick={{ fontSize: 10, fill: "var(--token-foreground-muted)" }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      type="category"
                      dataKey="symbol"
                      tick={{ fontSize: 10, fill: "var(--token-foreground-muted)" }}
                      axisLine={false}
                      tickLine={false}
                      width={72}
                    />
                    <Tooltip
                      content={({ active, payload }) => {
                        if (!active || !payload?.length) return null;
                        const entry = payload[0];
                        const name = String(entry?.payload?.symbol ?? entry?.name ?? "");
                        const val = Number(entry?.value ?? 0);
                        return (
                          <div style={{ fontSize: 11, borderRadius: 12, border: "1px solid var(--token-border)", backgroundColor: "var(--token-surface)", color: "var(--token-foreground)" }} className="px-2.5 py-1.5 shadow-lg">
                            <span className="font-bold text-foreground">{name}</span>
                            <span className="ml-2 font-mono font-bold text-foreground">{val >= 0 ? "+" : ""}{maskCurrency(formatCurrency(val, reportCurrency), isPrivate)}</span>
                          </div>
                        );
                      }}
                      contentStyle={{
                        fontSize: 11,
                        borderRadius: 12,
                        border: "1px solid var(--token-border)",
                        backgroundColor: "var(--token-surface)",
                        color: "var(--token-foreground)",
                      }}
                    />
                    <Bar
                      key={isInViewport ? "visible" : "waiting"}
                      dataKey="pnl"
                      radius={[0, 6, 6, 0]}
                      maxBarSize={22}
                      isAnimationActive={!prefersReducedMotion && isInViewport}
                      animationDuration={1000}
                      animationEasing="ease-in-out"
                    >
                      {pnlBarData.map((d, i) => (
                        <Cell
                          key={i}
                          fill={`url(#${chartUid}-pnl-${d.pnl >= 0 ? "gain" : "loss"})`}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
                  )}
                </ViewportAnimation>
              ) : (
                <p className="text-center text-xs text-foreground-secondary py-8">
                  {isEn ? "No closed positions yet" : "Belum ada posisi yang ditutup"}
                </p>
              )}
              {pnlBarDataFull.length > 5 && (
                <button
                  type="button"
                  onClick={() => setShowAllPnl(!showAllPnl)}
                  className="glass-soft mt-2 w-full rounded-lg py-2 text-[11px] font-bold text-foreground-secondary hover:text-foreground"
                >
                  {showAllPnl
                    ? (isEn ? "Show top 5" : "Tampilkan top 5")
                    : (isEn ? `Show all (${pnlBarDataFull.length})` : `Lihat semua (${pnlBarDataFull.length})`)}
                </button>
              )}
              </div>
            </div>
          </div>

          {/* Line Chart Ã¢-- Kumulatif P&L */}
          {cumulativePnlData.length > 0 && (
            <div className="glass flex flex-col gap-3 rounded-2xl p-4">
              <h3 className="text-xs font-black uppercase tracking-wider text-foreground">
                {isEn ? "Cumulative P&L Over Time" : "Tren P&L Kumulatif"}
                <span className="ml-1 font-semibold text-foreground-secondary">({reportCurrency})</span>
              </h3>
              <ViewportAnimation
                className="w-full"
                resetKey={`${reportPeriod}:${customRange.start}:${customRange.end}:${reportCurrency}:${JSON.stringify(cumulativePnlData)}`}
              >
                {(isInViewport) => (
              <ResponsiveContainer width="100%" height={240}>
                <LineChart
                  data={cumulativePnlData}
                  margin={{ top: 10, right: 12, left: 0, bottom: 0 }}
                >
                  <defs>
                    <linearGradient id={`${chartUid}-pnl-line`} x1="0" y1="0" x2="1" y2="0">
                      <stop offset="0%" stopColor="var(--token-chart-1)" />
                      <stop offset="100%" stopColor="var(--token-chart-3)" />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--token-border)" />
                  <XAxis
                    dataKey="date"
                    tick={{ fontSize: 10, fill: "var(--token-foreground-muted)" }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(d) =>
                      formatDate(String(d), isEn ? "MMM d" : "d MMM", language)
                    }
                  />
                  <YAxis
                    width={72}
                    tickMargin={4}
                    tick={{ fontSize: 10, fill: "var(--token-foreground-muted)" }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(v) => isPrivate ? "\u2022\u2022\u2022" : formatCurrencyCompactAxis(v, reportCurrency)}
                  />
                  <Tooltip
                    content={({ active, payload, label }) => {
                      if (!active || !payload?.length) return null;
                      const val = Number(payload[0].value ?? 0);
                      const isProfit = val >= 0;
                      return (
                        <div style={{ fontSize: 11, borderRadius: 12, border: "1px solid var(--token-border)", backgroundColor: "var(--token-surface)", color: "var(--token-foreground)" }} className="px-2.5 py-1.5 shadow-lg">
                          <div className="font-bold text-foreground">
                            {formatDate(
                              String(label ?? ""),
                              isEn ? "MMMM d, yyyy" : "d MMMM yyyy",
                              language,
                            )}
                          </div>
                          <div className={cn("font-mono font-bold", isProfit ? "text-success" : "text-destructive")}>
                            {isProfit ? "+" : ""}{maskCurrency(formatCurrency(val, reportCurrency), isPrivate)}
                          </div>
                        </div>
                      );
                    }}
                    contentStyle={{
                      fontSize: 11,
                      borderRadius: 12,
                      border: "1px solid var(--token-border)",
                      backgroundColor: "var(--token-surface)",
                      color: "var(--token-foreground)",
                    }}
                  />
                  <Line
                    key={isInViewport ? "visible" : "waiting"}
                    type="monotone"
                    dataKey="cumulative"
                    stroke={`url(#${chartUid}-pnl-line)`}
                    strokeWidth={2}
                    dot={cumulativePnlData.length <= 10}
                    activeDot={{ r: 4 }}
                    isAnimationActive={!prefersReducedMotion && isInViewport}
                    animationDuration={1000}
                    animationEasing="ease-in-out"
                  />
                </LineChart>
              </ResponsiveContainer>
                )}
              </ViewportAnimation>
            </div>
          )}

          {/* Breakdown Per Aset: "Tau Untung Disini, Rugi Disini" */}
          <div className="overflow-hidden glass rounded-2xl">
            <div className="border-b border-border px-4 py-3 dark:border-border">
              <h2 className="text-sm font-black text-foreground">
                {isEn
                  ? "Trade Activity by Asset (Realized P&L)"
                  : "Aktivitas Trading per Aset (P&L Realisasi)"}
              </h2>
              <p className="text-[11px] text-foreground-secondary">
                {isEn
                  ? `Ranked by net result in ${reportCurrency}; currencies are not combined.`
                  : `Diurutkan berdasarkan hasil bersih ${reportCurrency}; mata uang tidak digabung.`}
              </p>
            </div>

            {reportingStats.assetPerformance.some((asset) => asset.currency === reportCurrency) ? (
              <div className="divide-y divide-border">
                {reportingStats.assetPerformance.filter((asset) => asset.currency === reportCurrency).map((asset) => {
                  const isProfit = asset.netPnl > 0;
                  return (
                    <div
                      key={`${asset.kind}:${asset.symbol}:${asset.currency}`}
                      className="flex items-center justify-between gap-3 px-3.5 py-3 sm:px-5 sm:py-3.5"
                    >
                      <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
                        <AssetLogo kind={asset.kind} symbol={asset.symbol} />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-black text-xs text-foreground">
                              {asset.symbol}
                            </span>
                            <span
                              className={cn(
                                "rounded-md px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider",
                                asset.netPnl > 0
                                  ? "celestial-success-chip border"
                                  : asset.netPnl < 0
                                    ? "celestial-destructive-chip border"
                                    : "bg-secondary text-foreground-secondary",
                              )}
                            >
                              {asset.netPnl > 0
                                ? isEn
                                  ? "PROFIT"
                                  : "UNTUNG"
                                : asset.netPnl < 0
                                  ? isEn
                                    ? "LOSS"
                                    : "RUGI"
                                  : asset.tradeLike
                                    ? (isEn ? "BREAK EVEN" : "IMPAS")
                                    : (isEn ? "SETTLED" : "SELESAI")}
                            </span>
                          </div>
                          <p className="truncate text-[10px] text-foreground-secondary">
                            <span>
                              {asset.tradesCount}{" "}
                              {asset.tradeLike
                                ? (isEn ? "sales" : "penjualan")
                                : (isEn ? "settlements" : "pencairan")}
                            </span>
                            {asset.tradeLike && (
                              <span className="ml-2">{asset.winCount} {isEn ? "wins" : "cuan"}</span>
                            )}
                          </p>
                        </div>
                      </div>

                      <div className="shrink-0 text-right">
                        <p
                          className={cn(
                            "font-mono text-xs font-black whitespace-nowrap sm:text-sm",
                            isProfit
                              ? "text-success"
                              : "text-destructive",
                          )}
                        >
                          {isProfit ? "+" : ""}
                          {maskCurrency(formatCurrency(asset.netPnl, asset.currency), isPrivate)}
                        </p>
                        <p className="font-mono text-[9px] text-foreground-secondary sm:text-[10px] flex flex-col items-end sm:block">
                          <span className="whitespace-nowrap">+{maskCurrency(formatCurrency(asset.gain, asset.currency), isPrivate)}</span>
                          <span className="hidden sm:inline"> | </span>
                          <span className="whitespace-nowrap">-{maskCurrency(formatCurrency(asset.loss, asset.currency), isPrivate)}</span>
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="p-8 text-center text-xs text-foreground-secondary">
                {isEn
                  ? "No closed sales recorded in this period yet."
                  : "Belum ada transaksi penjualan di periode ini."}
              </div>
            )}
          </div>

          <GeneralizedReportingSection
            assets={generalizedAssets}
            events={generalizedEvents}
            spotGold={spotGold}
            rates={rates}
            startDate={intervalStart}
            endDate={intervalEnd}
            reportCurrency={reportCurrency}
          />
          {/* Fee & Cost Transparency Breakdown (No squeezed numbers) */}
          <div className="overflow-hidden glass rounded-2xl">
            <div className="border-b border-border p-3.5 dark:border-border sm:p-4">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-sm font-black text-foreground">
                  {isEn
                    ? "Fee & Cost Transparency"
                    : "Transparansi Biaya Terbayar"}
                </h2>
                <MultiCurrencyKpi
                  byCurrency={reportingStats.feesByCurrency}
                  isPrivate={isPrivate}
                  align="end"
                  valueClassName="text-xs font-black text-destructive"
                />
              </div>
              <p className="mt-1 text-[11px] text-foreground-secondary">
                {isEn
                  ? "Indonesian stocks only: Indonesian stamp duty (bea materai), exchange fees, and platform funding costs (already reflected in net P&L). US ETFs/foreign assets have separate US fees and no Indonesian stamp duty."
                  : "Khusus saham Indonesia: bea materai saham, biaya transaksi bursa kripto, dan transfer platform (sudah otomatis terhitung di laba/rugi bersih). ETF AS/asset luar negeri fee-nya terpisah fee AS dan tanpa bea materai Indonesia."}
              </p>
            </div>

            {reportingStats.feeRecords.length > 0 ? (
              <div className="divide-y divide-border">
                {reportingStats.feeRecords.map((detail) => (
                  <div
                    key={detail.id}
                    className="grid gap-1.5 px-3.5 py-3 sm:grid-cols-[120px_1fr_auto] sm:items-center sm:px-4"
                  >
                    <span className="text-[11px] text-foreground-secondary">
                      {formatDate(
                        instantToDateStringInTimeZone(detail.date, timeZone),
                        isEn ? "MMM d, yyyy" : "d MMM yyyy",
                        language,
                      )}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-xs font-bold text-foreground">
                        {detail.type}
                      </p>
                      {detail.reference ? (
                        <p className="truncate text-[10px] text-foreground-secondary">
                          {detail.reference}
                        </p>
                      ) : null}
                    </div>
                    <span className="font-mono text-xs font-bold text-destructive whitespace-nowrap">
                      -{maskCurrency(formatCurrency(detail.amount, detail.currency), isPrivate)}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="p-6 text-center text-xs text-foreground-secondary">
                {i18n.feesEmpty}
              </p>
            )}
          </div>
        </section>
      ))}

      {/* SHEET BUY / SELL / EDIT */}

      {/* Generalized asset sheets (reksadana, SBN, deposito, emas, lainnya) */}
      <AssetTradeSheet
        open={tradeSheet.open}
        onClose={() =>
          setTradeSheet({ open: false, mode: "create", initialClass: null, lockedAsset: null, legacyHoldingId: undefined, legacyEdit: null })
        }
        mode={tradeSheet.mode}
        initialClass={tradeSheet.initialClass}
        lockedAsset={tradeSheet.lockedAsset}
        assets={generalizedAssets}
        accounts={accounts}
        stocks={stocks}
        cryptos={cryptos}
        etfs={etfs}
        legacyHoldingId={tradeSheet.legacyHoldingId}
        legacyEdit={tradeSheet.legacyEdit}
      />
      <CryptoSwapSheet
        key={editingSwap?.id || swapHolding?.id || "crypto-swap"}
        open={swapHolding !== null || editingSwap !== null}
        onClose={() => { setSwapHolding(null); setEditingSwap(null); }}
        accounts={accounts}
        holdings={cryptos}
        initialHolding={swapHolding}
        edit={editingSwap}
        onSaved={() => {
          router.refresh();
          void loadTradesIfNeeded(true);
        }}
      />
      <LegacyIncomeSheet
        open={legacyIncomeOpen}
        onClose={() => setLegacyIncomeOpen(null)}
        accounts={accounts}
        stocks={stocks}
        cryptos={cryptos}
        etfs={etfs}
        onSaved={() => { router.refresh(); void loadTradesIfNeeded(true); }}
      />

      <QuickRevalueSheet
        open={revalueAsset !== null}
        onClose={() => setRevalueAsset(null)}
        asset={revalueAsset}
      />
      <QuickIncomeSheet
        open={incomeAsset !== null}
        onClose={() => setIncomeAsset(null)}
        asset={incomeAsset}
        accounts={accounts}
      />
      <DepositActionSheet
        open={depositAsset !== null}
        onClose={() => setDepositAsset(null)}
        asset={depositAsset}
        accounts={accounts}
      />
      <EditEventSheet
        open={editGenEvent !== null}
        onClose={() => setEditGenEvent(null)}
        event={editGenEvent?.event ?? null}
        asset={editGenEvent?.asset ?? null}
        accounts={accounts}
      />
      <ConfirmDialog
        isOpen={deleteGenEvent !== null}
        onClose={() => setDeleteGenEvent(null)}
        isLoading={isDeleting}
        title={i18n.generalized.deleteEvent}
        message={
          isEn
            ? "This event will be deleted and the holding recalculated. Continue?"
            : "Kejadian ini akan dihapus dan kepemilikan dihitung ulang. Lanjutkan?"
        }
        onConfirm={async () => {
          if (!deleteGenEvent) return;
          setIsDeleting(true);
          try {
            const res = await deleteInvestmentAssetEvent(deleteGenEvent.id);
            if (res.error) {
              toast.error(res.error);
              return;
            }
            toast.success(i18n.generalized.eventDeleted);
            const deletedEventId = deleteGenEvent.id;
            setGeneralizedEvents((prev) => prev.filter((e) => e.id !== deletedEventId));
            setDeleteGenEvent(null);
            setGeneralizedEventsLoaded(false);
            router.refresh();
            void loadTradesIfNeeded(true);
          } finally {
            setIsDeleting(false);
          }
        }}
      />

      {/* CONFIRM DELETE DIALOG */}
      <ConfirmDialog
        isOpen={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
        isLoading={isDeleting}
        title={
          isEn ? "Delete investment transaction" : "Hapus transaksi investasi"
        }
        message={
          isEn
            ? "This will delete the record and recalculate the related balance and holding. Continue?"
            : "Catatan ini akan dihapus dan saldo serta kepemilikan terkait akan dihitung ulang. Lanjutkan?"
        }
      />
    </div>
  );
}

/** Skeleton for the Activity tab (Trade Book) while trades load on first open:
 *  filter card then date-grouped rows matching the current trade book layout. */
function InvestmentActivitySkeleton() {
  return (
    <div className="flex flex-col gap-3" aria-hidden="true">
      <div className="glass-soft flex flex-col gap-3 rounded-2xl p-3 sm:p-4">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <Skeleton className="h-10 w-full rounded-xl" />
          <Skeleton className="h-10 w-full rounded-xl" />
          <Skeleton className="h-10 w-full rounded-xl" />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-2.5">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Skeleton className="h-6 w-16 rounded-full" />
            <Skeleton className="h-6 w-40 rounded-full" />
          </div>
          <Skeleton className="h-9 w-32 rounded-xl" />
        </div>
      </div>

      <div className="flex flex-col gap-4">
        {[1, 2].map((group) => (
          <div key={group} className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-3 px-1">
              <Skeleton className="h-3 w-28 rounded" />
              <Skeleton className="h-3 w-14 rounded" />
            </div>
            <div className="glass overflow-hidden rounded-2xl divide-y divide-border/70">
              {[1, 2, 3].slice(0, group === 1 ? 2 : 1).map((i) => (
                <div key={i} className="p-3 sm:p-4">
                  <div className="flex items-start gap-3">
                    <Skeleton className="h-8 w-8 shrink-0 rounded-full sm:h-9 sm:w-9" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <Skeleton className="h-4 w-20 max-w-full rounded" />
                          <Skeleton className="mt-1.5 h-3 w-28 max-w-[80%] rounded" />
                          <Skeleton className="mt-1.5 h-5 w-24 max-w-full rounded-full" />
                          <div className="mt-2 space-y-1">
                            <Skeleton className="h-2.5 w-16 rounded" />
                            <Skeleton className="h-2.5 w-24 rounded" />
                          </div>
                        </div>
                        <div className="shrink-0 text-right">
                          <Skeleton className="ml-auto h-4 w-24 rounded" />
                          <Skeleton className="ml-auto mt-1 h-2.5 w-10 rounded" />
                          <div className="mt-1.5 flex items-center justify-end gap-0.5">
                            <Skeleton className="h-8 w-8 rounded-lg" />
                            <Skeleton className="h-8 w-8 rounded-lg" />
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Skeleton for the Reporting tab while trades load on first open:
 *  period card, performance summary, win-rate card, allocation/chart cards. */
function InvestmentReportingSkeleton() {
  return (
    <div className="flex flex-col gap-3.5 sm:gap-4" aria-hidden="true">
      {/* Period filter */}
      <div className="glass-soft flex flex-col gap-2.5 rounded-2xl p-3 sm:p-4">
        <div className="flex items-center gap-2">
          <Skeleton className="h-4 w-4 rounded" />
          <Skeleton className="h-3.5 w-32 rounded" />
        </div>
        <div className="glass-soft grid grid-cols-2 gap-1 rounded-xl p-1 sm:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-9 rounded-lg" />
          ))}
        </div>
      </div>

      {/* Performance summary (matches reporting summary card) */}
      <div className="glass min-w-0 rounded-2xl p-4 sm:p-5">
        <Skeleton className="h-2.5 w-28 rounded" />
        <div className="mt-2 min-w-0">
          <Skeleton className="h-3 w-16 rounded" />
          <Skeleton className="mt-2 h-7 w-40 max-w-full rounded-md sm:h-8 sm:w-56" />
        </div>
        <div className="mt-4 grid grid-cols-1 gap-3 border-t border-border pt-4 dark:border-border sm:grid-cols-2 lg:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="min-w-0">
              <Skeleton className="h-2.5 w-24 rounded" />
              <Skeleton className="mt-2 h-4 w-20 rounded" />
            </div>
          ))}
        </div>
      </div>

      {/* Win rate / performance ring */}
      <div className="glass flex flex-col gap-4 rounded-2xl p-4 sm:p-5">
        <div className="flex items-center gap-2">
          <Skeleton className="h-4 w-4 rounded" />
          <Skeleton className="h-3.5 w-40 rounded" />
        </div>
        <div className="flex items-center gap-4 sm:gap-5">
          <Skeleton className="h-[120px] w-[120px] shrink-0 rounded-full" />
          <div className="flex flex-1 flex-col divide-y divide-border">
            {[1, 2, 3].map((i) => (
              <div key={i} className="flex items-center justify-between gap-3 py-2.5">
                <Skeleton className="h-3.5 w-24 rounded" />
                <Skeleton className="h-3.5 w-10 rounded" />
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Allocation / chart cards */}
      <div className="flex flex-col gap-3">
        <div className="glass flex flex-col gap-3 rounded-2xl p-4">
          <Skeleton className="h-3.5 w-40 rounded" />
          <Skeleton className="h-[180px] w-full rounded-lg" />
        </div>
        <div className="glass flex flex-col gap-3 rounded-2xl p-4">
          <Skeleton className="h-3.5 w-36 rounded" />
          <Skeleton className="h-[180px] w-full rounded-lg" />
        </div>
      </div>
    </div>
  );
}

