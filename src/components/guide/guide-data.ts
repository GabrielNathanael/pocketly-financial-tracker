import {
  BarChart3,
  CalendarClock,
  Camera,
  Coins,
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
      color: "text-success bg-success-muted border-success/20",
      group: "start",
    },
    {
      key: "accounts",
      icon: Wallet,
      data: g.sections.accounts,
      color: "text-info bg-info-muted border-info/20",
      group: "daily",
    },
    {
      key: "creditCards",
      icon: CreditCard,
      data: g.sections.creditCards,
      color: "text-destructive bg-destructive-muted border-destructive/20",
      group: "daily",
    },
    {
      key: "tagsAndBulk",
      icon: Hash,
      data: g.sections.tagsAndBulk,
      color: "text-primary bg-primary-muted border-primary/20",
      group: "daily",
    },
    {
      key: "ocrReceiptScanner",
      icon: Camera,
      data: g.sections.ocrReceiptScanner,
      color: "text-info bg-info-muted border-info/20",
      group: "daily",
    },
    {
      key: "splitBill",
      icon: Receipt,
      data: g.sections.splitBill,
      color: "text-primary bg-primary-muted border-primary/20",
      group: "daily",
    },
    {
      key: "budgets",
      icon: PieChart,
      data: g.sections.budgets,
      color: "text-info bg-info-muted border-info/20",
      group: "planning",
    },
    {
      key: "recurring",
      icon: RefreshCw,
      data: g.sections.recurring,
      color: "text-success bg-success-muted border-success/20",
      group: "planning",
    },
    {
      key: "dueCenter",
      icon: CalendarClock,
      data: g.sections.dueCenter,
      color: "text-primary bg-primary-muted border-primary/20",
      group: "planning",
    },
    {
      key: "debts",
      icon: Scale,
      data: g.sections.debts,
      color: "text-destructive bg-destructive-muted border-destructive/20",
      group: "planning",
    },
    {
      key: "savingsGoals",
      icon: Target,
      data: g.sections.savingsGoals,
      color: "text-info bg-info-muted border-info/20",
      group: "planning",
    },
    {
      key: "investments",
      icon: TrendingUp,
      data: g.sections.investments,
      color: "text-success bg-success-muted border-success/20",
      group: "wealth",
    },
    {
      key: "netWorth",
      icon: Coins,
      data: g.sections.netWorth,
      color: "text-success bg-success-muted border-success/20",
      group: "wealth",
    },
    {
      key: "cashflowAnalytics",
      icon: BarChart3,
      data: g.sections.cashflowAnalytics,
      color: "text-success bg-success-muted border-success/20",
      group: "insights",
    },
    {
      key: "utilities",
      icon: Wrench,
      data: g.sections.utilities,
      color: "text-primary bg-primary-muted border-primary/20",
      group: "insights",
    },
    {
      key: "pockyAi",
      icon: Sparkles,
      data: g.sections.pockyAi,
      color: "text-primary bg-primary-muted border-primary/20",
      group: "insights",
    },
    {
      key: "auditTrail",
      icon: History,
      data: g.sections.auditTrail,
      color: "text-info bg-info-muted border-info/20",
      group: "insights",
    },
    {
      key: "search",
      icon: Search,
      data: g.sections.search,
      color: "text-foreground bg-surface-muted border-border",
      group: "insights",
    },
    {
      key: "backup",
      icon: ShieldCheck,
      data: g.sections.backup,
      color: "text-info bg-info-muted border-info/20",
      group: "insights",
    },
  ];
}
