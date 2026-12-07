import {
  BarChart3,
  CalendarClock,
  Camera,
  Coins,
  Hash,
  History,
  PieChart,
  RefreshCw,
  Scale,
  Search,
  ShieldCheck,
  Target,
  TrendingUp,
  Wallet,
  Zap,
  type LucideIcon,
} from "lucide-react";
import type { useLanguage } from "@/lib/i18n/language-context";

type GuideTranslations = ReturnType<typeof useLanguage>["t"]["guide"];

export type GuideSectionData =
  GuideTranslations["sections"]["quickStart"];

export interface GuideSection {
  key: string;
  icon: LucideIcon;
  data: GuideSectionData;
  badge: string;
  color: string;
}

export const GUIDE_INITIAL_OPEN_SECTIONS: Record<string, boolean> = {
  quickStart: true,
  tagsAndBulk: true,
  ocrReceiptScanner: true,
  dueCenter: true,
  investments: true,
  savingsGoals: true,
  recurring: true,
  accounts: true,
  debts: true,
  budgets: true,
  netWorth: true,
  cashflowAnalytics: true,
  auditTrail: true,
  search: true,
  backup: true,
};

export function getGuideSections(
  g: GuideTranslations,
): GuideSection[] {
  return [
    {
      key: "quickStart",
      icon: Zap,
      data: g.sections.quickStart,
      badge: "Speed of Input",
      color: "text-success bg-success-muted border-success/20",
    },
    {
      key: "tagsAndBulk",
      icon: Hash,
      data: g.sections.tagsAndBulk,
      badge: "Tags & Bulk",
      color: "text-primary bg-primary-muted border-primary/20",
    },
    {
      key: "ocrReceiptScanner",
      icon: Camera,
      data: g.sections.ocrReceiptScanner,
      badge: "AI Smart OCR",
      color: "text-info bg-info-muted border-info/20",
    },
    {
      key: "dueCenter",
      icon: CalendarClock,
      data: g.sections.dueCenter,
      badge: "Obligation Hub",
      color: "text-primary bg-primary-muted border-primary/20",
    },
    {
      key: "investments",
      icon: TrendingUp,
      data: g.sections.investments,
      badge: "IDX Stock Portfolio",
      color: "text-success bg-success-muted border-success/20",
    },
    {
      key: "savingsGoals",
      icon: Target,
      data: g.sections.savingsGoals,
      badge: "Goal Milestone",
      color: "text-info bg-info-muted border-info/20",
    },
    {
      key: "recurring",
      icon: RefreshCw,
      data: g.sections.recurring,
      badge: "Subscriptions",
      color: "text-success bg-success-muted border-success/20",
    },
    {
      key: "accounts",
      icon: Wallet,
      data: g.sections.accounts,
      badge: "Multi-Currency",
      color: "text-info bg-info-muted border-info/20",
    },
    {
      key: "debts",
      icon: Scale,
      data: g.sections.debts,
      badge: "Payables & Receivables",
      color: "text-destructive bg-destructive-muted border-destructive/20",
    },
    {
      key: "budgets",
      icon: PieChart,
      data: g.sections.budgets,
      badge: "Multi-Currency Budget",
      color: "text-info bg-info-muted border-info/20",
    },
    {
      key: "netWorth",
      icon: Coins,
      data: g.sections.netWorth,
      badge: "Balance Sheet",
      color: "text-success bg-success-muted border-success/20",
    },
    {
      key: "cashflowAnalytics",
      icon: BarChart3,
      data: g.sections.cashflowAnalytics,
      badge: "Analytics",
      color: "text-success bg-success-muted border-success/20",
    },
    {
      key: "auditTrail",
      icon: History,
      data: g.sections.auditTrail,
      badge: g.auditTrailBadge,
      color: "text-info bg-info-muted border-info/20",
    },
    {
      key: "search",
      icon: Search,
      data: g.sections.search,
      badge: "⌘K / Ctrl+K",
      color: "text-foreground bg-surface-muted border-border",
    },
    {
      key: "backup",
      icon: ShieldCheck,
      data: g.sections.backup,
      badge: "Security & Backup",
      color: "text-info bg-info-muted border-info/20",
    },
  ];
}
