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
  Coins,
  Edit2,
  History,
  Layers,
  Percent,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  TrendingUp,
  Wallet,
} from "lucide-react";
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
  recordStockBuy,
  recordStockSell,
  updateStockTrade,
  deleteStockTrade,
} from "@/actions/investments";
import {
  recordCryptoBuy,
  recordCryptoSell,
  updateCryptoTrade,
  deleteCryptoTrade,
} from "@/actions/crypto";
import { recordEtfTrade, updateEtfTrade, deleteEtfTrade } from "@/actions/etf";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DatePicker } from "@/components/ui/date-picker";
import { DateRangePicker } from "@/components/ui/date-range-picker";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Modal } from "@/components/ui/modal";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { formatCurrency, formatCurrencyCompactAxis, convertAmountSafe, type ForexRatesMap } from "@/lib/utils/currency";
import { MoneyValue } from "@/components/ui/money-display";
import { MultiCurrencyKpi } from "@/components/ui/multi-currency-kpi";
import { usePreferredCurrency } from "@/lib/storage/preferred-currency";
import { usePrivacyMode, maskCurrency } from "@/lib/storage/privacy-mode";
import { DataAsOfNote, FxAsOfNote, MoneyWithConversion } from "@/components/ui/money-display";
import { getLocalDateString } from "@/lib/utils/date";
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

// Each celestial hue blends into the next for the iridescent chart series.
const CELESTIAL_NEXT_HUE: Record<string, string> = {
  "var(--token-chart-1)": "var(--token-chart-2)",
  "var(--token-chart-2)": "var(--token-chart-3)",
  "var(--token-chart-3)": "var(--token-chart-4)",
  "var(--token-chart-4)": "var(--token-chart-5)",
  "var(--token-chart-5)": "var(--token-chart-1)",
};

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
  accounts: Account[];
  transfers: EnrichedTransfer[];
  rates?: ForexRatesMap;
  ratesAsOf?: string | null;
  prices?: Array<{ kind: string; symbol: string; price: number; currency: string; fetchedAt: string }>;
}

