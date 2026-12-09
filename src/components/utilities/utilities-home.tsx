"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { parseISO, format } from "date-fns";
import { id as idLocale, enUS } from "date-fns/locale";
import {
  ArrowLeftRight,
  ArrowRight,
  CalendarClock,
  Coins,
  Copy,
  FastForward,
  HeartPulse,
  Home,
  Landmark,
  LifeBuoy,
  Percent,
  PiggyBank,
  Plus,
  Receipt,
  Repeat,
  Scale,
  Scissors,
  Search,
  ShieldCheck,
  ShoppingBasket,
  ShoppingCart,
  Tag,
  Tags,
  TrendingDown,
  TrendingUp,
  Wallet,
} from "lucide-react";
import { useLanguage } from "@/lib/i18n/language-context";
import type { SpendingNeedSummary } from "@/actions/utilities-needs";
import { readRecentItems } from "@/components/utilities/recent-items";
import { Skeleton } from "@/components/ui/skeleton";

interface UtilitiesHomeProps {
  total: number;
  recent: SpendingNeedSummary[];
}

// Tools home: two feature pockets. The spending-group card previews the most
// recent saved groups (tap = straight to that group's analysis); the
// purchase card previews the most frequently bought items (tap = straight
// to that item's cycle detail).
export function UtilitiesHome({ total, recent: recentNeeds }: UtilitiesHomeProps) {
  const { t, language } = useLanguage();
  const dateFnsLocale = language === "id" ? idLocale : enUS;
  const [recentItems, setRecentItems] = useState<string[]>([]);
  const [recentsLoaded, setRecentsLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (!cancelled) {
        setRecentItems(readRecentItems());
        setRecentsLoaded(true);
      }
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

  const calculators = [
    { href: "/utilities/currency-converter", icon: ArrowLeftRight, title: t.utilities.currencyConverterTitle, desc: t.utilities.currencyConverterDesc },
    { href: "/utilities/discount-bill", icon: Receipt, title: t.utilities.discountBillTitle, desc: t.utilities.discountBillDesc },
    { href: "/utilities/percentage-calculator", icon: Percent, title: t.utilities.percentageCalculatorTitle, desc: t.utilities.percentageCalculatorDesc },
    { href: "/utilities/unit-price-compare", icon: Scale, title: t.utilities.unitPriceCompareTitle, desc: t.utilities.unitPriceCompareDesc },
    { href: "/utilities/loan-simulator", icon: Landmark, title: t.utilities.loanSimulatorTitle, desc: t.utilities.loanSimulatorDesc },
    { href: "/utilities/savings-target", icon: PiggyBank, title: t.utilities.savingsTargetTitle, desc: t.utilities.savingsTargetDesc },
    { href: "/utilities/investment-simulator", icon: TrendingUp, title: t.utilities.investmentSimulatorTitle, desc: t.utilities.investmentSimulatorDesc },
    { href: "/utilities/inflation-calculator", icon: TrendingDown, title: t.utilities.inflationCalculatorTitle, desc: t.utilities.inflationCalculatorDesc },
    { href: "/utilities/mortgage-calculator", icon: Home, title: t.utilities.mortgageCalculatorTitle, desc: t.utilities.mortgageCalculatorDesc },
    { href: "/utilities/salary-calculator", icon: Wallet, title: t.utilities.salaryCalculatorTitle, desc: t.utilities.salaryCalculatorDesc },
  ];

  const analysisTools = [
    { href: "/utilities/safe-to-spend", icon: ShieldCheck, title: t.utilities.safeToSpendTitle, desc: t.utilities.safeToSpendDesc },
    { href: "/utilities/emergency-fund", icon: LifeBuoy, title: t.utilities.emergencyFundTitle, desc: t.utilities.emergencyFundDesc },
    { href: "/utilities/price-tracker", icon: Tag, title: t.utilities.priceTrackerTitle, desc: t.utilities.priceTrackerDesc },
    { href: "/utilities/next-shopping", icon: ShoppingCart, title: t.utilities.nextShoppingTitle, desc: t.utilities.nextShoppingDesc },
    { href: "/utilities/subscription-scanner", icon: Repeat, title: t.utilities.subscriptionScannerTitle, desc: t.utilities.subscriptionScannerDesc },
    { href: "/utilities/duplicate-detector", icon: Copy, title: t.utilities.duplicateDetectorTitle, desc: t.utilities.duplicateDetectorDesc },
    { href: "/utilities/micro-spending", icon: Coins, title: t.utilities.microSpendingTitle, desc: t.utilities.microSpendingDesc },
    { href: "/utilities/spending-patterns", icon: CalendarClock, title: t.utilities.spendingPatternsTitle, desc: t.utilities.spendingPatternsDesc },
    { href: "/utilities/cashflow-forecast", icon: TrendingUp, title: t.utilities.cashflowForecastTitle, desc: t.utilities.cashflowForecastDesc },
  ];

  const plannerTools = [
    { href: "/utilities/spending-cut-simulator", icon: Scissors, title: t.utilities.spendingCutSimulatorTitle, desc: t.utilities.spendingCutSimulatorDesc },
    { href: "/utilities/debt-payoff-simulator", icon: FastForward, title: t.utilities.debtPayoffSimulatorTitle, desc: t.utilities.debtPayoffSimulatorDesc },
    { href: "/utilities/roundup-savings", icon: PiggyBank, title: t.utilities.roundupSavingsTitle, desc: t.utilities.roundupSavingsDesc },
  ];

  const dataHealthTools = [
    { href: "/utilities/data-health", icon: HeartPulse, title: t.utilities.dataHealthTitle, desc: t.utilities.dataHealthDesc },
    { href: "/utilities/tag-candidates", icon: Tags, title: t.utilities.tagCandidatesTitle, desc: t.utilities.tagCandidatesDesc },
  ];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-foreground">
            {t.utilities.title}
          </h1>
          <p className="text-sm text-foreground-secondary mt-1">
            {t.utilities.subtitle}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-stretch">
        {/* Spending groups pocket */}
        <section className="p-5 bg-surface border border-border rounded-2xl flex flex-col gap-4 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="glass-soft w-9 h-9 rounded-xl flex items-center justify-center text-foreground shrink-0">
                <ShoppingBasket className="w-4 h-4" />
              </div>
              <h2 className="text-sm font-bold text-foreground truncate">
                {t.utilities.needTitle}
              </h2>
            </div>
            <span className="inline-flex items-center rounded-md glass-soft px-1.5 py-0.5 text-[10px] font-bold text-foreground-secondary shrink-0">
              {t.utilities.groupsCount.replace("{count}", String(total))}
            </span>
          </div>

          <div className="flex flex-col gap-2 flex-1">
            {recentNeeds.length === 0 ? (
              <p className="text-[11px] text-foreground-secondary py-1">
                {t.utilities.selectGroupHint}
              </p>
            ) : (
              recentNeeds.map((need) => (
                <Link
                  key={need.id}
                  href={`/utilities/need-analysis?group=${need.id}`}
                  className="glass-soft rounded-xl px-3.5 py-3 flex items-center justify-between gap-3 min-w-0 hover:glass-strong transition-colors"
                >
                  <span className="min-w-0 flex flex-col gap-1.5">
                    <span className="block truncate text-xs font-bold text-foreground">
                      {need.name}
                    </span>
                    {(need.categoryCount > 0 ||
                      need.keywordCount > 0 ||
                      need.manualCount > 0) && (
                      <span className="flex flex-wrap gap-1.5">
                        {need.categoryCount > 0 && (
                          <span className="inline-flex items-center rounded-full bg-surface border border-border px-2 py-0.5 text-[10px] font-bold text-foreground-secondary">
                            {need.categoryCount} {t.utilities.categoriesLabel}
                          </span>
                        )}
                        {need.keywordCount > 0 && (
                          <span className="inline-flex items-center rounded-full bg-surface border border-border px-2 py-0.5 text-[10px] font-bold text-foreground-secondary">
                            {need.keywordCount} {t.utilities.keywordsLabel}
                          </span>
                        )}
                        {need.manualCount > 0 && (
                          <span className="inline-flex items-center rounded-full bg-surface border border-border px-2 py-0.5 text-[10px] font-bold text-foreground-secondary">
                            {need.manualCount} {t.utilities.manualLabel}
                          </span>
                        )}
                      </span>
                    )}
                  </span>
                  <span className="text-[10px] font-mono text-foreground-secondary shrink-0">
                    {format(parseISO(need.updatedAt), "d MMM yyyy", {
                      locale: dateFnsLocale,
                    })}
                  </span>
                </Link>
              ))
            )}
          </div>

          <div className="flex items-center gap-2">
            <Link
              href="/utilities/need-analysis"
              className="flex-1 px-4 py-2.5 rounded-xl glass text-xs font-bold cursor-pointer inline-flex items-center justify-center gap-1.5"
            >
              {t.utilities.viewAllGroups}
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
            <Link
              href="/utilities/need-analysis?new=1"
              className="px-4 py-2.5 rounded-xl bg-foreground text-foreground-inverse text-xs font-bold cursor-pointer inline-flex items-center justify-center gap-1.5 shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              {t.utilities.newGroup}
            </Link>
          </div>
        </section>

        {/* Purchase interval pocket */}
        <section className="p-5 bg-surface border border-border rounded-2xl flex flex-col gap-4 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="glass-soft w-9 h-9 rounded-xl flex items-center justify-center text-foreground shrink-0">
                <Repeat className="w-4 h-4" />
              </div>
              <h2 className="text-sm font-bold text-foreground truncate">
                {t.utilities.intervalTitle}
              </h2>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5 flex-1 content-start">
            {!recentsLoaded ? (
              <>
                <Skeleton className="h-9 w-24 rounded-full" />
                <Skeleton className="h-9 w-32 rounded-full" />
                <Skeleton className="h-9 w-20 rounded-full" />
              </>
            ) : recentItems.length === 0 ? (
              <p className="text-[11px] text-foreground-secondary py-1">
                {t.utilities.purchaseKeywordHint}
              </p>
            ) : (
              recentItems.map((label) => (
                <Link
                  key={label}
                  href={`/utilities/purchase-interval?item=${encodeURIComponent(label)}`}
                  className="inline-flex items-center min-h-[36px] px-3 rounded-full glass-soft hover:glass-strong text-xs font-bold text-foreground transition-colors"
                >
                  <span className="truncate max-w-[160px]">{label}</span>
                </Link>
              ))
            )}
          </div>

          <Link
            href="/utilities/purchase-interval?search=1"
            className="px-4 py-2.5 rounded-xl bg-foreground text-foreground-inverse text-xs font-bold cursor-pointer inline-flex items-center justify-center gap-1.5"
          >
            <Search className="w-3.5 h-3.5" />
            {t.utilities.findOtherItem}
          </Link>
        </section>
      </div>

      {/* Quick calculators — static launcher only: no per-tool queries run
          on this page; each tool loads its own data on its own route. */}
      <section className="flex flex-col gap-3">
        <div>
          <h2 className="text-sm font-bold text-foreground">
            {t.utilities.toolsGroupCalculators}
          </h2>
          <p className="text-[11px] text-foreground-secondary mt-0.5">
            {t.utilities.toolsGroupCalculatorsDesc}
          </p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {calculators.map((tool) => {
            const Icon = tool.icon;
            return (
              <Link
                key={tool.href}
                href={tool.href}
                prefetch={false}
                className="p-4 bg-surface border border-border rounded-2xl flex items-start gap-3 min-w-0 hover:glass-strong transition-colors"
              >
                <div className="glass-soft w-9 h-9 rounded-xl flex items-center justify-center text-foreground shrink-0">
                  <Icon className="w-4 h-4" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-xs font-bold text-foreground truncate">
                    {tool.title}
                  </div>
                  <p className="text-[11px] text-foreground-secondary mt-0.5 line-clamp-2">
                    {tool.desc}
                  </p>
                </div>
                <ArrowRight className="w-3.5 h-3.5 text-foreground-secondary shrink-0 mt-1" />
              </Link>
            );
          })}
        </div>
      </section>

      {/* Data analyses — launcher only; each tool queries on its own route
          when the user runs its analysis. */}
      <section className="flex flex-col gap-3">
        <div>
          <h2 className="text-sm font-bold text-foreground">
            {t.utilities.toolsGroupAnalysis}
          </h2>
          <p className="text-[11px] text-foreground-secondary mt-0.5">
            {t.utilities.toolsGroupAnalysisDesc}
          </p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {analysisTools.map((tool) => {
            const Icon = tool.icon;
            return (
              <Link
                key={tool.href}
                href={tool.href}
                prefetch={false}
                className="p-4 bg-surface border border-border rounded-2xl flex items-start gap-3 min-w-0 hover:glass-strong transition-colors"
              >
                <div className="glass-soft w-9 h-9 rounded-xl flex items-center justify-center text-foreground shrink-0">
                  <Icon className="w-4 h-4" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-xs font-bold text-foreground truncate">
                    {tool.title}
                  </div>
                  <p className="text-[11px] text-foreground-secondary mt-0.5 line-clamp-2">
                    {tool.desc}
                  </p>
                </div>
                <ArrowRight className="w-3.5 h-3.5 text-foreground-secondary shrink-0 mt-1" />
              </Link>
            );
          })}
        </div>
      </section>

      {/* Planners & simulators — launcher only. */}
      <section className="flex flex-col gap-3">
        <div>
          <h2 className="text-sm font-bold text-foreground">
            {t.utilities.toolsGroupPlanners}
          </h2>
          <p className="text-[11px] text-foreground-secondary mt-0.5">
            {t.utilities.toolsGroupPlannersDesc}
          </p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {plannerTools.map((tool) => {
            const Icon = tool.icon;
            return (
              <Link
                key={tool.href}
                href={tool.href}
                prefetch={false}
                className="p-4 bg-surface border border-border rounded-2xl flex items-start gap-3 min-w-0 hover:glass-strong transition-colors"
              >
                <div className="glass-soft w-9 h-9 rounded-xl flex items-center justify-center text-foreground shrink-0">
                  <Icon className="w-4 h-4" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-xs font-bold text-foreground truncate">
                    {tool.title}
                  </div>
                  <p className="text-[11px] text-foreground-secondary mt-0.5 line-clamp-2">
                    {tool.desc}
                  </p>
                </div>
                <ArrowRight className="w-3.5 h-3.5 text-foreground-secondary shrink-0 mt-1" />
              </Link>
            );
          })}
        </div>
      </section>

      {/* Data health — launcher only. */}
      <section className="flex flex-col gap-3">
        <div>
          <h2 className="text-sm font-bold text-foreground">
            {t.utilities.toolsGroupDataHealth}
          </h2>
          <p className="text-[11px] text-foreground-secondary mt-0.5">
            {t.utilities.toolsGroupDataHealthDesc}
          </p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {dataHealthTools.map((tool) => {
            const Icon = tool.icon;
            return (
              <Link
                key={tool.href}
                href={tool.href}
                prefetch={false}
                className="p-4 bg-surface border border-border rounded-2xl flex items-start gap-3 min-w-0 hover:glass-strong transition-colors"
              >
                <div className="glass-soft w-9 h-9 rounded-xl flex items-center justify-center text-foreground shrink-0">
                  <Icon className="w-4 h-4" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-xs font-bold text-foreground truncate">
                    {tool.title}
                  </div>
                  <p className="text-[11px] text-foreground-secondary mt-0.5 line-clamp-2">
                    {tool.desc}
                  </p>
                </div>
                <ArrowRight className="w-3.5 h-3.5 text-foreground-secondary shrink-0 mt-1" />
              </Link>
            );
          })}
        </div>
      </section>
    </div>
  );
}
