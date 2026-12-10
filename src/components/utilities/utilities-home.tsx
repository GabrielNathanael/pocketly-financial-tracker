"use client";

import Link from "next/link";
import {
  ArrowLeftRight,
  ArrowRight,
  Banknote,
  Briefcase,
  Building2,
  Calculator,
  CalendarClock,
  CalendarRange,
  Car,
  ChefHat,
  Coins,
  CreditCard,
  Gauge,
  Heart,
  HeartPulse,
  Home,
  Hourglass,
  Landmark,
  LifeBuoy,
  Percent,
  PieChart,
  PiggyBank,
  Receipt,
  Repeat,
  Scale,
  Scissors,
  ShieldCheck,
  ShoppingBasket,
  Tag,
  Tags,
  TrendingDown,
  TrendingUp,
  Wallet,
  Zap,
} from "lucide-react";
import { useLanguage } from "@/lib/i18n/language-context";

// Tools home: static launcher only — no feature fetches anything here.
// Spending by Group and Buying Cycle are featured launcher cards; each
// tool loads its own data on its own route.
export function UtilitiesHome() {
  const { t } = useLanguage();

  const calculators = [
    { href: "/utilities/currency-converter", icon: ArrowLeftRight, title: t.utilities.currencyConverterTitle, desc: t.utilities.currencyConverterDesc },
    { href: "/utilities/discount-bill", icon: Receipt, title: t.utilities.discountBillTitle, desc: t.utilities.discountBillDesc },
    { href: "/utilities/percentage-calculator", icon: Percent, title: t.utilities.percentageCalculatorTitle, desc: t.utilities.percentageCalculatorDesc },
    { href: "/utilities/unit-price-compare", icon: Scale, title: t.utilities.unitPriceCompareTitle, desc: t.utilities.unitPriceCompareDesc },
    { href: "/utilities/loan-simulator", icon: Landmark, title: t.utilities.loanSimulatorTitle, desc: t.utilities.loanSimulatorDesc },
    { href: "/utilities/investment-simulator", icon: TrendingUp, title: t.utilities.investmentSimulatorTitle, desc: t.utilities.investmentSimulatorDesc },
    { href: "/utilities/inflation-calculator", icon: TrendingDown, title: t.utilities.inflationCalculatorTitle, desc: t.utilities.inflationCalculatorDesc },
    { href: "/utilities/salary-calculator", icon: Wallet, title: t.utilities.salaryCalculatorTitle, desc: t.utilities.salaryCalculatorDesc },
    { href: "/utilities/rent-vs-buy", icon: Home, title: t.utilities.rentVsBuyTitle, desc: t.utilities.rentVsBuyDesc },
    { href: "/utilities/vehicle-cost", icon: Car, title: t.utilities.vehicleCostTitle, desc: t.utilities.vehicleCostDesc },
    { href: "/utilities/credit-card-minimum", icon: CreditCard, title: t.utilities.creditCardMinimumTitle, desc: t.utilities.creditCardMinimumDesc },
    { href: "/utilities/retirement-calculator", icon: PiggyBank, title: t.utilities.retirementTitle, desc: t.utilities.retirementDesc },
    { href: "/utilities/freelance-rate", icon: Briefcase, title: t.utilities.freelanceRateTitle, desc: t.utilities.freelanceRateDesc },
    { href: "/utilities/umkm-tax", icon: Calculator, title: t.utilities.umkmTaxTitle, desc: t.utilities.umkmTaxDesc },
    { href: "/utilities/electricity-cost", icon: Zap, title: t.utilities.electricityCostTitle, desc: t.utilities.electricityCostDesc },
    { href: "/utilities/hpp-calculator", icon: ChefHat, title: t.utilities.hppCalculatorTitle, desc: t.utilities.hppCalculatorDesc },
    { href: "/utilities/rental-compare", icon: Building2, title: t.utilities.rentalCompareTitle, desc: t.utilities.rentalCompareDesc },
  ];

  const analysisTools = [
    { href: "/utilities/safe-to-spend", icon: ShieldCheck, title: t.utilities.safeToSpendTitle, desc: t.utilities.safeToSpendDesc },
    { href: "/utilities/emergency-fund", icon: LifeBuoy, title: t.utilities.emergencyFundTitle, desc: t.utilities.emergencyFundDesc },
    { href: "/utilities/price-tracker", icon: Tag, title: t.utilities.priceTrackerTitle, desc: t.utilities.priceTrackerDesc },
    { href: "/utilities/micro-spending", icon: Coins, title: t.utilities.microSpendingTitle, desc: t.utilities.microSpendingDesc },
    { href: "/utilities/spending-patterns", icon: CalendarClock, title: t.utilities.spendingPatternsTitle, desc: t.utilities.spendingPatternsDesc },
    { href: "/utilities/cashflow-forecast", icon: TrendingUp, title: t.utilities.cashflowForecastTitle, desc: t.utilities.cashflowForecastDesc },
    { href: "/utilities/payday-pattern", icon: Banknote, title: t.utilities.paydayTitle, desc: t.utilities.paydayDesc },
    { href: "/utilities/yearly-bills", icon: CalendarRange, title: t.utilities.yearlyBillsTitle, desc: t.utilities.yearlyBillsDesc },
    { href: "/utilities/fixed-cost-ratio", icon: Gauge, title: t.utilities.fixedCostRatioTitle, desc: t.utilities.fixedCostRatioDesc },
    { href: "/utilities/age-of-money", icon: Hourglass, title: t.utilities.ageOfMoneyTitle, desc: t.utilities.ageOfMoneyDesc },
    { href: "/utilities/budget-ratio", icon: PieChart, title: t.utilities.budgetRatioTitle, desc: t.utilities.budgetRatioDesc },
  ];

  const plannerTools = [
    { href: "/utilities/spending-cut-simulator", icon: Scissors, title: t.utilities.spendingCutSimulatorTitle, desc: t.utilities.spendingCutSimulatorDesc },
    { href: "/utilities/roundup-savings", icon: PiggyBank, title: t.utilities.roundupSavingsTitle, desc: t.utilities.roundupSavingsDesc },
    { href: "/utilities/wishlist", icon: Heart, title: t.utilities.wishlistTitle, desc: t.utilities.wishlistDesc },
  ];

  const dataHealthTools = [
    { href: "/utilities/data-health", icon: HeartPulse, title: t.utilities.dataHealthTitle, desc: t.utilities.dataHealthDesc },
    { href: "/utilities/tag-candidates", icon: Tags, title: t.utilities.tagCandidatesTitle, desc: t.utilities.tagCandidatesDesc },
  ];

  const featuredTools = [
    { href: "/utilities/need-analysis", icon: ShoppingBasket, title: t.utilities.needTitle, desc: t.utilities.needCardDesc },
    { href: "/utilities/purchase-interval", icon: Repeat, title: t.utilities.intervalTitle, desc: t.utilities.intervalCardDesc },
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
        {featuredTools.map((tool) => {
          const Icon = tool.icon;
          return (
            <Link
              key={tool.href}
              href={tool.href}
              prefetch={false}
              className="p-5 bg-surface border border-border rounded-2xl flex flex-col gap-3 min-w-0 hover:glass-strong transition-colors"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="glass-soft w-9 h-9 rounded-xl flex items-center justify-center text-foreground shrink-0">
                  <Icon className="w-4 h-4" />
                </div>
                <h2 className="text-sm font-bold text-foreground truncate">
                  {tool.title}
                </h2>
              </div>
              <p className="text-xs text-foreground-secondary flex-1">
                {tool.desc}
              </p>
              <span className="inline-flex w-fit items-center gap-1.5 rounded-full glass px-3 py-1.5 text-[11px] font-bold text-foreground">
                {t.utilities.openUtility}
                <ArrowRight className="w-3.5 h-3.5" />
              </span>
            </Link>
          );
        })}
      </div>

      {/* Quick calculators — static launcher only: no per-tool queries run
          on this page; each tool loads its own data on its own route. */}
      <section className="flex flex-col gap-3">
        <div>
          <h2 className="text-sm font-bold text-foreground">
            {t.utilities.toolsGroupCalculators}
          </h2>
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
