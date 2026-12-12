"use client";

import Link from "next/link";
import { useRef, useState } from "react";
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
  Replace,
  Scale,
  Scissors,
  Search,
  ShieldCheck,
  ShoppingBasket,
  Tag,
  Tags,
  TrendingDown,
  TrendingUp,
  Wallet,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/lib/i18n/language-context";
import { utilities } from "@/lib/i18n/modules/utilities";

type UtilityKey = keyof typeof utilities.id;

type UtilityToolDef = {
  href: string;
  icon: LucideIcon;
  titleKey: UtilityKey;
  descKey: UtilityKey;
};

type UtilityTool = UtilityToolDef & {
  title: string;
  desc: string;
  // Lowercased ID + EN title/description so search matches either
  // language regardless of the active UI language.
  searchText: string;
};

function ToolCard({ tool }: { tool: UtilityTool }) {
  const Icon = tool.icon;
  return (
    <Link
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
}

// Tools home: static launcher only — no feature fetches anything here.
// Search only filters these static titles/descriptions client-side (both
// ID and EN, whatever the active language); each tool loads its own data
// on its own route. Groups are by job: analyses read your ledger, quick
// calculators are instant manual math, planners & simulators model
// scenarios/forwards, data health is housekeeping.
export function UtilitiesHome() {
  const { t } = useLanguage();
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);

  const withLocale = (def: UtilityToolDef): UtilityTool => ({
    ...def,
    title: t.utilities[def.titleKey],
    desc: t.utilities[def.descKey],
    searchText:
      `${utilities.id[def.titleKey]} ${utilities.id[def.descKey]} ${utilities.en[def.titleKey]} ${utilities.en[def.descKey]}`.toLowerCase(),
  });

  const analysisTools: UtilityToolDef[] = [
    { href: "/utilities/need-analysis", icon: ShoppingBasket, titleKey: "needTitle", descKey: "needCardDesc" },
    { href: "/utilities/purchase-interval", icon: Repeat, titleKey: "intervalTitle", descKey: "intervalCardDesc" },
    { href: "/utilities/safe-to-spend", icon: ShieldCheck, titleKey: "safeToSpendTitle", descKey: "safeToSpendDesc" },
    { href: "/utilities/emergency-fund", icon: LifeBuoy, titleKey: "emergencyFundTitle", descKey: "emergencyFundDesc" },
    { href: "/utilities/price-tracker", icon: Tag, titleKey: "priceTrackerTitle", descKey: "priceTrackerDesc" },
    { href: "/utilities/micro-spending", icon: Coins, titleKey: "microSpendingTitle", descKey: "microSpendingDesc" },
    { href: "/utilities/spending-patterns", icon: CalendarClock, titleKey: "spendingPatternsTitle", descKey: "spendingPatternsDesc" },
    { href: "/utilities/cashflow-forecast", icon: TrendingUp, titleKey: "cashflowForecastTitle", descKey: "cashflowForecastDesc" },
    { href: "/utilities/payday-pattern", icon: Banknote, titleKey: "paydayTitle", descKey: "paydayDesc" },
    { href: "/utilities/yearly-bills", icon: CalendarRange, titleKey: "yearlyBillsTitle", descKey: "yearlyBillsDesc" },
    { href: "/utilities/fixed-cost-ratio", icon: Gauge, titleKey: "fixedCostRatioTitle", descKey: "fixedCostRatioDesc" },
    { href: "/utilities/age-of-money", icon: Hourglass, titleKey: "ageOfMoneyTitle", descKey: "ageOfMoneyDesc" },
    { href: "/utilities/budget-ratio", icon: PieChart, titleKey: "budgetRatioTitle", descKey: "budgetRatioDesc" },
    { href: "/utilities/spending-cut-simulator", icon: Scissors, titleKey: "spendingCutSimulatorTitle", descKey: "spendingCutSimulatorDesc" },
    { href: "/utilities/roundup-savings", icon: PiggyBank, titleKey: "roundupSavingsTitle", descKey: "roundupSavingsDesc" },
  ];

  const calculators: UtilityToolDef[] = [
    { href: "/utilities/currency-converter", icon: ArrowLeftRight, titleKey: "currencyConverterTitle", descKey: "currencyConverterDesc" },
    { href: "/utilities/discount-bill", icon: Receipt, titleKey: "discountBillTitle", descKey: "discountBillDesc" },
    { href: "/utilities/percentage-calculator", icon: Percent, titleKey: "percentageCalculatorTitle", descKey: "percentageCalculatorDesc" },
    { href: "/utilities/unit-price-compare", icon: Scale, titleKey: "unitPriceCompareTitle", descKey: "unitPriceCompareDesc" },
    { href: "/utilities/salary-calculator", icon: Wallet, titleKey: "salaryCalculatorTitle", descKey: "salaryCalculatorDesc" },
    { href: "/utilities/freelance-rate", icon: Briefcase, titleKey: "freelanceRateTitle", descKey: "freelanceRateDesc" },
    { href: "/utilities/umkm-tax", icon: Calculator, titleKey: "umkmTaxTitle", descKey: "umkmTaxDesc" },
    { href: "/utilities/electricity-cost", icon: Zap, titleKey: "electricityCostTitle", descKey: "electricityCostDesc" },
    { href: "/utilities/hpp-calculator", icon: ChefHat, titleKey: "hppCalculatorTitle", descKey: "hppCalculatorDesc" },
  ];

  const plannerTools: UtilityToolDef[] = [
    { href: "/utilities/loan-simulator", icon: Landmark, titleKey: "loanSimulatorTitle", descKey: "loanSimulatorDesc" },
    { href: "/utilities/investment-simulator", icon: TrendingUp, titleKey: "investmentSimulatorTitle", descKey: "investmentSimulatorDesc" },
    { href: "/utilities/inflation-calculator", icon: TrendingDown, titleKey: "inflationCalculatorTitle", descKey: "inflationCalculatorDesc" },
    { href: "/utilities/credit-card-minimum", icon: CreditCard, titleKey: "creditCardMinimumTitle", descKey: "creditCardMinimumDesc" },
    { href: "/utilities/rent-vs-buy", icon: Home, titleKey: "rentVsBuyTitle", descKey: "rentVsBuyDesc" },
    { href: "/utilities/rental-compare", icon: Building2, titleKey: "rentalCompareTitle", descKey: "rentalCompareDesc" },
    { href: "/utilities/vehicle-cost", icon: Car, titleKey: "vehicleCostTitle", descKey: "vehicleCostDesc" },
    { href: "/utilities/retirement-calculator", icon: PiggyBank, titleKey: "retirementTitle", descKey: "retirementDesc" },
    { href: "/utilities/wishlist", icon: Heart, titleKey: "wishlistTitle", descKey: "wishlistDesc" },
  ];

  const dataHealthTools: UtilityToolDef[] = [
    { href: "/utilities/data-health", icon: HeartPulse, titleKey: "dataHealthTitle", descKey: "dataHealthDesc" },
    { href: "/utilities/tag-candidates", icon: Tags, titleKey: "tagCandidatesTitle", descKey: "tagCandidatesDesc" },
    { href: "/utilities/text-merge", icon: Replace, titleKey: "textMergeTitle", descKey: "textMergeDesc" },
  ];

  const withGroupLocale = (labelKey: UtilityKey, defs: UtilityToolDef[]) => ({
    label: t.utilities[labelKey],
    searchLabel:
      `${utilities.id[labelKey]} ${utilities.en[labelKey]}`.toLowerCase(),
    tools: defs.map(withLocale),
  });

  const groups = [
    withGroupLocale("toolsGroupAnalysis", analysisTools),
    withGroupLocale("toolsGroupCalculators", calculators),
    withGroupLocale("toolsGroupPlanners", plannerTools),
    withGroupLocale("toolsGroupDataHealth", dataHealthTools),
  ];

  const trimmedQuery = query.trim();
  const normalizedQuery = trimmedQuery.toLowerCase();
  const isSearching = normalizedQuery.length > 0;
  const filteredGroups = isSearching
    ? groups.map((group) => ({
        ...group,
        tools: group.tools.filter((tool) =>
          `${tool.searchText} ${group.searchLabel}`.includes(normalizedQuery),
        ),
      }))
    : groups;
  const filteredTools = filteredGroups.flatMap((group) => group.tools);

  const clearSearch = () => {
    setQuery("");
    searchRef.current?.focus();
  };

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

      <div className="relative">
        <Input
          ref={searchRef}
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t.utilities.toolsSearchPlaceholder}
          aria-label={t.utilities.toolsSearchPlaceholder}
          leftIcon={<Search className="w-4 h-4" />}
          className="glass-soft pl-10 pr-10 py-2.5 rounded-full text-xs font-medium"
        />
        {query && (
          <button
            type="button"
            onClick={clearSearch}
            aria-label={t.utilities.toolsSearchClear}
            className="z-10 absolute right-3 top-1/2 -translate-y-1/2 flex items-center justify-center w-6 h-6 rounded-full text-foreground-secondary hover:text-foreground transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {isSearching ? (
        filteredTools.length === 0 ? (
          <div className="p-6 bg-surface border border-border rounded-2xl flex flex-col items-center gap-3 text-center">
            <div className="glass-soft w-9 h-9 rounded-xl flex items-center justify-center text-foreground">
              <Search className="w-4 h-4" />
            </div>
            <p className="text-xs text-foreground-secondary">
              {t.utilities.toolsSearchNoResults.replace("{query}", trimmedQuery)}
            </p>
            <button
              type="button"
              onClick={clearSearch}
              className="inline-flex items-center gap-1.5 rounded-full glass px-3 py-1.5 text-[11px] font-bold text-foreground hover:glass-strong transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              {t.utilities.toolsSearchClear}
            </button>
          </div>
        ) : (
          <section className="flex flex-col gap-3">
            <div>
              <h2 className="text-sm font-bold text-foreground">
                {t.utilities.toolsSearchResults
                  .replace("{count}", String(filteredTools.length))
                  .replace("{query}", trimmedQuery)}
              </h2>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {filteredTools.map((tool) => (
                <ToolCard key={tool.href} tool={tool} />
              ))}
            </div>
          </section>
        )
      ) : (
        groups.map((group) => (
          <section key={group.label} className="flex flex-col gap-3">
            <div>
              <h2 className="text-sm font-bold text-foreground">
                {group.label}
              </h2>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {group.tools.map((tool) => (
                <ToolCard key={tool.href} tool={tool} />
              ))}
            </div>
          </section>
        ))
      )}
    </div>
  );
}
