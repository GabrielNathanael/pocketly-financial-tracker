"use client";

import React from "react";
import Link from "next/link";
import Image from "next/image";
import {
  ArrowUpRight,
  BookOpen,
  CalendarClock,
  Gem,
  Hash,
  History,
  LogOut,
  PieChart,
  RefreshCw,
  Scale,
  Search,
  Settings,
  Split,
  Tags,
  Target,
  TrendingUp,
  Wallet,
  Wrench,
  X,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { logout } from "@/actions/auth";
import { useLanguage } from "@/lib/i18n/language-context";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { ThemeToggle } from "@/components/layout/theme-toggle";
import { PrivacyToggle } from "@/components/layout/privacy-toggle";
import { LanguageToggle } from "@/components/layout/language-toggle";

interface MobileMoreSheetProps {
  isOpen: boolean;
  pathname: string;
  onClose: () => void;
  onOpenSearch: () => void;
}

type BentoVariant = "hero" | "wide" | "tile";

interface BentoItem {
  label: string;
  desc?: string;
  href: string;
  icon: LucideIcon;
  svgIcon: string;
  variant: BentoVariant;
  spanClass: string;
}

/**
 * Interlocking Bento-grid "More" sheet for mobile navigation, powered by
 * the shared draggable BottomSheet with uniform glass icon styling and a
 * bottom quick-controls bar.
 */
export function MobileMoreSheet({
  isOpen,
  pathname,
  onClose,
  onOpenSearch,
}: MobileMoreSheetProps) {
  const { t } = useLanguage();

  // Mosaic bento (grid-flow-dense fills every cell):
  // r1-2: hero 2x2 + due/recurring stacked | r3: debts 3 + investments 1
  // r4-5: budget tall tile + goals/tags, then net-worth/accounts
  // r6: categories + audit | r7: utilities 2 + guide/settings tiles
  // Hierarchy-driven bento (grid-flow-dense): size follows how often and how
  // urgently each destination is used, not decoration.
  // r1-2: Due Center hero (time-sensitive, daily) + Budget/Recurring stack
  // r3: Goals wide + Investments/Debts tiles (periodic)
  // r4: Split Bill wide (event-based) + Net Worth tile
  // r5: Accounts/Categories/Tags management row
  // r6-7: Utilities/Audit, then Guide/Settings (rarest, bottom)
  // Hierarchy-driven bento: card size follows usage priority AND label
  // length — long labels (Utang & Piutang, Kelola Kategori) always get wide
  // cells so nothing truncates; short labels may take 1-col tiles.
  // r1-2: Due Center hero + Budget/Recurring stack
  // r3: Goals + Debts | r4: Split Bill + Net Worth
  // r5: Categories + Accounts/Tags | r6: Utilities/Audit/Investments
  // r7: Guide + Settings
  const bentoItems: BentoItem[] = [
    {
      label: t.nav.dueDatesBills,
      href: "/due-center",
      icon: CalendarClock,
      svgIcon: "/icons/due-center.svg",
      variant: "hero",
      spanClass: "col-span-2 row-span-2",
    },
    {
      label: t.nav.budget,
      href: "/budget",
      icon: PieChart,
      svgIcon: "/icons/budget.svg",
      variant: "wide",
      spanClass: "col-span-2",
    },
    {
      label: t.nav.recurringShort,
      href: "/recurring",
      icon: RefreshCw,
      svgIcon: "/icons/recurring.svg",
      variant: "wide",
      spanClass: "col-span-2",
    },
    {
      label: t.nav.goals,
      href: "/goals",
      icon: Target,
      svgIcon: "/icons/goal.svg",
      variant: "wide",
      spanClass: "col-span-2",
    },
    {
      label: t.nav.debts,
      href: "/debts",
      icon: Scale,
      svgIcon: "/icons/debt.svg",
      variant: "wide",
      spanClass: "col-span-2",
    },
    {
      label: t.nav.splitBill,
      href: "/split-bill",
      icon: Split,
      svgIcon: "/icons/split-bill.svg",
      variant: "wide",
      spanClass: "col-span-2",
    },
    {
      label: t.nav.netWorthShort,
      href: "/net-worth",
      icon: Gem,
      svgIcon: "/icons/net-worth.svg",
      variant: "wide",
      spanClass: "col-span-2",
    },
    {
      label: t.nav.categories,
      href: "/categories",
      icon: Tags,
      svgIcon: "/icons/categories.svg",
      variant: "wide",
      spanClass: "col-span-2",
    },
    {
      label: t.nav.accounts,
      href: "/accounts",
      icon: Wallet,
      svgIcon: "/icons/account.svg",
      variant: "tile",
      spanClass: "col-span-1",
    },
    {
      label: t.tags.title,
      href: "/tags",
      icon: Hash,
      svgIcon: "/icons/tag.svg",
      variant: "tile",
      spanClass: "col-span-1",
    },
    {
      label: t.nav.utilities,
      href: "/utilities",
      icon: Wrench,
      svgIcon: "/icons/utilities.svg",
      variant: "tile",
      spanClass: "col-span-1",
    },
    {
      label: t.nav.auditTrail,
      href: "/audit-log",
      icon: History,
      svgIcon: "/icons/audit-log.svg",
      variant: "wide",
      spanClass: "col-span-2",
    },
    {
      label: t.nav.investmentsShort,
      href: "/investments",
      icon: TrendingUp,
      svgIcon: "/icons/investment.svg",
      variant: "tile",
      spanClass: "col-span-1",
    },
    {
      label: t.nav.guideShort,
      href: "/guide",
      icon: BookOpen,
      svgIcon: "/icons/guide.svg",
      variant: "wide",
      spanClass: "col-span-2",
    },
    {
      label: t.nav.settingsShort,
      href: "/settings",
      icon: Settings,
      svgIcon: "/icons/setting.svg",
      variant: "wide",
      spanClass: "col-span-2",
    },
  ];

  const isRouteActive = (href: string) => pathname.startsWith(href);

  return (
    <BottomSheet
      isOpen={isOpen}
      onClose={onClose}
      wrapperClassName="md:hidden"
      className="!rounded-t-3xl"
      bodyClassName="!px-4 !pt-1 !pb-[calc(env(safe-area-inset-bottom,0.75rem)+0.75rem)] no-scrollbar"
      dragFromBodyAtTop
      renderHeader={(closeSheet) => (
        <div className="flex items-center gap-2 px-4 pt-1 pb-2.5">
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenSearch();
            }}
            className="flex-1 h-10 px-3.5 rounded-2xl glass hover:glass-strong transition-colors flex items-center gap-2.5 text-left active:scale-[0.99] cursor-pointer min-w-0"
          >
            <Search className="w-4 h-4 text-foreground-secondary shrink-0" />
            <span className="text-xs font-medium text-foreground-secondary truncate">
              {t.nav.searchMobilePlaceholder}
            </span>
          </button>
          <button
            type="button"
            onClick={closeSheet}
            aria-label={t.common.close}
            className="w-10 h-10 rounded-2xl glass hover:glass-strong text-foreground-secondary hover:text-foreground flex items-center justify-center shrink-0 transition-colors active:scale-95 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
    >
      {/* Interlocking Bento Grid */}
      <div className="grid grid-cols-4 grid-flow-dense gap-2 mb-4">
        {bentoItems.map((item) => {
          const active = isRouteActive(item.href);
          const surfaceClass = active
            ? "glass-soft border-border-strong/60 shadow-xs"
            : item.variant === "hero"
              ? "gloss-surface border-glass-stroke hover:border-border-strong/40"
              : "glass border-glass-stroke hover:glass-strong";

          if (item.variant === "hero") {
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={onClose}
                className={cn(
                  item.spanClass,
                  surfaceClass,
                  "group relative flex flex-col justify-between p-3.5 rounded-2xl border transition-all active:scale-[0.98] min-h-[124px]",
                )}
              >
                <div className="flex items-start justify-between">
                  <div className="w-10 h-10 rounded-xl glass flex items-center justify-center shrink-0 p-1">
                    <Image src={item.svgIcon} alt="" width={32} height={32} unoptimized className="w-8 h-8 object-contain" />
                  </div>
                  <ArrowUpRight className="w-3.5 h-3.5 text-foreground-secondary/70 group-hover:text-foreground transition-colors" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-bold leading-tight truncate">
                    {item.label}
                  </div>
                  {item.desc && (
                    <div className="text-[11px] text-foreground-secondary leading-snug line-clamp-2 mt-1">
                      {item.desc}
                    </div>
                  )}
                </div>
              </Link>
            );
          }

          if (item.variant === "wide") {
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={onClose}
                className={cn(
                  item.spanClass,
                  surfaceClass,
                  "relative flex items-center gap-2.5 px-3 py-2.5 rounded-2xl border transition-all active:scale-[0.98] min-h-[58px]",
                )}
              >
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute top-2 right-2 w-1.5 h-1.5 rounded-full bg-primary"
                  />
                )}
                <div className="w-9 h-9 rounded-xl glass flex items-center justify-center shrink-0 p-1">
                  <Image src={item.svgIcon} alt="" width={28} height={28} unoptimized className="w-7 h-7 object-contain" />
                </div>
                <span
                  className={cn(
                    "text-xs leading-tight line-clamp-2 min-w-0",
                    active ? "font-bold" : "font-semibold text-foreground",
                  )}
                >
                  {item.label}
                </span>
              </Link>
            );
          }

          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={onClose}
              className={cn(
                item.spanClass,
                surfaceClass,
                "relative flex flex-col items-center justify-center gap-1.5 px-1.5 py-2.5 rounded-2xl border transition-all active:scale-95 min-h-[70px]",
              )}
            >
              {active && (
                <span
                  aria-hidden="true"
                  className="absolute top-2 right-2 w-1.5 h-1.5 rounded-full bg-primary"
                />
              )}
              <div className="w-9 h-9 rounded-xl glass flex items-center justify-center shrink-0 p-1">
                <Image src={item.svgIcon} alt="" width={28} height={28} unoptimized className="w-7 h-7 object-contain" />
              </div>
              <span
                className={cn(
                  "text-[11px] leading-tight text-center truncate w-full",
                  active ? "font-bold" : "font-semibold text-foreground",
                )}
              >
                {item.label}
              </span>
            </Link>
          );
        })}
      </div>

      {/* Quick Controls Footer Bar */}
      <div className="pt-3 border-t border-border/60 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <PrivacyToggle />
          <LanguageToggle />
          <ThemeToggle />
        </div>

        <form action={logout} className="shrink-0">
          <button
            type="submit"
            className="h-8 inline-flex items-center gap-1.5 px-2.5 rounded-lg celestial-destructive-chip font-bold text-xs hover:opacity-90 active:scale-95 transition-all border cursor-pointer whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>{t.nav.signOut}</span>
          </button>
        </form>
      </div>
    </BottomSheet>
  );
}
