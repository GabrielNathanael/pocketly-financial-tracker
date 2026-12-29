import {
  BarChart3,
  CalendarClock,
  Camera,
  Gem,
  CreditCard,
  Hash,
  History,
  PieChart,
  Receipt,
  RefreshCw,
  Scale,
  Search,
  ShieldCheck,
  Sparkles,
  Target,
  TrendingUp,
  Wallet,
  Wrench,
  Zap,
  type LucideIcon,
} from "lucide-react";
import type { useLanguage } from "@/lib/i18n/language-context";

type GuideTranslations = ReturnType<typeof useLanguage>["t"]["guide"];

export type GuideSectionData =
  GuideTranslations["sections"]["quickStart"];

export type GuideGroupKey =
  | "start"
  | "daily"
  | "planning"
  | "wealth"
  | "insights";

export const GUIDE_GROUP_ORDER: GuideGroupKey[] = [
  "start",
  "daily",
  "planning",
  "wealth",
  "insights",
];

export interface GuideSection {
  key: string;
  icon: LucideIcon;
  data: GuideSectionData;
  color: string;
  group: GuideGroupKey;
}

export const GUIDE_INITIAL_OPEN_SECTIONS: Record<string, boolean> = {
  quickStart: true,
};

export function getGuideSections(
  g: GuideTranslations,
): GuideSection[] {
  return [
    {
      key: "quickStart",
      icon: Zap,
      data: g.sections.quickStart,
      color: "celestial-success-chip",
      group: "start",
    },
    {
      key: "accounts",
      icon: Wallet,
      data: g.sections.accounts,
      color: "celestial-info-chip",
      group: "daily",
    },
    {
      key: "creditCards",
      icon: CreditCard,
      data: g.sections.creditCards,
      color: "celestial-destructive-chip",
      group: "daily",
    },
    {
      key: "tagsAndBulk",
      icon: Hash,
      data: g.sections.tagsAndBulk,
      color: "celestial-primary-chip",
      group: "daily",
    },
    {
      key: "ocrReceiptScanner",
      icon: Camera,
      data: g.sections.ocrReceiptScanner,
      color: "celestial-info-chip",
      group: "daily",
    },
    {
      key: "splitBill",
      icon: Receipt,
      data: g.sections.splitBill,
      color: "celestial-primary-chip",
      group: "daily",
    },
    {
      key: "budgets",
      icon: PieChart,
      data: g.sections.budgets,
      color: "celestial-info-chip",
      group: "planning",
    },
    {
      key: "recurring",
      icon: RefreshCw,
      data: g.sections.recurring,
      color: "celestial-success-chip",
      group: "planning",
    },
    {
      key: "dueCenter",
      icon: CalendarClock,
      data: g.sections.dueCenter,
      color: "celestial-primary-chip",
      group: "planning",
    },
    {
      key: "debts",
      icon: Scale,
      data: g.sections.debts,
      color: "celestial-destructive-chip",
      group: "planning",
    },
    {
      key: "savingsGoals",
      icon: Target,
      data: g.sections.savingsGoals,
      color: "celestial-info-chip",
      group: "planning",
    },
    {
      key: "investments",
      icon: TrendingUp,
      data: g.sections.investments,
      color: "celestial-success-chip",
      group: "wealth",
    },
    {
      key: "netWorth",
      icon: Gem,
      data: g.sections.netWorth,
      color: "celestial-success-chip",
      group: "wealth",
    },
    {
      key: "cashflowAnalytics",
      icon: BarChart3,
      data: g.sections.cashflowAnalytics,
      color: "celestial-success-chip",
      group: "insights",
    },
    {
      key: "utilities",
      icon: Wrench,
      data: g.sections.utilities,
      color: "celestial-primary-chip",
      group: "insights",
    },
    {
      key: "pockyAi",
      icon: Sparkles,
      data: g.sections.pockyAi,
      color: "celestial-primary-chip",
      group: "insights",
    },
    {
      key: "auditTrail",
      icon: History,
      data: g.sections.auditTrail,
      color: "celestial-info-chip",
      group: "insights",
    },
    {
      key: "search",
      icon: Search,
      data: g.sections.search,
      color: "glass-soft text-foreground",
      group: "insights",
    },
    {
      key: "backup",
      icon: ShieldCheck,
      data: g.sections.backup,
      color: "celestial-info-chip",
      group: "insights",
    },
  ];
}