export function PortfolioInvestmentView({
  stocks,
  stockTrades,
  cryptos,
  cryptoTrades,
  etfs,
  etfTrades,
  accounts,
  transfers,
  rates,
  ratesAsOf,
  prices = [],
}: PortfolioInvestmentViewProps) {
  const { t, language } = useLanguage();
  const router = useRouter();
  const i18n = t.investments;
  const cryptoI18n = i18n.crypto;
  const isEn = language === "en";
  const isPrivate = usePrivacyMode();
  const prefersReducedMotion = usePrefersReducedMotion();
  const displayCurrency = usePreferredCurrency();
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
      return `${maskCurrency(formatCurrency(amount, currency), isPrivate)} · ${currency} · ${rateUnavailableLabel}`;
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

  const latestPriceFetchedAt = prices.reduce<string | null>(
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
  useEffect(() => {
    const position = pendingTabScrollPosition.current;
    if (position === null) return;

    const frame = window.requestAnimationFrame(() => {
      window.scrollTo(0, position);
      pendingTabScrollPosition.current = null;
    });

    return () => window.cancelAnimationFrame(frame);
  }, [tab]);
  const [modal, setModal] = useState<"buy" | "sell" | "edit" | null>(null);
  const [isReviewingTrade, setIsReviewingTrade] = useState(false);
  const [editTradeType, setEditTradeType] = useState<"buy" | "sell" | null>(
    null,
  );
  const [editSettlementCurrency, setEditSettlementCurrency] = useState<string | null>(null);
  const [assetKind, setAssetKind] = useState<AssetKind>("crypto");
  const [accountId, setAccountId] = useState(() => {
    if (typeof window === "undefined") return investmentAccounts[0]?.id || "";
    const saved = localStorage.getItem("investment_last_account_id");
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
  const [date, setDate] = useState(getLocalDateString());
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Activity | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isRefreshingPrices, setIsRefreshingPrices] = useState(false);
  const [showCashBreakdown, setShowCashBreakdown] = useState(false);
  // Percentage slider state for crypto trading
  const [cryptoPercent, setCryptoPercent] = useState<number>(0);

  // Filter states for Buku Transaksi (Activity Tab)
  const [activityKindFilter, setActivityKindFilter] = useState<
    "all" | "stock" | "crypto" | "etf"
  >("all");
  const [activityActionFilter, setActivityActionFilter] = useState<
    "all" | "buy" | "sell"
  >("all");
  const [activitySearch, setActivitySearch] = useState("");

  // Period and Custom Range for Reporting Tab (Without "last_month")
  const [reportPeriod, setReportPeriod] = useState<ReportPeriod>("all");
  const [customRange, setCustomRange] = useState<{
    start: string;
    end: string;
  }>({
    start: format(startOfMonth(new Date()), "yyyy-MM-dd"),
    end: format(endOfMonth(new Date()), "yyyy-MM-dd"),
  });

  const priceMap = useMemo(
    () => new Map(prices.map((p) => [`${p.kind}:${p.symbol.toUpperCase()}`, p])),
    [prices],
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
    if (conv === null) return costIdr;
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
  const totalPortfolioValue = stockValue + cryptoValue + etfValue + cashValue;
  const totalCostValue = stockCost + cryptoCost + etfCost + cashValue;
  const unrealizedPnl = totalPortfolioValue - totalCostValue;
  const formatPortfolioValue = (amount: number) =>
    hasMissingPortfolioFx ? rateUnavailableLabel : fmt(amount, "IDR");

  // Consolidated & sorted activity transactions
  const allActivities = useMemo<Activity[]>(
    () =>
      [...stockTrades, ...cryptoTrades, ...etfTrades].sort(
        (a, b) =>
          new Date(b.trade_date).getTime() - new Date(a.trade_date).getTime() ||
          new Date(b.created_at || 0).getTime() -
            new Date(a.created_at || 0).getTime(),
      ),
    [stockTrades, cryptoTrades, etfTrades],
  );

  // Filtered activity for Buku Transaksi tab
  const filteredActivities = useMemo(() => {
    return allActivities.filter((activity) => {
      const kind = getActivityKind(activity);
      const code = getActivityTicker(activity, kind).toLowerCase();
      const query = activitySearch.trim().toLowerCase();
      const note = (activity.notes || "").toLowerCase();
      const accName = (activity.account?.name || "").toLowerCase();
      if (activityKindFilter !== "all" && activityKindFilter !== kind) return false;
      if (activityActionFilter !== "all" && activity.type !== activityActionFilter) return false;
      if (query && !(code.includes(query) || note.includes(query) || accName.includes(query))) return false;
      return true;
    });
  }, [allActivities, activityKindFilter, activityActionFilter, activitySearch]);

  // Interval calculation for Reporting Tab
  const { intervalStart, intervalEnd } = useMemo(() => {
    const now = new Date();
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
  }, [reportPeriod, customRange]);

  const isDateInInterval = useCallback(
    (dateStr: string) => {
      if (!intervalStart || !intervalEnd) return true;
      try {
        const d = parseISO(dateStr.slice(0, 10));
        return isWithinInterval(d, { start: intervalStart, end: intervalEnd });
      } catch {
        return true;
      }
    },
    [intervalStart, intervalEnd],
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

  const reportCurrencies = useMemo(() => {
    const currencies = new Set<string>();
    for (const trade of reportStockTrades) currencies.add(getTradeCurrency(trade, "stock"));
    for (const trade of reportCryptoTrades) currencies.add(getTradeCurrency(trade, "crypto"));
    for (const trade of reportEtfTrades) currencies.add(getTradeCurrency(trade, "etf"));
    return Array.from(currencies).sort((a, b) => a.localeCompare(b));
  }, [reportStockTrades, reportCryptoTrades, reportEtfTrades]);
  const [selectedReportCurrency, setSelectedReportCurrency] = useState(displayCurrency);
  const reportCurrency = reportCurrencies.includes(selectedReportCurrency)
    ? selectedReportCurrency
    : reportCurrencies.includes(displayCurrency)
      ? displayCurrency
      : reportCurrencies[0] || displayCurrency;

  // Historical trading results remain in their settlement currencies.
  const reportingStats = useMemo(() => {
    const stockSales = reportStockTrades.filter((tr) => tr.type === "sell");
    const cryptoSales = reportCryptoTrades.filter((tr) => tr.type === "sell");
    const etfSales = reportEtfTrades.filter((tr) => tr.type === "sell");
    const allSales = [...stockSales, ...cryptoSales, ...etfSales];
    const netPnlByCurrency: Record<string, number> = {};
    const gainByCurrency: Record<string, number> = {};
    const lossByCurrency: Record<string, number> = {};
    const feesByCurrency: Record<string, number> = {};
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
        `${trade.symbol} · ${trade.type === "buy" ? i18n.buy : i18n.sell}`,
        Number(trade.fee_amount) || 0,
        trade.fee_currency || getTradeCurrency(trade, "crypto"),
      );
    }
    for (const trade of reportEtfTrades) {
      addFee(
        `etf-${trade.id}`,
        trade.trade_date,
        isEn ? "US ETF broker fee" : "Fee broker ETF AS",
        `${trade.ticker} · ${trade.type === "buy" ? i18n.buy : i18n.sell}`,
        Number(trade.fee_amount) || 0,
        getTradeCurrency(trade, "etf"),
      );
    }
    for (const transfer of reportTransfers) {
      const fields = transfer as { from_currency?: string | null; fee_currency?: string | null };
      addFee(
        `transfer-${transfer.id}`,
        transfer.transfer_date,
        i18n.feesTransfer,
        transfer.description || `${transfer.from_account?.name || "—"} → ${transfer.to_account?.name || "—"}`,
        Number(transfer.fee_amount) || 0,
        fields.from_currency || fields.fee_currency || "IDR",
      );
    }

    const assetPerformance = Array.from(assetMap.values()).sort(
      (a, b) => a.currency.localeCompare(b.currency) || b.netPnl - a.netPnl,
    );
    feeRecords.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    const totalClosedCount = allSales.length;

    return {
      netPnlByCurrency,
      gainByCurrency,
      lossByCurrency,
      feesByCurrency,
      totalClosedCount,
      winningTradesCount,
      losingTradesCount,
      winRate: totalClosedCount > 0 ? Math.round((winningTradesCount / totalClosedCount) * 100) : 0,
      assetPerformance,
      feeRecords,
    };
  }, [reportStockTrades, reportCryptoTrades, reportEtfTrades, reportTransfers, i18n, isEn]);

  // Donut chart data — warna paten per jenis aset (biar ETF & Kas beda,
  // dan nggak geser kalau salah satu nilainya 0)
  const allocationData = useMemo(
    () =>
      hasMissingPortfolioFx ? [] : [
        { key: "cash", name: isEn ? "Cash" : "Kas", value: cashValue, color: "var(--token-chart-1)" },
        { key: "stock", name: isEn ? "Stocks" : "Saham", value: stockValue, color: "var(--token-chart-2)" },
        { key: "crypto", name: isEn ? "Crypto" : "Kripto", value: cryptoValue, color: "var(--token-chart-3)" },
        { key: "etf", name: isEn ? "US ETFs" : "ETF AS", value: etfValue, color: "var(--token-chart-4)" },
      ].filter((d) => d.value > 0),
    [cashValue, stockValue, cryptoValue, etfValue, isEn, hasMissingPortfolioFx],
  );

  // Bar chart data — P&L per aset (dari reportingStats yang sudah ada)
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

  // Line chart — kumulatif P&L over time (ikut filter periode), normalized to IDR
  const cumulativePnlData = useMemo(() => {
    const dailyPnl = new Map<string, number>();
    const addSell = (date: string, pnl: number, currency: string) => {
      if (currency !== reportCurrency) return;
      dailyPnl.set(date, (dailyPnl.get(date) || 0) + pnl);
    };
    for (const t of reportStockTrades) {
      if (t.type === "sell")
        addSell(t.trade_date.slice(0, 10), Number(t.realized_pnl) || 0, getTradeCurrency(t, "stock"));
    }
    for (const t of reportCryptoTrades) {
      if (t.type === "sell")
        addSell(t.trade_date.slice(0, 10), Number(t.realized_pnl) || 0, getTradeCurrency(t, "crypto"));
    }
    for (const t of reportEtfTrades) {
      if (t.type === "sell")
        addSell(t.trade_date.slice(0, 10), Number(t.realized_pnl) || 0, getTradeCurrency(t, "etf"));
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
  }, [reportStockTrades, reportCryptoTrades, reportEtfTrades, reportCurrency]); // Real-time calculation helpers for modals
  const estimatedCryptoQuantity =
    Number(amount) > 0 && Number(price) > 0
      ? Math.round((Number(amount) / Number(price)) * 100_000_000) /
        100_000_000
      : 0;

  const cryptoSellGrossAmount =
    Number(quantity) > 0 && Number(price) > 0
      ? Number(quantity) * Number(price)
      : 0;

  const stockSellGrossAmount =
    Number(lots) > 0 && Number(price) > 0
      ? Number(lots) * 100 * Number(price)
      : 0;

  const selectedStock = stocks.find((holding) => holding.id === selectedId);
  const selectedCrypto = cryptos.find((holding) => holding.id === selectedId);
  const selectedEtf = etfs.find((holding) => holding.id === selectedId);
  const selectedAccount = accounts.find((account) => account.id === accountId);
  const formSettlementCurrency =
    editSettlementCurrency || selectedAccount?.currency || "IDR";
  const activeTabIndex =
    tab === "portfolio" ? 0 : tab === "activity" ? 1 : 2;
  const tradePreviewGrossAmount =
    assetKind === "stock"
      ? Number(amount) || (modal === "sell" ? stockSellGrossAmount : 0)
      : assetKind === "etf"
        ? modal === "sell" && Number(amount) > 0
          ? Number(amount)
          : (Number(quantity) || 0) * (Number(price) || 0)
        : modal === "buy"
          ? Number(amount) || 0
          : Number(amount) || cryptoSellGrossAmount;
  const tradePreviewFeeAmount =
    assetKind === "stock" ? 0 : Number(fee) || 0;
  const tradePreviewCashImpact =
    modal === "buy"
      ? -(tradePreviewGrossAmount + tradePreviewFeeAmount)
      : tradePreviewGrossAmount - tradePreviewFeeAmount;
  const tradePreviewBalanceAfter =
    selectedAccount
      ? Number(selectedAccount.current_balance || 0) + tradePreviewCashImpact
      : null;
  const tradePreviewQuantityLabel =
    assetKind === "stock"
      ? `${Number(lots) || 0} ${isEn ? "lots" : "lot"} · ${Math.round((Number(lots) || 0) * 100)} ${i18n.stockShares}`
      : `${quantity || "0"} ${assetKind === "etf" ? i18n.etf.title : symbol}`;

  const changeTab = (nextTab: TabKey) => {
    if (nextTab === tab) return;
    tabScrollPositions.current[tab] = window.scrollY;
    pendingTabScrollPosition.current = tabScrollPositions.current[nextTab];
    setTab(nextTab);
  };

  // Synchronize crypto percentage slider
  const handleCryptoBuyPercentChange = (pct: number) => {
    setCryptoPercent(pct);
    const balance = Number(selectedAccount?.current_balance || 0);
    if (balance > 0) {
      const currentFee = Number(fee) || 0;
      const targetAmount = Math.max(
        0,
        Math.floor(balance * (pct / 100) - (pct === 100 ? currentFee : 0)),
      );
      setAmount(String(targetAmount));
      if (Number(price) > 0 && targetAmount > 0) {
        const targetQuantity =
          Math.round((targetAmount / Number(price)) * 100_000_000) /
          100_000_000;
        setQuantity(targetQuantity.toFixed(8));
      }
    }
  };

  const handleCryptoSellPercentChange = (pct: number) => {
    setCryptoPercent(pct);
    const target = assetKind === "etf" ? selectedEtf : selectedCrypto;
    if (target) {
      const maxQty = Number(target.quantity || 0);
      if (maxQty > 0) {
        const targetQty = maxQty * (pct / 100);
        setQuantity(targetQty.toFixed(8).replace(/\.?0+$/, ""));
        if (Number(price) > 0) {
          setAmount(String(Math.round(targetQty * Number(price))));
        }
      }
    }
  };

  const handleAccountChange = (id: string) => {
    setAccountId(id);
    if (typeof window !== "undefined") {
      localStorage.setItem("investment_last_account_id", id);
    }
  };

  // Switcher Saham/Kripto/ETF di form yang sama: jangan bawa symbol antar
  // jenis biar BTC gak nyangkut ke ETF (dan sebaliknya).
  const handleKindSwitch = (kind: AssetKind) => {
    if (kind === assetKind) return;
    setAssetKind(kind);
    setCryptoPercent(0);
    if (kind === "etf") setSymbol("");
    else if (kind === "crypto") setSymbol("BTC");
  };

  const closeModal = () => {
    setModal(null);
    setIsReviewingTrade(false);
    setEditTradeType(null);
    setEditSettlementCurrency(null);
    setSelectedId("");
    setTicker("");
    setSymbol("BTC");
    setLots("1");
    setQuantity("");
    setAmount("");
    setRequestedAmount("");
    setPrice("");
    setFee("");
    setNotes("");
    setDate(getLocalDateString());
    setCryptoPercent(0);
  };

  // Satu form yang sama kayak crypto & saham INDO:
  // Record Trade (header) = beli doang, Jual = dari kartu aset.
  // Yang beda hanya field input per jenis aset.
  const openBuy = (
    kind: AssetKind,
    holding?: EnrichedStockHolding | EnrichedCryptoHolding | EnrichedEtfHolding,
  ) => {
    setAssetKind(kind);
    setIsReviewingTrade(false);
    setSelectedId(holding?.id || "");
    setCryptoPercent(0);
    setRequestedAmount("");
    if (holding) {
      if (kind === "stock") {
        setTicker((holding as EnrichedStockHolding).ticker);
        setLots(
          String(
            Number((holding as EnrichedStockHolding).lots) ||
              Number((holding as EnrichedStockHolding).total_shares) / 100 ||
              1,
          ),
        );
      } else if (kind === "etf") {
        setSymbol((holding as EnrichedEtfHolding).ticker);
      } else {
        setSymbol((holding as EnrichedCryptoHolding).symbol);
      }
      setAccountId(holding.account_id);
    }
    setModal("buy");
  };

  const openSell = (
    kind: AssetKind,
    holding?: EnrichedStockHolding | EnrichedCryptoHolding | EnrichedEtfHolding,
  ) => {
    setAssetKind(kind);
    setIsReviewingTrade(false);
    setSelectedId(holding?.id || "");
    setCryptoPercent(0);
    setRequestedAmount("");
    if (holding) {
      setAccountId(holding.account_id);
      if (kind === "stock") {
        const stock = holding as EnrichedStockHolding;
        setTicker(stock.ticker);
        setLots(
          String(Number(stock.lots) || Number(stock.total_shares) / 100 || 1),
        );
        setPrice("");
      } else if (kind === "etf") {
        setSymbol((holding as EnrichedEtfHolding).ticker);
        setQuantity(String((holding as EnrichedEtfHolding).quantity));
        setPrice("");
      } else {
        const crypto = holding as EnrichedCryptoHolding;
        setSymbol(crypto.symbol);
        setQuantity(String(crypto.quantity));
        setPrice("");
      }
    }
    setModal("sell");
  };

  const submitTransaction = async (event: React.FormEvent) => {
    event.preventDefault();
    if (modal !== "edit" && !isReviewingTrade) {
      setIsReviewingTrade(true);
      return;
    }
    setBusy(true);
    try {
      let result: { error?: string } = {};
      if (assetKind === "stock" && modal === "buy") {
        result = !accountId
          ? {
              error: isEn
                ? "Select an account first"
                : "Pilih akun terlebih dahulu",
            }
          : await recordStockBuy({
              accountId,
              ticker,
              lots: Number(lots),
              netAmount: Number(amount),
              notes: notes || null,
              tradeDate: date,
              language,
            });
      } else if (assetKind === "stock" && modal === "sell") {
        result = selectedStock
          ? await recordStockSell({
              holdingId: selectedStock.id,
              lots: Number(lots),
              netAmount: Number(amount) || stockSellGrossAmount,
              notes: notes || null,
              tradeDate: date,
              language,
            })
          : {
              error: isEn
                ? "Select a stock first"
                : "Pilih saham terlebih dahulu",
            };
      } else if (assetKind === "crypto" && modal === "buy") {
        result = !accountId
          ? {
              error: isEn
                ? "Select an account first"
                : "Pilih akun terlebih dahulu",
            }
          : await recordCryptoBuy({
              accountId,
              symbol,
              quantity: Number(quantity),
              grossAmount: Number(amount),
              requestedAmount: Number(requestedAmount) || Number(amount),
              feeAmount: Number(fee || 0),
              pricePerUnit: Number(price),
              notes: notes || null,
              tradeDate: date,
            });
      } else if (assetKind === "crypto" && modal === "sell") {
        result = selectedCrypto
          ? await recordCryptoSell({
              holdingId: selectedCrypto.id,
              quantity: Number(quantity),
              grossAmount: Number(amount) || cryptoSellGrossAmount,
              feeAmount: Number(fee || 0),
              pricePerUnit: Number(price),
              notes: notes || null,
              tradeDate: date,
            })
          : {
              error: isEn
                ? "Select an asset first"
                : "Pilih aset terlebih dahulu",
            };
      } else if (assetKind === "crypto" && modal === "edit" && selectedId) {
        result = await updateCryptoTrade({
          id: selectedId,
          quantity: Number(quantity),
          grossAmount:
            editTradeType === "buy"
              ? Number(amount)
              : Number(amount) || cryptoSellGrossAmount,
          requestedAmount: Number(requestedAmount) || Number(amount),
          feeAmount: Number(fee || 0),
          pricePerUnit: Number(price),
          notes: notes || null,
          tradeDate: date,
        });
      } else if (assetKind === "etf" && modal === "buy") {
        result = !accountId
          ? {
              error: isEn
                ? "Select an account first"
                : "Pilih akun terlebih dahulu",
            }
          : await recordEtfTrade({
              accountId,
              ticker: symbol,
              type: "buy",
              quantity: Number(quantity),
              pricePerUnit: Number(price),
              feeAmount: Number(fee || 0),
              notes: notes || null,
              tradeDate: date,
            });
      } else if (assetKind === "etf" && modal === "sell") {
        const correctedGross = Number(amount) || cryptoSellGrossAmount;
        const qty = Number(quantity);
        const effectiveEtfPrice =
          correctedGross > 0 && qty > 0 ? correctedGross / qty : Number(price);
        result = selectedEtf && accountId
          ? await recordEtfTrade({
              accountId,
              ticker: selectedEtf.ticker,
              type: "sell",
              quantity: qty,
              pricePerUnit: effectiveEtfPrice,
              feeAmount: Number(fee || 0),
              notes: notes || null,
              tradeDate: date,
            })
          : {
              error: isEn
                ? "Select an ETF holding first"
                : "Pilih kepemilikan ETF terlebih dahulu",
            };
      } else if (assetKind === "etf" && modal === "edit" && selectedId) {
        const correctedGross = Number(amount) || cryptoSellGrossAmount;
        const qty = Number(quantity);
        const effectivePrice =
          correctedGross > 0 && qty > 0 ? correctedGross / qty : Number(price);
        result = await updateEtfTrade({
          id: selectedId,
          quantity: qty,
          pricePerUnit: effectivePrice,
          feeAmount: Number(fee || 0),
          notes: notes || null,
          tradeDate: date,
        });
      } else if (modal === "edit" && selectedId) {
        result = await updateStockTrade({
          id: selectedId,
          ticker,
          lots: Number(lots),
          netAmount: Number(amount),
          notes: notes || null,
          tradeDate: date,
        });
      }
      if (result.error) {
        toast.error(result.error);
        return;
      }
      const assetLabel = assetKind === "etf" ? i18n.etf.title : assetKind === "crypto" ? i18n.cryptoAsset : i18n.stock;
      toast.success(
        modal === "edit"
          ? assetKind === "etf"
            ? i18n.etf.updated
            : assetKind === "crypto"
              ? (isEn ? "Crypto trade updated successfully!" : "Transaksi kripto berhasil diperbarui!")
              : i18n.editTradeSuccess
          : modal === "buy"
            ? assetKind === "etf"
              ? i18n.etf.saved
              : isEn
                ? `${assetLabel} purchase recorded!`
                : `Transaksi beli ${assetLabel.toLowerCase()} berhasil dicatat!`
            : assetKind === "etf"
              ? i18n.etf.sellSaved
              : isEn
                ? `${assetLabel} sale recorded!`
                : `Transaksi jual ${assetLabel.toLowerCase()} berhasil dicatat!`,
      );
      closeModal();
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = (trade: Activity) => {
    setDeleteTarget(trade);
  };

  const handleDeleteCrypto = (trade: EnrichedCryptoTrade) => {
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
    }
    setIsDeleting(false);
    setDeleteTarget(null);
  };

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-3.5 px-1 pb-20 sm:gap-4 sm:px-2">
      {/* Header: title row + total row, actions compact */}
      <header className="glass-strong rounded-2xl p-3.5 sm:p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-info-muted text-info border border-info/20">
              <TrendingUp className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h1 className="truncate text-base font-black tracking-tight text-foreground sm:text-lg">
                {i18n.title}
              </h1>
              <p className="truncate text-[10px] text-foreground-secondary sm:text-[11px]">
                {i18n.subtitle}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <Button
              variant="outline"
              size="sm"
              disabled={isRefreshingPrices}
              onClick={async () => {
                setIsRefreshingPrices(true);
                try {
                  const { refreshAssetPricesAction } = await import(
                    "@/actions/asset-prices"
                  );
                  const res = await refreshAssetPricesAction();
                  if (res?.error) {
                    toast.error(res.error);
                  } else {
                    toast.success(
                      isEn ? "Market prices updated" : "Harga pasar diperbarui",
                    );
                    router.refresh();
                  }
                } finally {
                  setIsRefreshingPrices(false);
                }
              }}
              title={isEn ? "Refresh Prices" : "Refresh Harga"}
              className="h-9 w-9 rounded-xl p-0"
            >
              <RefreshCw className={cn("h-4 w-4 shrink-0", isRefreshingPrices && "animate-spin")} />
            </Button>
            <Button
              variant="outline"
              onClick={() => openBuy("crypto")}
              title={i18n.addTradeBtn}
              className="h-9 gap-1.5 rounded-full px-3.5 text-xs font-bold shadow-xs"
            >
              <Plus className="h-4 w-4 shrink-0" />
              <span className="truncate hidden sm:inline">{i18n.addTradeBtn}</span>
            </Button>
          </div>
        </div>
        <div className="mt-3">
          <div className="relative">
              <button
                type="button"
                onClick={() => setShowCashBreakdown((prev) => !prev)}
                className="glass-soft flex w-full items-end justify-between gap-3 rounded-xl px-4 py-3 text-left transition-colors hover:text-primary"
              >
                <span className="flex min-w-0 flex-col">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary leading-none">
                    {i18n.totalPortfolio} ({effectiveDisplayCurrency})
                  </span>
                  <span className="mt-1 whitespace-nowrap font-mono text-lg font-black leading-none text-foreground sm:text-2xl">
                    {isRefreshingPrices ? (
                      <span className="inline-block h-6 w-32 animate-pulse rounded-md bg-surface-muted sm:h-8 sm:w-40" />
                    ) : (
                      formatPortfolioValue(totalPortfolioValue)
                    )}
                  </span>
                </span>
                <span className="flex shrink-0 flex-col items-end">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary leading-none">
                    {isEn ? "Unrealized P&L" : "Unrealized P&L"} ({effectiveDisplayCurrency})
                  </span>
                  {isRefreshingPrices ? (
                    <>
                      <span className="mt-1 inline-block h-3.5 w-20 animate-pulse rounded bg-surface-muted" />
                      <span className="mt-0.5 inline-block h-2.5 w-14 animate-pulse rounded bg-surface-subtle" />
                    </>
                  ) : (
                    <>
                      <span
                        className={cn(
                          "mt-1 truncate font-mono text-xs font-black leading-none",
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
                          <span className="inline-block h-3.5 w-20 animate-pulse rounded bg-surface-muted" />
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
                          <span className="inline-block h-3.5 w-20 animate-pulse rounded bg-surface-muted" />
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
                          <span className="inline-block h-3.5 w-20 animate-pulse rounded bg-surface-muted" />
                        ) : (
                          <span className="font-mono text-xs font-bold text-foreground">
                            {formatPortfolioValue(etfValue)}
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex items-center justify-between gap-3 border-t border-border pt-1.5 dark:border-border">
                        <span className="text-xs font-bold text-foreground">
                          {i18n.totalPortfolio}
                        </span>
                        {isRefreshingPrices ? (
                          <span className="inline-block h-3.5 w-24 animate-pulse rounded bg-surface-muted" />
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

      {/* Segmented Control 3-Tab Bar (Fits 100% Mobile Screen with Zero Cutoff) */}
      <div
        className="glass-soft relative grid grid-cols-3 gap-1 rounded-2xl p-1"
        role="group"
        aria-label={i18n.title}
      >
        <span
          aria-hidden="true"
          className="investment-tab-indicator pointer-events-none absolute inset-y-1 left-1 rounded-xl glass transition-transform duration-200 ease-out"
          style={{
            transform: `translateX(calc(${activeTabIndex * 100}% + ${activeTabIndex * 0.25}rem))`,
          }}
        />
        {(
          [
            ["portfolio", isEn ? "Portfolio" : "Portofolio", Layers],
            ["activity", isEn ? "Trade Book" : "Buku Transaksi", History],
            ["reporting", isEn ? "Reports" : "Laporan", BarChart3],
          ] as const
        ).map(([value, label, Icon]) => (
          <button
            key={value}
            type="button"
            onClick={() => changeTab(value)}
            aria-pressed={tab === value}
            className={cn(
              "relative z-10 flex min-h-10.5 cursor-pointer items-center justify-center gap-1.5 rounded-xl px-2 py-2 text-center text-xs font-bold transition-colors sm:min-h-11",
              tab === value
                ? "text-foreground"
                : "text-foreground-secondary hover:text-foreground",
            )}
          >
            <Icon className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{label}</span>
          </button>
        ))}
      </div>

      {/* TAB 1: PORTFOLIO HOLDINGS */}
      {tab === "portfolio" && (
        <section className="flex animate-in fade-in slide-in-from-bottom-1 duration-200 flex-col gap-3 sm:gap-4">
          <div className="grid gap-3 sm:grid-cols-2">
            {stocks.map((holding) => {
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
                />
              );
            })}
            {cryptos.map((holding) => {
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
                />
              );
            })}
            {etfs.map((holding) => {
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
                />
              );
            })}
          </div>
          {stocks.length + cryptos.length + etfs.length === 0 && (
            <div className="glass rounded-2xl p-12 text-center text-xs text-foreground-secondary">
              <Layers className="mx-auto mb-2 h-8 w-8 text-foreground-secondary" />
              <p className="font-bold">{i18n.emptyHoldingsTitle}</p>
              <p className="mt-1 text-[11px] text-foreground-secondary">
                {i18n.emptyHoldingsDesc}
              </p>
              <div className="mt-4 flex justify-center gap-2">
                <Button onClick={() => openBuy("crypto")} className="min-h-10">
                  <Plus className="mr-1 h-3.5 w-3.5" />
                  {i18n.addTradeBtn}
                </Button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* TAB 2: BUKU TRANSAKSI (RESTYLED TRADE BOOK) */}
      {tab === "activity" && (
        <section className="flex animate-in fade-in slide-in-from-bottom-1 duration-200 flex-col gap-3">
          {/* Filter Bar (100% full width on mobile, no empty spaces) */}
          <div className="glass-soft flex flex-col gap-2 rounded-2xl p-3 sm:p-4">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {/* Asset Kind Filter: Full-width 4-columns */}
              <div className="grid grid-cols-4 gap-1 glass-soft rounded-xl p-1">
                {(
                  [
                    ["all", isEn ? "All" : "Semua"],
                    ["stock", i18n.stock],
                    ["crypto", i18n.cryptoAsset],
                    ["etf", i18n.etf.title],
                  ] as const
                ).map(([kind, label]) => (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => setActivityKindFilter(kind)}
                    className={cn(
                      "h-9 rounded-lg px-1 text-center text-xs font-bold transition-all truncate",
                      activityKindFilter === kind
                        ? "glass text-foreground"
                        : "text-foreground-secondary hover:text-foreground",
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {/* Action Filter: Full-width 3-columns */}
              <div className="grid grid-cols-3 gap-1 glass-soft rounded-xl p-1">
                {(
                  [
                    ["all", isEn ? "All Types" : "Semua Tipe"],
                    ["buy", i18n.buy],
                    ["sell", i18n.sell],
                  ] as const
                ).map(([act, label]) => (
                  <button
                    key={act}
                    type="button"
                    onClick={() => setActivityActionFilter(act)}
                    className={cn(
                      "h-9 rounded-lg px-1 text-center text-xs font-bold transition-all truncate",
                      activityActionFilter === act
                        ? "glass text-foreground"
                        : "text-foreground-secondary hover:text-foreground",
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Search Input */}
            <div className="relative w-full">
              <Search className="z-10 absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-foreground-secondary pointer-events-none" />
              <input
                type="text"
                value={activitySearch}
                onChange={(e) => setActivitySearch(e.target.value)}
                placeholder={
                  isEn
                    ? "Search ticker, symbol, account, notes..."
                    : "Cari emiten, koin, akun, atau catatan..."
                }
                className="glass-soft w-full rounded-xl py-2 pl-9 pr-3 text-xs font-medium text-foreground placeholder:text-foreground-secondary"
              />
            </div>
          </div>

          {/* Trade Execution Cards */}
          <div className="flex flex-col gap-2.5">
            {filteredActivities.map((activity) => {
              const kind = getActivityKind(activity);
              const isStock = kind === "stock";
              const isEtf = kind === "etf";
              const isBuy = activity.type === "buy";
              const symbolText = getActivityTicker(activity, kind);
              const totalAmount = getActivityGross(activity, kind);
              const pnl = Number(activity.realized_pnl) || 0;
              const hasPnl = !isBuy;
              const settlementCurrency =
                (activity as { currency?: string }).currency ||
                (kind === "crypto"
                  ? (activity as { price_currency?: string }).price_currency
                  : null) ||
                activity.account?.currency ||
                "IDR";

              return (
                <div
                  key={activity.id}
                  className="glass flex flex-col gap-2.5 rounded-2xl p-3.5 transition-all sm:gap-3 sm:p-4 hover:outline-1 hover:outline-border-strong"
                >
                  {/* Card Header Row */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <AssetLogo
                        kind={kind}
                        symbol={symbolText}
                      />
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-black text-sm tracking-tight text-foreground">
                            {symbolText}
                          </span>
                          <span
                            className={cn(
                              "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-black uppercase tracking-wider",
                              isBuy
                                ? "border border-success/20 bg-success-muted text-success"
                                : "border border-destructive/20 bg-destructive-muted text-destructive",
                            )}
                          >
                            {isBuy ? (
                              <ArrowDownRight className="h-3 w-3" />
                            ) : (
                              <ArrowUpRight className="h-3 w-3" />
                            )}
                            {isBuy
                              ? isEtf
                                ? isEn
                                  ? "Buy"
                                  : "Beli"
                                : isStock
                                  ? i18n.buyBtn
                                  : cryptoI18n.buy
                              : isEtf
                                ? isEn
                                  ? "Sell"
                                  : "Jual"
                                : isStock
                                  ? i18n.sellBtn
                                  : cryptoI18n.sell}
                          </span>
                          <span className="rounded-md border border-border bg-surface-subtle px-1.5 py-0.5 text-[9px] font-bold text-foreground-secondary">
                            {isEtf ? i18n.etf.title : isStock ? i18n.stock : i18n.cryptoAsset}
                          </span>
                          <span className="rounded-md border border-info/20 bg-info-muted px-1.5 py-0.5 text-[9px] font-bold text-info">
                            {settlementCurrency}
                          </span>
                        </div>
                        <p className="mt-0.5 text-[10px] text-foreground-secondary">
                          {new Date(activity.trade_date).toLocaleDateString(
                            isEn ? "en-US" : "id-ID",
                            {
                              day: "numeric",
                              month: "short",
                              year: "numeric",
                            },
                          )}{" "}
                          {new Date(activity.trade_date).toLocaleTimeString(
                            isEn ? "en-US" : "id-ID",
                            {
                              hour: "2-digit",
                              minute: "2-digit",
                              hour12: isEn,
                            },
                          )}
                          <span className="block truncate">
                            {activity.account?.name || "Platform"}
                          </span>
                        </p>
                      </div>
                    </div>

                    {/* Actions: Edit & Delete */}
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          if (isEtf) {
                            const trade = activity as EnrichedEtfTrade;
                            setAccountId(trade.account_id);
                            setEditSettlementCurrency((trade as { currency?: string; account?: { currency?: string } }).currency || trade.account?.currency || "IDR");
                            setSymbol(trade.ticker);
                            setQuantity(String(trade.quantity));
                            setAmount(String(trade.gross_amount));
                            setPrice(String(trade.price_per_unit));
                            setFee(String(trade.fee_amount || 0));
                            setDate(trade.trade_date.slice(0, 10));
                            setNotes(trade.notes || "");
                            setAssetKind("etf");
                          } else if (isStock) {
                            const trade = activity as EnrichedStockTrade;
                            setAccountId(trade.account_id);
                            setEditSettlementCurrency((trade as { currency?: string; account?: { currency?: string } }).currency || trade.account?.currency || "IDR");
                            setTicker(trade.ticker);
                            setLots(String(trade.lots || 1));
                            setAmount(String(trade.net_amount));
                            setDate(trade.trade_date.slice(0, 10));
                            setNotes(trade.notes || "");
                            setAssetKind("stock");
                          } else {
                            const trade = activity as EnrichedCryptoTrade;
                            setAccountId(trade.account_id);
                            setEditSettlementCurrency((trade as { currency?: string; account?: { currency?: string } }).currency || trade.account?.currency || "IDR");
                            setSymbol(trade.symbol);
                            setQuantity(String(trade.quantity));
                            setAmount(String(trade.gross_amount));
                            setRequestedAmount(
                              String(
                                trade.requested_amount ?? trade.gross_amount,
                              ),
                            );
                            setPrice(String(trade.price_per_unit));
                            setFee(String(trade.fee_amount || 0));
                            setDate(trade.trade_date.slice(0, 10));
                            setNotes(trade.notes || "");
                            setAssetKind("crypto");
                          }
                          setSelectedId(activity.id);
                          setIsReviewingTrade(false);
                          setEditTradeType(activity.type);
                          setModal("edit");
                        }}
                        className="flex h-8 w-8 min-h-9 min-w-9 items-center justify-center rounded-xl text-foreground-secondary transition-colors hover:bg-secondary hover:text-foreground"
                        title={i18n.editTradeSuccess || "Edit"}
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
                              : handleDeleteCrypto(
                                  activity as EnrichedCryptoTrade,
                                )
                        }
                        className="flex h-8 w-8 min-h-9 min-w-9 items-center justify-center rounded-xl text-foreground-secondary transition-colors hover:bg-destructive-muted hover:text-destructive"
                        title={i18n.deleteSuccess || "Hapus"}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Execution Details Row */}
                  <div
                    className={cn(
                      "glass-soft grid gap-2 rounded-xl p-2.5 text-xs",
                      hasPnl
                        ? "grid-cols-2 sm:grid-cols-4"
                        : "grid-cols-2 sm:grid-cols-3",
                    )}
                  >
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                        {isEn ? "Volume" : "Volume"}
                      </span>
                      <p className="font-mono text-xs font-bold text-foreground">
                        {isStock
                          ? `${(activity as EnrichedStockTrade).lots || 0} Lot (${(activity as EnrichedStockTrade).shares || 0} lbr)`
                          : isEtf
                            ? `${formatCryptoQuantity((activity as EnrichedEtfTrade).quantity)} unit`
                            : `${formatCryptoQuantity((activity as EnrichedCryptoTrade).quantity)} ${symbolText}`}
                      </p>
                    </div>

                    <div className="text-right">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                        {isEn ? "Execution Price" : "Harga Eksekusi"}
                      </span>
                      <p className="break-words font-mono text-xs font-bold text-foreground sm:whitespace-nowrap">
                        {isStock
                          ? `${maskCurrency(formatCurrency(Number((activity as EnrichedStockTrade).price_per_share || 0), settlementCurrency), isPrivate)}/lbr`
                          : isEtf
                            ? maskCurrency(
                                formatCurrency(
                                  Number(
                                    (activity as EnrichedEtfTrade)
                                      .price_per_unit || 0,
                                  ),
                                  settlementCurrency,
                                ),
                                isPrivate,
                              )
                            : maskCurrency(
                                formatCurrency(
                                  Number(
                                    (activity as EnrichedCryptoTrade)
                                      .price_per_unit || 0,
                                  ),
                                  settlementCurrency,
                                ),
                                isPrivate,
                              )}
                      </p>
                    </div>

                    <div className={cn("text-right", !hasPnl && "col-span-2 sm:col-span-1")}>
                      <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                        {isEn ? "Total Settlement" : "Total Eksekusi"}
                      </span>
                      <MoneyValue
                        amount={totalAmount}
                        currency={settlementCurrency}
                        className="break-words text-xs font-black text-foreground sm:whitespace-nowrap"
                      />
                    </div>

                    {hasPnl && (
                      <div className="text-right">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                          Realized P&L
                        </span>
                        <MoneyValue
                          amount={pnl}
                          currency={settlementCurrency}
                          showSign
                          className={cn(
                            "break-words text-xs font-black sm:whitespace-nowrap",
                            pnl >= 0 ? "text-success" : "text-destructive",
                          )}
                        />
                      </div>
                    )}
                  </div>

                  {/* Notes if any */}
                  {activity.notes && (
                    <p className="text-[11px] italic text-foreground-secondary">
                      &ldquo;{activity.notes}&rdquo;
                    </p>
                  )}
                </div>
              );
            })}

            {filteredActivities.length === 0 && (
              <div className="glass rounded-2xl p-12 text-center text-xs text-foreground-secondary">
                <History className="mx-auto mb-2 h-8 w-8 text-foreground-secondary" />
                <p className="font-bold">
                  {isEn
                    ? "No transactions found"
                    : "Tidak ada transaksi yang cocok"}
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
      )}

      {/* TAB 3: REPORTING & ANALYTICS WITH CUSTOM DATE RANGE */}
      {tab === "reporting" && (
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
          <div className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-4">
            <Summary
              label={isEn ? "Net P&L" : "P&L Bersih"}
              value={
                <MultiCurrencyKpi
                  byCurrency={reportingStats.netPnlByCurrency}
                  isPrivate={isPrivate}
                  showSign
                  valueClassName="text-xs sm:text-sm font-bold font-mono"
                />
              }
              tone="neutral"
            />

            <Summary
              label={isEn ? "Total Realized Profit" : "Total Cuan Bersih"}
              value={
                <MultiCurrencyKpi
                  byCurrency={reportingStats.gainByCurrency}
                  isPrivate={isPrivate}
                  prefix="+"
                  valueClassName="text-xs sm:text-sm font-bold font-mono text-success"
                />
              }
              tone="positive"
            />

            <Summary
              label={isEn ? "Total Cut Loss" : "Total Rugi Bersih"}
              value={
                <MultiCurrencyKpi
                  byCurrency={reportingStats.lossByCurrency}
                  isPrivate={isPrivate}
                  prefix="-"
                  valueClassName="text-xs sm:text-sm font-bold font-mono text-destructive"
                />
              }
              tone="negative"
            />

            <Summary
              label={isEn ? "Total Paid Fees" : "Total Biaya Terbayar"}
              value={
                <MultiCurrencyKpi
                  byCurrency={reportingStats.feesByCurrency}
                  isPrivate={isPrivate}
                  valueClassName="text-xs sm:text-sm font-bold font-mono"
                />
              }
              tone="neutral"
            />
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

          {/* Charts Row — stretch aja biar tinggi sama,
              whitespace di P&L dipindah ke atas, chart nempel bawah */}
          <div className="grid gap-3 sm:grid-cols-2">
            {/* Donut — Alokasi Portofolio */}
            <div className="glass flex flex-col gap-3 rounded-2xl p-4">
              <h3 className="text-xs font-black uppercase tracking-wider text-foreground">
                {isEn ? "Portfolio Allocation" : "Alokasi Portofolio"}
                <span className="ml-1 font-semibold text-foreground-secondary">({effectiveDisplayCurrency})</span>
              </h3>
              {allocationData.length > 0 ? (
                <>
                  <ViewportAnimation
                    className="w-full"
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
                  <div className="flex flex-col gap-1.5">
                    {allocationData.map((d) => (
                      <div
                        key={d.key}
                        className="flex items-center justify-between gap-2"
                      >
                        <div className="flex items-center gap-1.5">
                          <div
                            className="h-2.5 w-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: d.color }}
                          />
                          <span className="text-xs text-foreground-secondary">
                            {d.name}
                          </span>
                        </div>
                        <span className="font-mono text-xs font-bold text-foreground">
                          {totalPortfolioValue > 0
                            ? `${Math.round((d.value / totalPortfolioValue) * 100)}%`
                            : "—"}
                        </span>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <p className="text-center text-xs text-foreground-secondary py-8">—</p>
              )}
            </div>

            {/* Bar Chart — P&L per Aset */}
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
                  height={Math.max(80, pnlBarData.length * 36 + 32)}
                >
                  <BarChart
                    data={pnlBarData}
                    layout="vertical"
                    margin={{ top: 0, right: 16, left: 8, bottom: 0 }}
                    barCategoryGap="25%"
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
                      width={56}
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
                  {isEn ? "No closed trades yet" : "Belum ada transaksi jual"}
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

          {/* Line Chart — Kumulatif P&L */}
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
              <ResponsiveContainer width="100%" height={200}>
                <LineChart
                  data={cumulativePnlData}
                  margin={{ top: 4, right: 16, left: 8, bottom: 0 }}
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
                      new Date(d).toLocaleDateString(isEn ? "en-US" : "id-ID", {
                        day: "numeric",
                        month: "short",
                      })
                    }
                  />
                  <YAxis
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
                            {new Date(String(label ?? "")).toLocaleDateString(
                              isEn ? "en-US" : "id-ID",
                              { day: "numeric", month: "long", year: "numeric" },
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
                  ? "Asset Breakdown: Profit & Loss Tracker"
                  : "Rincian Per Aset: Pantau Untung & Rugi"}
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
                                  ? "bg-success-muted text-success border border-success/20"
                                  : asset.netPnl < 0
                                    ? "bg-destructive-muted text-destructive border border-destructive/20"
                                    : "bg-surface-muted text-foreground-secondary",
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
                                  : isEn
                                    ? "BREAK EVEN"
                                    : "IMPAS"}
                            </span>
                          </div>
                          <p className="truncate text-[10px] text-foreground-secondary">
                            {asset.tradesCount} {isEn ? "sales" : "penjualan"} ·{" "}
                            {asset.winCount} {isEn ? "wins" : "cuan"}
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
                      {new Date(detail.date).toLocaleDateString(
                        isEn ? "en-US" : "id-ID",
                        { day: "numeric", month: "short", year: "numeric" },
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
      )}

      {/* MODAL BUY / SELL / EDIT */}
      <Modal
        isOpen={modal !== null}
        onClose={closeModal}
        mobileSheet={modal === "buy" || modal === "sell"}
        title={
          isReviewingTrade && modal !== "edit"
            ? `${i18n.reviewTradeTitle} · ${modal === "buy" ? i18n.buy : i18n.sell}`
            : modal === "edit"
              ? assetKind === "crypto"
                ? `${i18n.editCryptoTrade || "Edit Kripto"} · ${editTradeType === "buy" ? i18n.buy : i18n.sell}`
                : assetKind === "etf"
                  ? `${i18n.etf.editTitle} · ${editTradeType === "buy" ? i18n.buy : i18n.sell}`
                  : `${i18n.modalEditTradeTitle} · ${editTradeType === "buy" ? i18n.buy : i18n.sell}`
              : modal === "buy"
                ? assetKind === "stock"
                  ? i18n.modalBuyTitle
                  : assetKind === "etf"
                    ? i18n.etf.buyTitle
                    : cryptoI18n.buyTitle
                : assetKind === "stock"
                  ? i18n.modalSellTitle
                  : assetKind === "etf"
                    ? i18n.etf.sellTitle
                    : cryptoI18n.sellTitle
        }
        description={
          isReviewingTrade && modal !== "edit"
            ? i18n.reviewTradeDescription
            : undefined
        }
      >
        <form onSubmit={submitTransaction} className="flex flex-col gap-3.5">
          {isReviewingTrade && modal !== "edit" ? (
            <div
              aria-live="polite"
              className="glass-soft animate-in fade-in duration-150 rounded-2xl p-4"
            >
              <div className="flex items-center gap-3">
                <span
                  className={cn(
                    "flex h-10 w-10 shrink-0 items-center justify-center rounded-xl",
                    modal === "buy"
                      ? "bg-success-muted text-success"
                      : "bg-info-muted text-info",
                  )}
                >
                  {modal === "buy" ? (
                    <ArrowDownRight className="h-5 w-5" />
                  ) : (
                    <ArrowUpRight className="h-5 w-5" />
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-black text-foreground">
                    {assetKind === "stock"
                      ? ticker
                      : symbol || i18n.etf.title}
                  </p>
                  <p className="text-xs text-foreground-secondary">
                    {assetKind === "stock"
                      ? i18n.stock
                      : assetKind === "etf"
                        ? i18n.etf.title
                        : i18n.cryptoAsset}
                  </p>
                </div>
                <span
                  className={cn(
                    "rounded-full px-2.5 py-1 text-xs font-bold",
                    modal === "buy"
                      ? "bg-success-muted text-success"
                      : "bg-info-muted text-info",
                  )}
                >
                  {modal === "buy" ? i18n.buy : i18n.sell}
                </span>
              </div>

              <dl className="mt-4 divide-y divide-border text-xs">
                <div className="flex items-center justify-between gap-3 py-2">
                  <dt className="text-foreground-secondary">
                    {i18n.accountFallback}
                  </dt>
                  <dd className="text-right font-semibold text-foreground">
                    {selectedAccount
                      ? `${selectedAccount.name} (${selectedAccount.currency})`
                      : "—"}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3 py-2">
                  <dt className="text-foreground-secondary">
                    {i18n.quantityLabel}
                  </dt>
                  <dd className="text-right font-semibold text-foreground">
                    {tradePreviewQuantityLabel}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3 py-2">
                  <dt className="text-foreground-secondary">
                    {i18n.tradeDateLabel}
                  </dt>
                  <dd className="font-semibold text-foreground">
                    {format(parseISO(date), isEn ? "MMM d, yyyy" : "d MMM yyyy")}
                  </dd>
                </div>
                {Number(price) > 0 && (
                  <div className="flex items-center justify-between gap-3 py-2">
                    <dt className="text-foreground-secondary">
                      {i18n.pricePerAsset} {symbol || ticker}
                    </dt>
                    <dd className="font-mono font-semibold text-foreground">
                      {maskCurrency(
                        formatCurrency(Number(price), formSettlementCurrency),
                        isPrivate,
                      )}
                    </dd>
                  </div>
                )}
                {notes.trim() && (
                  <div className="flex items-start justify-between gap-3 py-2">
                    <dt className="shrink-0 text-foreground-secondary">
                      {i18n.notesLabel}
                    </dt>
                    <dd className="break-words text-right font-semibold text-foreground">
                      {notes.trim()}
                    </dd>
                  </div>
                )}
                <div className="flex items-center justify-between gap-3 py-2">
                  <dt className="text-foreground-secondary">
                    {assetKind === "stock"
                      ? modal === "buy"
                        ? i18n.netBuyAmountLabel
                        : i18n.netSellAmountLabel
                      : modal === "buy"
                        ? i18n.grossBuyAmount
                        : i18n.grossSaleProceeds}
                  </dt>
                  <dd className="font-mono font-semibold text-foreground">
                    {maskCurrency(
                      formatCurrency(
                        tradePreviewGrossAmount,
                        formSettlementCurrency,
                      ),
                      isPrivate,
                    )}
                  </dd>
                </div>
                {assetKind !== "stock" && (
                  <div className="flex items-center justify-between gap-3 py-2">
                    <dt className="text-foreground-secondary">
                      {cryptoI18n.fee}
                    </dt>
                    <dd className="font-mono font-semibold text-foreground">
                      {maskCurrency(
                        formatCurrency(
                          tradePreviewFeeAmount,
                          formSettlementCurrency,
                        ),
                        isPrivate,
                      )}
                    </dd>
                  </div>
                )}
                <div className="flex items-center justify-between gap-3 py-2">
                  <dt className="font-bold text-foreground">
                    {i18n.previewCashImpact}
                  </dt>
                  <dd className="font-mono font-black text-foreground">
                    {maskCurrency(
                      formatCurrency(
                        tradePreviewCashImpact,
                        formSettlementCurrency,
                      ),
                      isPrivate,
                    )}
                  </dd>
                </div>
                {selectedAccount && tradePreviewBalanceAfter !== null && (
                  <>
                    <div className="flex items-center justify-between gap-3 py-2">
                      <dt className="text-foreground-secondary">
                        {i18n.accountBalanceNow}
                      </dt>
                      <dd className="font-mono font-semibold text-foreground">
                        {maskCurrency(
                          formatCurrency(
                            Number(selectedAccount.current_balance || 0),
                            selectedAccount.currency,
                          ),
                          isPrivate,
                        )}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-3 py-2">
                      <dt className="font-bold text-foreground">
                        {i18n.accountBalanceAfter}
                      </dt>
                      <dd className="font-mono font-black text-foreground">
                        {maskCurrency(
                          formatCurrency(
                            tradePreviewBalanceAfter,
                            selectedAccount.currency,
                          ),
                          isPrivate,
                        )}
                      </dd>
                    </div>
                  </>
                )}
              </dl>

              {assetKind === "stock" && (
                <p className="mt-3 rounded-xl border border-warning/20 bg-warning-muted p-2.5 text-[11px] text-warning">
                  {i18n.stampDutyMayApply}
                </p>
              )}
              {modal === "sell" &&
                assetKind !== "stock" &&
                tradePreviewFeeAmount > tradePreviewGrossAmount && (
                  <p className="mt-3 rounded-xl border border-destructive/20 bg-destructive-muted p-2.5 text-[11px] text-destructive">
                    {i18n.feeExceedsProceeds}
                  </p>
                )}
            </div>
          ) : (
            <>
          {modal !== "edit" && !selectedId && (
            <div className="glass-soft grid grid-cols-3 gap-2 rounded-xl p-1.5">
              <button
                type="button"
                onClick={() => handleKindSwitch("stock")}
                className={cn(
                  "min-h-9 rounded-lg px-3 py-2 text-xs font-bold transition-all",
                  assetKind === "stock"
                    ? "glass text-foreground"
                    : "text-foreground-secondary",
                )}
              >
                {i18n.stock}
              </button>
              <button
                type="button"
                onClick={() => handleKindSwitch("crypto")}
                className={cn(
                  "min-h-9 rounded-lg px-3 py-2 text-xs font-bold transition-all",
                  assetKind === "crypto"
                    ? "glass text-foreground"
                    : "text-foreground-secondary",
                )}
              >
                {i18n.cryptoAsset}
              </button>
              <button
                type="button"
                onClick={() => handleKindSwitch("etf")}
                className={cn(
                  "min-h-9 rounded-lg px-3 py-2 text-xs font-bold transition-all",
                  assetKind === "etf"
                    ? "glass text-foreground"
                    : "text-foreground-secondary",
                )}
              >
                {i18n.etf.title}
              </button>
            </div>
          )}

          {modal === "buy" && selectedId && (
            <div className="rounded-xl bg-success-muted border border-success/20 p-2.5 text-[11px] font-bold text-success">
              {assetKind === "stock" ? ticker || i18n.stock : symbol || "BTC"} ·{" "}
              {i18n.addPosition}
            </div>
          )}

          <Select
            value={accountId ?? undefined}
            onValueChange={handleAccountChange}
          >
            <SelectTrigger>
              <SelectValue placeholder={i18n.accountFallback} />
            </SelectTrigger>
            <SelectContent>
              {investmentAccounts.map((account) => (
                <SelectItem key={account.id} value={account.id}>
                  <span className="flex min-w-0 flex-col items-start gap-0.5">
                    <span className="max-w-full truncate">
                      {account.name} <span className="text-foreground-secondary">({account.currency})</span>
                    </span>
                    <MoneyValue
                      amount={Number(account.current_balance)}
                      currency={account.currency}
                      className="max-w-full truncate text-[10px] text-foreground-secondary block"
                    />
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
 

          {assetKind === "stock" ? (
            <>
              {selectedId ? (
                <div className="glass-soft rounded-xl px-3 py-2 text-xs font-bold">
                  {ticker}
                </div>
              ) : (
                <Input
                  label={i18n.tickerLabel}
                  value={ticker}
                  onChange={(event) =>
                    setTicker(event.target.value.toUpperCase())
                  }
                  placeholder={i18n.tickerPlaceholder}
                  required
                />
              )}
              <Input
                label={i18n.lotsLabel}
                type="number"
                step="any"
                numberMode="decimal"
                numberThousandsShortcuts={false}
                numberDecimalScale={2}
                min="0.01"
                max={
                  modal === "sell" && selectedStock
                    ? String(
                        Number(selectedStock.lots) ||
                          Number(selectedStock.total_shares) / 100,
                      )
                    : undefined
                }
                value={lots}
                onChange={(event) => {
                  const nextLots = event.target.value;
                  setLots(nextLots);
                  const l = Number(nextLots) || 0;
                  const p = Number(price) || 0;
                  if ((modal === "sell" || (modal === "edit" && editTradeType === "sell")) && l > 0 && p > 0) {
                    setAmount(String(Math.round(l * 100 * p)));
                  } else if ((modal === "sell" || (modal === "edit" && editTradeType === "sell")) && (!nextLots || !price)) {
                    setAmount("");
                  }
                }}
                required
              />
              {modal === "buy" ||
              (modal === "edit" && editTradeType === "buy") ? (
                <Input
                  label={`${i18n.netBuyAmountLabel} (${formSettlementCurrency})`}
                  type="number"
                  numberMode="currency"
                  currency={formSettlementCurrency}
                  value={amount}
                  onChange={(event) => setAmount(event.target.value)}
                  required
                />
              ) : modal === "sell" ||
                (modal === "edit" && editTradeType === "sell") ? (
                <>
                  <Input
                    label={`${isEn ? "Sell price per share" : "Harga jual per lembar"} (${formSettlementCurrency})`}
                    type="number"
                    step="any"
                    numberMode="currency"
                    currency={formSettlementCurrency}
                    min="0.01"
                    value={price}
                    onChange={(event) => {
                      const nextPrice = event.target.value;
                      setPrice(nextPrice);
                      const l = Number(lots) || 0;
                      const p = Number(nextPrice) || 0;
                      if (l > 0 && p > 0) {
                        setAmount(String(Math.round(l * 100 * p)));
                      } else if (!nextPrice || !lots) {
                        setAmount("");
                      }
                    }}
                    required
                  />
                  <Input
                    label={`${isEn ? "Gross sale proceeds" : "Hasil jual bruto"} (${formSettlementCurrency})`}
                    type="number"
                    step="1"
                    numberMode="currency"
                    currency={formSettlementCurrency}
                    min="0"
                    value={amount}
                    onChange={(event) => setAmount(event.target.value)}
                    placeholder={stockSellGrossAmount > 0 ? String(stockSellGrossAmount) : "0"}
                    required
                  />
                </>
              ) : null}
              {modal === "buy" &&
                formSettlementCurrency === "IDR" &&
                Number(amount) > 10_000_000 && (
                  <p className="rounded-xl bg-warning-muted border border-warning/20 p-3 text-xs text-warning">
                    {i18n.stampDutyNotice}
                  </p>
                )}
            </>
          ) : (
            <>
              {selectedId ? (
                <div className="glass-soft rounded-xl px-3 py-2 text-xs font-bold">
                  {symbol}
                </div>
              ) : (
                <Input
                  label={assetKind === "etf" ? i18n.etf.ticker : cryptoI18n.symbol}
                  value={symbol}
                  onChange={(event) =>
                    setSymbol(event.target.value.toUpperCase())
                  }
                  placeholder={assetKind === "etf" ? i18n.etf.tickerPlaceholder : undefined}
                  required
                />
              )}

              {/* CLEAN HORIZONTAL SLIDER WITH GREY BACKGROUND, 25% DOTS, AND FLOATING TOOLTIP */}
              {(modal === "buy" || modal === "sell") && (
                <PercentageSlider
                  value={cryptoPercent}
                  disabled={
                    modal === "buy"
                      ? Number(selectedAccount?.current_balance || 0) <= 0
                      : Number(
                          (assetKind === "etf" ? selectedEtf : selectedCrypto)
                            ?.quantity || 0,
                        ) <= 0
                  }
                  hint={
                    modal === "buy"
                      ? isEn
                        ? "Account balance is empty"
                        : "Saldo akun kosong"
                      : isEn
                        ? "No asset available"
                        : "Tidak ada aset"
                  }
                  onChange={(val) => {
                    if (modal === "buy") {
                      handleCryptoBuyPercentChange(val);
                    } else {
                      handleCryptoSellPercentChange(val);
                    }
                  }}
                />
              )}

              {modal === "buy" ||
              (modal === "edit" && editTradeType === "buy") ? (
                <>
                  <Input
                    label={`${isEn ? "Price per" : "Harga per"} ${symbol || "asset"} (${isEn ? "buy" : "beli"}, ${formSettlementCurrency})`}
                    type="number"
                    step="any"
                    numberMode="currency"
                    currency={formSettlementCurrency}
                    min="0.01"
                    value={price}
                    onChange={(event) => {
                      const nextPrice = event.target.value;
                      setPrice(nextPrice);
                      const nextQuantity =
                        Number(amount) > 0 && Number(nextPrice) > 0
                          ? Math.round(
                              (Number(amount) / Number(nextPrice)) * 100_000_000,
                            ) / 100_000_000
                          : 0;
                      if (nextQuantity > 0) {
                        setQuantity(nextQuantity.toFixed(8));
                      }
                    }}
                    required
                  />
                  <Input
                    label={`${isEn ? "Actual settled buy amount" : "Nominal aktual yang tersettle"} (${formSettlementCurrency})`}
                    type="number"
                    step="1"
                    numberMode="currency"
                    currency={formSettlementCurrency}
                    value={amount}
                    onChange={(event) => {
                      const nextAmount = event.target.value;
                      setAmount(nextAmount);
                      const bal = Number(selectedAccount?.current_balance || 0);
                      if (bal > 0) {
                        setCryptoPercent(
                          Math.min(
                            100,
                            Math.max(
                              0,
                              Math.round(
                                (Number(event.target.value) / bal) * 100,
                              ),
                            ),
                          ),
                        );
                      }
                      const nextQuantity =
                        Number(nextAmount) > 0 && Number(price) > 0
                          ? Math.round(
                              (Number(nextAmount) / Number(price)) * 100_000_000,
                            ) / 100_000_000
                          : 0;
                      if (nextQuantity > 0) {
                        setQuantity(nextQuantity.toFixed(8));
                      }
                    }}
                    required
                  />
                  <Input
                    label={`${isEn ? "Order requested amount (optional)" : "Nominal order yang diminta (opsional)"} (${formSettlementCurrency})`}
                    type="number"
                    step="1"
                    numberMode="currency"
                    currency={formSettlementCurrency}
                    min="1"
                    value={requestedAmount}
                    onChange={(event) =>
                      setRequestedAmount(event.target.value)
                    }
                    placeholder={amount || "0"}
                  />
                  <Input
                    label={
                      isEn
                        ? `${symbol} quantity`
                        : `Jumlah ${symbol}`
                    }
                    type="number"
                    step="any"
                    numberMode="decimal"
                    numberThousandsShortcuts={false}
                    numberDecimalScale={8}
                    min="0.00000001"
                    value={quantity}
                    onChange={(event) => setQuantity(event.target.value)}
                    placeholder={
                      estimatedCryptoQuantity > 0
                        ? estimatedCryptoQuantity.toFixed(8)
                        : undefined
                    }
                    required
                  />
                </>
              ) : (
                <Input
                  label={
                    assetKind === "etf"
                      ? `${i18n.etf.sellQuantity} (${symbol})`
                      : `${cryptoI18n.quantity} (${symbol})`
                  }
                  type="number"
                  step="any"
                  numberMode="decimal"
                  numberDecimalScale={8}
                  numberThousandsShortcuts={false}
                  min="0.00000001"
                  max={
                    modal === "sell"
                      ? String(
                          Number(
                            (assetKind === "etf" ? selectedEtf : selectedCrypto)
                              ?.quantity || 0,
                          ) || undefined,
                        )
                      : undefined
                  }
                  value={quantity}
                  onChange={(event) => {
                    setQuantity(event.target.value);
                    const q = Number(event.target.value) || 0;
                    const p = Number(price) || 0;
                    if (q > 0 && p > 0) {
                      setAmount(String(Math.round(q * p)));
                    } else if (!event.target.value || !price) {
                      setAmount("");
                    }
                    const holding =
                      assetKind === "etf" ? selectedEtf : selectedCrypto;
                    if (holding) {
                      const maxQty = Number(holding.quantity || 0);
                      if (maxQty > 0) {
                        setCryptoPercent(
                          Math.min(
                            100,
                            Math.max(
                              0,
                              Math.round(
                                (Number(event.target.value) / maxQty) * 100,
                              ),
                            ),
                          ),
                        );
                      }
                    }
                  }}
                  required
                />
              )}

              {!(modal === "buy" ||
                (modal === "edit" && editTradeType === "buy")) && (
                <Input
                  label={`${isEn ? "Price per" : "Harga per"} ${symbol || "asset"} (${isEn ? "sell" : "jual"}, ${formSettlementCurrency})`}
                  type="number"
                  step="any"
                  numberMode="currency"
                  currency={formSettlementCurrency}
                  min="0.01"
                  value={price}
                  onChange={(event) => {
                    const nextPrice = event.target.value;
                    setPrice(nextPrice);
                    const q = Number(quantity) || 0;
                    const p = Number(nextPrice) || 0;
                    if (q > 0 && p > 0) {
                      setAmount(String(Math.round(q * p)));
                    } else if (!nextPrice || !quantity) {
                      setAmount("");
                    }
                  }}
                  required
                />
              )}

              {modal !== "buy" &&
              !(modal === "edit" && editTradeType === "buy") && (
                <Input
                  label={`${isEn ? "Gross sale proceeds" : "Hasil jual bruto"} (${formSettlementCurrency})`}
                  type="number"
                  step="1"
                  numberMode="currency"
                  currency={formSettlementCurrency}
                  min="0"
                  value={amount}
                  onChange={(event) => setAmount(event.target.value)}
                  placeholder={cryptoSellGrossAmount > 0 ? String(cryptoSellGrossAmount) : "0"}
                  required
                />
              )}

              <Input
                label={`${cryptoI18n.fee} (${formSettlementCurrency})`}
                type="number"
                step="any"
                numberMode="currency"
                currency={formSettlementCurrency}
                min="0"
                value={fee}
                onChange={(event) => {
                  const nextFee = event.target.value;
                  setFee(nextFee);
                  if (
                    modal === "buy" &&
                    cryptoPercent === 100 &&
                    selectedAccount
                  ) {
                    const targetAmount = Math.max(
                      0,
                      Math.floor(
                        Number(selectedAccount.current_balance || 0) -
                          (Number(nextFee) || 0),
                      ),
                    );
                    setAmount(String(targetAmount));
                    if (Number(price) > 0 && targetAmount > 0) {
                      const targetQuantity =
                        Math.round(
                          (targetAmount / Number(price)) * 100_000_000,
                        ) / 100_000_000;
                      setQuantity(targetQuantity.toFixed(8));
                    }
                  }
                }}
                placeholder="0"
              />
            </>
          )}

          <div className="flex flex-col gap-1.5">
            <label className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
              {i18n.tradeDateLabel}
            </label>
            <DatePicker value={date} onChange={setDate} clearable={false} />
          </div>

          <Input
            label={i18n.notesLabel}
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            placeholder={i18n.notesPlaceholder}
          />
            </>
          )}
          <div className="flex gap-2">
            {isReviewingTrade && modal !== "edit" && (
              <Button
                type="button"
                variant="outline"
                onClick={() => setIsReviewingTrade(false)}
                disabled={busy}
                className="min-h-11 flex-1"
              >
                {i18n.backToEdit}
              </Button>
            )}
            <Button
              type="submit"
              disabled={busy}
              className={cn("min-h-11", isReviewingTrade && "flex-1")}
            >
            {busy
              ? i18n.saving
              : modal === "edit"
                ? i18n.updateTradeBtn
                : isReviewingTrade
                  ? `${i18n.confirmTrade} ${modal === "buy" ? i18n.buy : i18n.sell}`
                  : i18n.reviewTradeTitle}
            </Button>
          </div>
        </form>
      </Modal>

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

/**
 * Clean Horizontal Slider powered by Radix UI with 25% Interval Dots and Thumb-locked Floating Tooltip
 */
function PercentageSlider({
  value,
  onChange,
  disabled = false,
  hint,
}: {
  value: number;
  onChange: (val: number) => void;
  disabled?: boolean;
  hint?: string;
}) {
  const dots = [0, 25, 50, 75, 100];
  const safeValue = Math.min(100, Math.max(0, value));

  return (
    <div
      className={cn(
        "w-full pt-6 pb-1",
        disabled && "opacity-40 pointer-events-none",
      )}
    >
      <div className="relative w-full">
        {/* Floating tooltip above thumb */}
        <div
          className="pointer-events-none absolute -top-7 whitespace-nowrap rounded-md bg-surface-inverse px-1.5 py-0.5 font-mono text-[10px] font-black text-foreground-inverse shadow-xs"
          style={{
            left: `${safeValue}%`,
            transform: `translateX(${safeValue === 0 ? "0%" : safeValue === 100 ? "-100%" : "-50%"})`,
          }}
        >
          {safeValue}%
        </div>

        {/* Track background */}
        <div className="relative h-1.5 w-full rounded-full bg-border">
          {/* Filled range */}
          <div
            className="absolute h-full rounded-full bg-success"
            style={{ width: `${safeValue}%` }}
          />
        </div>

        {/* Dot markers (decorative, clickable) */}
        {dots.map((dot) => (
          <button
            key={dot}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onChange(dot);
            }}
            className={cn(
              "absolute top-0 -translate-y-1/4 h-2.5 w-2.5 rounded-full border-2 transition-all cursor-pointer z-10",
              safeValue >= dot
                ? "border-success bg-surface"
                : "glass-soft",
            )}
            style={{
              left: `calc(${dot}% - ${dot === 0 ? "0px" : dot === 100 ? "10px" : "5px"})`,
            }}
            title={`${dot}%`}
          />
        ))}

        {/* Native range input — sits on top, invisible, handles drag */}
        <input
          type="range"
          min={0}
          max={100}
          step={1}
          value={safeValue}
          onChange={(e) => onChange(Number(e.target.value))}
          className="absolute inset-0 w-full opacity-0 cursor-grab active:cursor-grabbing z-20 h-full"
          style={{ margin: 0 }}
        />

        <div
          className="absolute top-0 -translate-y-1/4 z-10 h-4 w-4 rounded-full border-2 border-surface bg-success shadow-md pointer-events-none"
          style={{
            left: `calc(${safeValue}% - ${safeValue === 0 ? "0px" : safeValue === 100 ? "16px" : "8px"})`,
          }}
        />
      </div>

      {/* Label row */}
      <div className="relative mt-2 h-4 text-[9px] font-bold text-foreground-secondary">
        {disabled && hint ? (
          <span className="italic">{hint}</span>
        ) : (
          dots.map((dot) => (
            <button
              key={dot}
              type="button"
              onClick={() => onChange(dot)}
              className="absolute cursor-pointer transition-colors hover:text-foreground"
              style={{
                left: `${dot}%`,
                transform: `translateX(${dot === 0 ? "0%" : dot === 100 ? "-100%" : "-50%"})`,
              }}
            >
              {dot}%
            </button>
          ))
        )}
      </div>
    </div>
  );
}

function formatCryptoQuantity(value: number | string): string {
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue)) return "—";
  return numericValue.toFixed(8).replace(/\.?0+$/, "");
}

function Summary({
  label,
  value,
  tone = "neutral",
}: {
  label: string;
  value: React.ReactNode;
  tone?: "neutral" | "positive" | "negative";
}) {
  return (
    <div className="glass min-w-0 overflow-hidden rounded-2xl p-3 sm:p-4">
      <p className="truncate text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
        {label}
      </p>
      <div
        className={cn(
          "mt-1 truncate font-mono text-xs font-black leading-tight tabular-nums sm:text-base",
          tone === "positive"
            ? "text-success"
            : tone === "negative"
              ? "text-destructive"
              : "text-foreground",
        )}
      >
        {value}
      </div>
    </div>
  );
}

function EtfCard({
  holding,
  quote,
  marketValue: marketVal,
  costIdr,
  rates,
  isRefreshing,
  onBuy,
  onSell,
}: {
  holding: EnrichedEtfHolding;
  quote?: { price: number; currency: string; fetchedAt: string };
  marketValue?: number | null;
  costIdr: number | null;
  rates?: ForexRatesMap;
  isRefreshing?: boolean;
  onBuy: () => void;
  onSell: () => void;
}) {
  const { t, language } = useLanguage();
  const i18n = t.investments;
  const isEn = language === "en";
  const displayCurrency = usePreferredCurrency();
  const settlementCurrency = holding.currency || holding.account?.currency || "IDR";
  const cost = Number(holding.total_cost) || 0;
  const pnlIdr = marketVal != null && costIdr !== null ? marketVal - costIdr : null;
  const pnlPct = costIdr !== null && costIdr > 0 && pnlIdr !== null ? (pnlIdr / costIdr) * 100 : null;
  // Replace legacy convertAmount->0 with convertAmountSafe.
  // null = FX rate missing -> render rateUnavailable instead of silent-0.
  const marketNative = marketVal != null ? convertAmountSafe(marketVal, "IDR", settlementCurrency, rates) : null;
  const pnlNative = pnlIdr !== null ? convertAmountSafe(pnlIdr, "IDR", settlementCurrency, rates) : null;
  const rateUnavailableLabel = isEn ? "Rate unavailable" : "Kurs tidak tersedia";
  const marketDate = quote?.fetchedAt
    ? new Date(quote.fetchedAt).toLocaleString(isEn ? "en-US" : "id-ID", {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
        hour12: isEn,
      })
    : "";
  return (
    <div className="overflow-hidden glass rounded-2xl">
      <div className="flex items-center justify-between gap-3 px-4 py-3.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <AssetLogo kind="etf" symbol={holding.ticker} />
          <div className="min-w-0">
            <p className="font-black text-sm text-foreground">{holding.ticker}</p>
            <p className="truncate text-[10px] text-foreground-secondary">{isEn ? "US ETF" : "ETF AS"}</p>
          </div>
        </div>
        <div className="flex min-w-0 max-w-[58%] flex-col items-end gap-0.5 text-right">
          <span className="glass-soft max-w-full truncate rounded-full px-2 py-0.5 text-[10px] font-semibold text-foreground-secondary">{holding.account?.name || "Broker"} ({settlementCurrency})</span>
          {marketNative != null ? (
            <>
              <MoneyWithConversion
                amount={marketNative}
                currency={settlementCurrency}
                displayCurrency={displayCurrency}
                rates={rates}
                className="items-end text-right"
                amountClassName="text-sm font-black text-foreground"
                approxClassName="text-[10px]"
              />
              {pnlPct !== null ? (
                <span className={cn("font-mono text-[10px] font-bold", pnlIdr !== null && pnlIdr >= 0 ? "text-success" : "text-destructive")}>
                  {pnlPct >= 0 ? "+" : ""}{pnlPct.toFixed(2)}%
                </span>
              ) : (
                <span className="text-[10px] text-foreground-secondary">{rateUnavailableLabel}</span>
              )}
            </>
          ) : marketVal !== undefined ? (
            <span className="text-[10px] text-foreground-secondary font-normal">{rateUnavailableLabel}</span>
          ) : null}
        </div>
      </div>
      <div className="flex flex-col divide-y divide-secondary px-4 py-1">
        <div className="flex items-center justify-between gap-3 py-2">
          <span className="text-xs text-foreground-secondary">{i18n.quantityLabel}</span>
          <span className="font-mono text-xs font-bold tnum">{holding.quantity} shares</span>
        </div>
        <div className="flex items-center justify-between gap-3 py-2">
          <span className="text-xs text-foreground-secondary">{i18n.capitalLabel}</span>
          <MoneyWithConversion
            amount={cost}
            currency={settlementCurrency}
            displayCurrency={displayCurrency}
            rates={rates}
            className="items-end text-right"
            amountClassName="text-xs font-bold"
            approxClassName="text-[10px]"
          />
        </div>
        <div className="flex items-center justify-between gap-3 py-2">
          <span className="text-xs text-foreground-secondary">{isEn ? "Avg Price / Share" : "Harga Rata-rata / Unit"}</span>
          {Number(holding.avg_buy_price) > 0 ? (
            <MoneyWithConversion
              amount={Number(holding.avg_buy_price)}
              currency={settlementCurrency}
              displayCurrency={displayCurrency}
              rates={rates}
              className="items-end text-right"
              amountClassName="text-xs font-bold"
              approxClassName="text-[10px]"
            />
          ) : (
            <span className="font-mono text-xs font-bold tnum">—</span>
          )}
        </div>
        {pnlNative != null && (
          <div className="flex items-center justify-between gap-3 py-2">
            <span className="text-xs text-foreground-secondary">{isEn ? "Unrealized P&L" : "P&L Belum Realisasi"}</span>
            <MoneyWithConversion
              amount={pnlNative}
              currency={settlementCurrency}
              displayCurrency={displayCurrency}
              rates={rates}
              showSign
              className="items-end text-right"
              amountClassName={cn("text-xs font-bold", pnlIdr !== null && pnlIdr >= 0 ? "text-success" : "text-destructive")}
              approxClassName="text-[10px]"
            />
          </div>
        )}
        {(isRefreshing || quote) && (
          <div className="flex items-center justify-between gap-3 py-2">
            <span className="text-xs text-foreground-secondary">
              {isEn ? "Market price" : "Harga pasar"}
              {!isRefreshing && marketDate ? ` · ${marketDate}` : ""}
            </span>
            {isRefreshing ? (
              <span className="inline-block h-3.5 w-20 animate-pulse rounded bg-surface-muted" />
            ) : (
              quote && (
                <MoneyWithConversion
                  amount={quote.price}
                  currency={quote.currency}
                  displayCurrency={displayCurrency}
                  rates={rates}
                  className="items-end text-right"
                  amountClassName="text-xs font-bold"
                  approxClassName="text-[10px]"
                />
              )
            )}
          </div>
        )}
      </div>
      <div className="px-4 pb-4">
        <AssetActions onBuy={onBuy} onSell={onSell} />
      </div>
    </div>
  );
}

function StockCard({
  holding,
  quote,
  marketValue: marketVal,
  costIdr,
  rates,
  isRefreshing,
  onBuy,
  onSell,
}: {
  holding: EnrichedStockHolding;
  quote?: { price: number; currency: string; fetchedAt: string };
  marketValue?: number | null;
  costIdr: number | null;
  rates?: ForexRatesMap;
  isRefreshing?: boolean;
  onBuy: () => void;
  onSell: () => void;
}) {
  const { t, language } = useLanguage();
  const i18n = t.investments;
  const isEn = language === "en";
  const displayCurrency = usePreferredCurrency();
  const settlementCurrency = holding.currency || holding.account?.currency || "IDR";
  const lots = Number(holding.lots) || Number(holding.total_shares) / 100;
  const cost = Number(holding.total_cost) || 0;
  const pnlIdr = marketVal != null && costIdr !== null ? marketVal - costIdr : null;
  const pnlPct = costIdr !== null && costIdr > 0 && pnlIdr !== null ? (pnlIdr / costIdr) * 100 : null;
  const marketNative = marketVal != null ? convertAmountSafe(marketVal, "IDR", settlementCurrency, rates) : null;
  const pnlNative = pnlIdr !== null ? convertAmountSafe(pnlIdr, "IDR", settlementCurrency, rates) : null;
  const rateUnavailableLabel = isEn ? "Rate unavailable" : "Kurs tidak tersedia";
  const marketDate = quote?.fetchedAt
    ? new Date(quote.fetchedAt).toLocaleString(isEn ? "en-US" : "id-ID", {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
        hour12: isEn,
      })
    : "";

  return (
    <div className="overflow-hidden glass rounded-2xl">
      <div className="flex items-center justify-between gap-3 px-4 py-3.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <AssetLogo kind="stock" symbol={holding.ticker} />
          <div className="min-w-0">
            <p className="font-black text-sm text-foreground">{holding.ticker}</p>
            <p className="truncate text-[10px] text-foreground-secondary">{isEn ? "IDX Stocks" : "Saham IDX"}</p>
          </div>
        </div>
        <div className="flex min-w-0 max-w-[58%] flex-col items-end gap-0.5 text-right">
          <span className="glass-soft max-w-full truncate rounded-full px-2 py-0.5 text-[10px] font-semibold text-foreground-secondary">{holding.account?.name || "RDN"} ({settlementCurrency})</span>
          {isRefreshing ? (
            <div className="flex flex-col items-end gap-1">
              <span className="inline-block h-4 w-24 animate-pulse rounded bg-surface-muted" />
              <span className="inline-block h-3 w-14 animate-pulse rounded bg-surface-subtle" />
            </div>
          ) : (
            marketNative != null && (
              <>
                <MoneyWithConversion
                  amount={marketNative}
                  currency={settlementCurrency}
                  displayCurrency={displayCurrency}
                  rates={rates}
                  className="items-end text-right"
                  amountClassName="text-sm font-black text-foreground"
                  approxClassName="text-[10px]"
                />
                {pnlPct !== null ? (
                  <span className={cn("font-mono text-[10px] font-bold", pnlIdr !== null && pnlIdr >= 0 ? "text-success" : "text-destructive")}>
                    {pnlPct >= 0 ? "+" : ""}{pnlPct.toFixed(2)}%
                  </span>
                ) : (
                  <span className="text-[10px] text-foreground-secondary">{rateUnavailableLabel}</span>
                )}
              </>
            )
          )}
        </div>
      </div>
      <div className="flex flex-col divide-y divide-secondary px-4 py-1">
        <div className="flex items-center justify-between gap-3 py-2">
          <span className="text-xs text-foreground-secondary">{i18n.quantityLabel}</span>
          <span className="font-mono text-xs font-bold tnum">{lots} lot</span>
        </div>
        <div className="flex items-center justify-between gap-3 py-2">
          <span className="text-xs text-foreground-secondary">{i18n.capitalLabel}</span>
          <MoneyWithConversion
            amount={cost}
            currency={settlementCurrency}
            displayCurrency={displayCurrency}
            rates={rates}
            className="items-end text-right"
            amountClassName="text-xs font-bold"
            approxClassName="text-[10px]"
          />
        </div>
        <div className="flex items-center justify-between gap-3 py-2">
          <span className="text-xs text-foreground-secondary">{isEn ? "Avg Price / Share" : "Harga Rata-rata / Lembar"}</span>
          {Number(holding.avg_buy_price) > 0 ? (
            <MoneyWithConversion
              amount={Number(holding.avg_buy_price)}
              currency={settlementCurrency}
              displayCurrency={displayCurrency}
              rates={rates}
              className="items-end text-right"
              amountClassName="text-xs font-bold"
              approxClassName="text-[10px]"
            />
          ) : (
            <span className="font-mono text-xs font-bold tnum">—</span>
          )}
        </div>
        {pnlNative != null && (
          <div className="flex items-center justify-between gap-3 py-2">
            <span className="text-xs text-foreground-secondary">{isEn ? "Unrealized P&L" : "P&L Belum Realisasi"}</span>
            <MoneyWithConversion
              amount={pnlNative}
              currency={settlementCurrency}
              displayCurrency={displayCurrency}
              rates={rates}
              showSign
              className="items-end text-right"
              amountClassName={cn("text-xs font-bold", pnlIdr !== null && pnlIdr >= 0 ? "text-success" : "text-destructive")}
              approxClassName="text-[10px]"
            />
          </div>
        )}
        {(isRefreshing || quote) && (
          <div className="flex items-center justify-between gap-3 py-2">
            <span className="text-xs text-foreground-secondary">
              {isEn ? "Market price" : "Harga pasar"}
              {!isRefreshing && marketDate ? ` · ${marketDate}` : ""}
            </span>
            {isRefreshing ? (
              <span className="inline-block h-3.5 w-20 animate-pulse rounded bg-surface-muted" />
            ) : (
              quote && (
                <MoneyWithConversion
                  amount={quote.price}
                  currency={quote.currency}
                  displayCurrency={displayCurrency}
                  rates={rates}
                  className="items-end text-right"
                  amountClassName="text-xs font-bold"
                  approxClassName="text-[10px]"
                />
              )
            )}
          </div>
        )}
      </div>
      <div className="px-4 pb-4">
        <AssetActions onBuy={onBuy} onSell={onSell} />
      </div>
    </div>
  );
}
function CryptoCard({
  holding,
  quote,
  marketValue: marketVal,
  costIdr,
  rates,
  isRefreshing,
  onBuy,
  onSell,
}: {
  holding: EnrichedCryptoHolding;
  quote?: { price: number; currency: string; fetchedAt: string };
  marketValue?: number | null;
  costIdr: number | null;
  rates?: ForexRatesMap;
  isRefreshing?: boolean;
  onBuy: () => void;
  onSell: () => void;
}) {
  const { t, language } = useLanguage();
  const i18n = t.investments;
  const isEn = language === "en";
  const displayCurrency = usePreferredCurrency();
  const settlementCurrency = holding.price_currency || "IDR";
  const cost = Number(holding.cost_basis) || 0;
  const pnlIdr = marketVal != null && costIdr !== null ? marketVal - costIdr : null;
  const pnlPct = costIdr !== null && costIdr > 0 && pnlIdr !== null ? (pnlIdr / costIdr) * 100 : null;
  const marketNative = marketVal != null ? convertAmountSafe(marketVal, "IDR", settlementCurrency, rates) : null;
  const pnlNative = pnlIdr !== null ? convertAmountSafe(pnlIdr, "IDR", settlementCurrency, rates) : null;
  const rateUnavailableLabel = isEn ? "Rate unavailable" : "Kurs tidak tersedia";
  const marketDate = quote?.fetchedAt
    ? new Date(quote.fetchedAt).toLocaleString(isEn ? "en-US" : "id-ID", {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
        hour12: isEn,
      })
    : "";

  return (
    <div className="overflow-hidden glass rounded-2xl">
      <div className="flex items-center justify-between gap-3 px-4 py-3.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <AssetLogo kind="crypto" symbol={holding.symbol} />
          <div className="min-w-0">
            <p className="font-black text-sm text-foreground">{holding.symbol}</p>
            <p className="truncate text-[10px] text-foreground-secondary">{i18n.cryptoAsset}</p>
          </div>
        </div>
        <div className="flex min-w-0 max-w-[58%] flex-col items-end gap-0.5 text-right">
          <span className="glass-soft max-w-full truncate rounded-full px-2 py-0.5 text-[10px] font-semibold text-foreground-secondary">{holding.account?.name || i18n.accountFallback} ({settlementCurrency})</span>
          {isRefreshing ? (
            <div className="flex flex-col items-end gap-1">
              <span className="inline-block h-4 w-24 animate-pulse rounded bg-surface-muted" />
              <span className="inline-block h-3 w-14 animate-pulse rounded bg-surface-subtle" />
            </div>
          ) : (
            marketNative != null && (
              <>
                <MoneyWithConversion
                  amount={marketNative}
                  currency={settlementCurrency}
                  displayCurrency={displayCurrency}
                  rates={rates}
                  className="items-end text-right"
                  amountClassName="text-sm font-black text-foreground"
                  approxClassName="text-[10px]"
                />
                {pnlPct !== null ? (
                  <span className={cn("font-mono text-[10px] font-bold", pnlIdr !== null && pnlIdr >= 0 ? "text-success" : "text-destructive")}>
                    {pnlPct >= 0 ? "+" : ""}{pnlPct.toFixed(2)}%
                  </span>
                ) : (
                  <span className="text-[10px] text-foreground-secondary">{rateUnavailableLabel}</span>
                )}
              </>
            )
          )}
        </div>
      </div>
      <div className="flex flex-col divide-y divide-secondary px-4 py-1">
        <div className="flex items-center justify-between gap-3 py-2">
          <span className="text-xs text-foreground-secondary">{i18n.quantityLabel}</span>
          <span className="font-mono text-xs font-bold tnum break-all">{formatCryptoQuantity(holding.quantity)} {holding.symbol}</span>
        </div>
        <div className="flex items-center justify-between gap-3 py-2">
          <span className="text-xs text-foreground-secondary">{i18n.capitalLabel}</span>
          <MoneyWithConversion
            amount={cost}
            currency={settlementCurrency}
            displayCurrency={displayCurrency}
            rates={rates}
            className="items-end text-right"
            amountClassName="text-xs font-bold"
            approxClassName="text-[10px]"
          />
        </div>
        <div className="flex items-center justify-between gap-3 py-2">
          <span className="text-xs text-foreground-secondary">{isEn ? `Avg Buy Price / ${holding.symbol}` : `Harga Rata-rata / ${holding.symbol}`}</span>
          {Number(holding.average_buy_price) > 0 ? (
            <MoneyWithConversion
              amount={Number(holding.average_buy_price)}
              currency={settlementCurrency}
              displayCurrency={displayCurrency}
              rates={rates}
              className="items-end text-right"
              amountClassName="text-xs font-bold"
              approxClassName="text-[10px]"
            />
          ) : (
            <span className="font-mono text-xs font-bold tnum">—</span>
          )}
        </div>
        {pnlNative != null && (
          <div className="flex items-center justify-between gap-3 py-2">
            <span className="text-xs text-foreground-secondary">{isEn ? "Unrealized P&L" : "P&L Belum Realisasi"}</span>
            <MoneyWithConversion
              amount={pnlNative}
              currency={settlementCurrency}
              displayCurrency={displayCurrency}
              rates={rates}
              showSign
              className="items-end text-right"
              amountClassName={cn("text-xs font-bold", pnlIdr !== null && pnlIdr >= 0 ? "text-success" : "text-destructive")}
              approxClassName="text-[10px]"
            />
          </div>
        )}
        {(isRefreshing || quote) && (
          <div className="flex items-center justify-between gap-3 py-2">
            <span className="text-xs text-foreground-secondary">
              {isEn ? "Market price" : "Harga pasar"}
              {!isRefreshing && marketDate ? ` · ${marketDate}` : ""}
            </span>
            {isRefreshing ? (
              <span className="inline-block h-3.5 w-20 animate-pulse rounded bg-surface-muted" />
            ) : (
              quote && (
                <MoneyWithConversion
                  amount={quote.price}
                  currency={quote.currency}
                  displayCurrency={displayCurrency}
                  rates={rates}
                  className="items-end text-right"
                  amountClassName="text-xs font-bold"
                  approxClassName="text-[10px]"
                />
              )
            )}
          </div>
        )}
      </div>
      <div className="px-4 pb-4">
        <AssetActions onBuy={onBuy} onSell={onSell} />
      </div>
    </div>
  );
}
function AssetLogo({
  kind,
  symbol,
}: {
  kind: "stock" | "crypto" | "etf";
  symbol: string;
}) {
  const [hasError, setHasError] = useState(false);
  const normalizedSymbol = symbol.trim().toLowerCase();
  const publishableKey = process.env.NEXT_PUBLIC_LOGO_DEV_PUBLISHABLE_KEY;
  const identifier =
    kind === "stock" ? `${normalizedSymbol}.jk` : normalizedSymbol;
  const logoUrl = publishableKey
    ? `https://img.logo.dev/${kind === "crypto" ? "crypto" : "ticker"}/${encodeURIComponent(identifier)}?token=${encodeURIComponent(publishableKey)}`
    : null;

  return (
    <div
      className={cn(
        "flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full shadow-2xs border sm:h-9 sm:w-9",
        kind === "stock"
          ? "bg-info-muted text-info border-info/20"
          : "bg-warning-muted text-warning border-warning/20",
      )}
    >
      {!hasError && logoUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={logoUrl}
          alt=""
          className="h-full w-full object-cover"
          onError={() => setHasError(true)}
        />
      ) : (
        <Coins className="h-4 w-4 sm:h-5 sm:w-5" />
      )}
    </div>
  );
}

function AssetActions({
  onBuy,
  onSell,
}: {
  onBuy: () => void;
  onSell: () => void;
}) {
  const { t } = useLanguage();
  return (
    <div className="mt-3.5 flex gap-2 border-t border-border pt-3 dark:border-border sm:mt-4">
      <button
        type="button"
        onClick={onBuy}
        className="glass-soft inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold text-foreground transition-all hover:text-primary sm:min-h-11"
      >
        <Plus className="h-3.5 w-3.5" />
        {t.investments.buy}
      </button>
      <button
        type="button"
        onClick={onSell}
        className="glass-soft inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold text-foreground transition-all hover:text-primary sm:min-h-11"
      >
        <ArrowUpRight className="h-3.5 w-3.5" />
        {t.investments.sell}
      </button>
    </div>
  );
}
