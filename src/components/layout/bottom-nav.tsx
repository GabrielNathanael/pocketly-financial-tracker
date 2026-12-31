"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  Receipt,
  Plus,
  PieChart,
  BarChart3,
  Compass,
  Wallet,
  Scale,
  Tags,
  Gem,
  Settings,
  LogOut,
  Search,
  BookOpen,
  RefreshCw,
  Target,
  History,
  CalendarClock,
  TrendingUp,
  Split,
  Hash,
  Wrench,
} from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { QuickAddSheet } from "@/components/layout/quick-add-sheet";
import { GlobalSearch } from "@/components/layout/global-search";
import { MobileMoreSheet } from "@/components/layout/mobile-more-sheet";
import { Account, Category } from "@/types/database";
import type { SearchTransaction } from "@/actions/transactions";
import type { DebtSearchItem } from "@/actions/debts";
import { logout } from "@/actions/auth";
import { useLanguage } from "@/lib/i18n/language-context";
import { ThemeToggle } from "@/components/layout/theme-toggle";
import { PrivacyToggle } from "@/components/layout/privacy-toggle";
import { LanguageToggle } from "@/components/layout/language-toggle";
import { useDraftState, clearDraftOnClose } from "@/lib/storage/form-draft";
import type { ForexRatesMap } from "@/lib/utils/currency";
import { OPEN_QUICK_ADD_EVENT } from "@/lib/storage/quick-add";

interface BottomNavProps {
  accounts?: Account[];
  categories?: Category[];
  transactions?: SearchTransaction[];
  debts?: DebtSearchItem[];
  mostUsedCategoryByAccount?: Record<string, string>;
  allTags?: string[];
  rates?: ForexRatesMap | null;
  ratesAsOf?: string | null;
}

export function BottomNav({
  accounts = [],
  categories = [],
  transactions = [],
  debts = [],
  mostUsedCategoryByAccount = {},
  allTags = [],
  rates = null,
  ratesAsOf = null,
}: BottomNavProps) {
  const pathname = usePathname();
  const { t } = useLanguage();
  const [isQuickAddOpen, setIsQuickAddOpen] = useDraftState<boolean>(
    "quick-add",
    "__open",
    false,
  );
  const handleQuickAddClose = clearDraftOnClose("quick-add", () =>
    setIsQuickAddOpen(false),
  );
  const [isMoreMenuOpen, setIsMoreMenuOpen] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);

  // Feature pages (empty states) can open Quick Add through this event.
  useEffect(() => {
    const handleOpen = () => setIsQuickAddOpen(true);
    window.addEventListener(OPEN_QUICK_ADD_EVENT, handleOpen);
    return () => window.removeEventListener(OPEN_QUICK_ADD_EVENT, handleOpen);
  }, [setIsQuickAddOpen]);

  // Global keyboard shortcut listener for Ctrl+K / Cmd+K
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setIsSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  // Mobile navigation items
  const mobileNavItems = [
    {
      label: t.nav.home,
      href: "/dashboard",
      icon: LayoutDashboard,
      svgIcon: "/icons/home.svg",
      isActive: pathname === "/dashboard",
    },
    {
      label: t.nav.transactions,
      href: "/transactions",
      icon: Receipt,
      svgIcon: "/icons/transaction.svg",
      isActive: pathname.startsWith("/transactions"),
    },
    {
      label: t.nav.quickLog,
      isAction: true,
      onClick: () => setIsQuickAddOpen(true),
      icon: Plus,
    },
    {
      label: t.nav.analytics,
      href: "/reports",
      icon: BarChart3,
      svgIcon: "/icons/analytic.svg",
      isActive: pathname.startsWith("/reports"),
    },
    {
      label: t.nav.more,
      isMore: true,
      onClick: () => setIsMoreMenuOpen(true),
      icon: Compass,
      svgIcon: "/icons/more.svg",
      isActive:
        pathname.startsWith("/budget") ||
        pathname.startsWith("/split-bill") ||
        pathname.startsWith("/goals") ||
        pathname.startsWith("/due-center") ||
        pathname.startsWith("/investments") ||
        pathname.startsWith("/recurring") ||
        pathname.startsWith("/accounts") ||
        pathname.startsWith("/debts") ||
        pathname.startsWith("/categories") ||
        pathname.startsWith("/tags") ||
        pathname.startsWith("/net-worth") ||
        pathname.startsWith("/audit-log") ||
        pathname.startsWith("/utilities") ||
        pathname.startsWith("/guide") ||
        pathname.startsWith("/settings"),
    },
  ];

  // Categorized desktop sidebar navigation groups
  const sidebarGroups = [
    {
      title: t.nav.mainMenu,
      items: [
        {
          label: t.nav.home,
          href: "/dashboard",
          icon: LayoutDashboard,
          svgIcon: "/icons/home.svg",
          isActive: pathname === "/dashboard",
        },
        {
          label: t.nav.transactions,
          href: "/transactions",
          icon: Receipt,
          svgIcon: "/icons/transaction.svg",
          isActive: pathname.startsWith("/transactions"),
        },
        {
          label: t.nav.splitBill,
          href: "/split-bill",
          icon: Split,
          svgIcon: "/icons/split-bill.svg",
          isActive: pathname.startsWith("/split-bill"),
        },
        {
          label: t.nav.analytics,
          href: "/reports",
          icon: BarChart3,
          svgIcon: "/icons/analytic.svg",
          isActive: pathname.startsWith("/reports"),
        },
      ],
    },
    {
      title: t.nav.planningDues,
      items: [
        {
          label: t.nav.dueDatesBills,
          href: "/due-center",
          icon: CalendarClock,
          svgIcon: "/icons/due-center.svg",
          isActive: pathname.startsWith("/due-center"),
        },
        {
          label: t.nav.budget,
          href: "/budget",
          icon: PieChart,
          svgIcon: "/icons/budget.svg",
          isActive: pathname.startsWith("/budget"),
        },
        {
          label: t.investments.title,
          href: "/investments",
          icon: TrendingUp,
          svgIcon: "/icons/investment.svg",
          isActive: pathname.startsWith("/investments"),
        },
        {
          label: t.nav.goals,
          href: "/goals",
          icon: Target,
          svgIcon: "/icons/goal.svg",
          isActive: pathname.startsWith("/goals"),
        },
        {
          label: t.nav.recurring,
          href: "/recurring",
          icon: RefreshCw,
          svgIcon: "/icons/recurring.svg",
          isActive: pathname.startsWith("/recurring"),
        },
        {
          label: t.nav.debts,
          href: "/debts",
          icon: Scale,
          svgIcon: "/icons/debt.svg",
          isActive: pathname.startsWith("/debts"),
        },
        {
          label: t.nav.netWorth,
          href: "/net-worth",
          icon: Gem,
          svgIcon: "/icons/net-worth.svg",
          isActive: pathname.startsWith("/net-worth"),
        },
      ],
    },
    {
      title: t.nav.masterDataTools,
      items: [
        {
          label: t.nav.accounts,
          href: "/accounts",
          icon: Wallet,
          svgIcon: "/icons/account.svg",
          isActive: pathname.startsWith("/accounts"),
        },
        {
          label: t.nav.categories,
          href: "/categories",
          icon: Tags,
          svgIcon: "/icons/categories.svg",
          isActive: pathname.startsWith("/categories"),
        },
        {
          label: t.tags.title,
          href: "/tags",
          icon: Hash,
          svgIcon: "/icons/tag.svg",
          isActive: pathname.startsWith("/tags"),
        },
        {
          label: t.nav.utilities,
          href: "/utilities",
          icon: Wrench,
          svgIcon: "/icons/utilities.svg",
          isActive: pathname.startsWith("/utilities"),
        },
        {
          label: t.nav.auditTrail,
          href: "/audit-log",
          icon: History,
          svgIcon: "/icons/audit-log.svg",
          isActive: pathname.startsWith("/audit-log"),
        },
        {
          label: t.nav.guide,
          href: "/guide",
          icon: BookOpen,
          svgIcon: "/icons/guide.svg",
          isActive: pathname.startsWith("/guide"),
        },
        {
          label: t.nav.settings,
          href: "/settings",
          icon: Settings,
          svgIcon: "/icons/setting.svg",
          isActive: pathname.startsWith("/settings"),
        },
      ],
    },
  ];

  return (
    <>
      {/* 1. Mobile Bottom Bar */}
      <nav className="fixed bottom-0 left-0 right-0 z-40 glass-strong pb-safe md:hidden print:hidden rounded-t-3xl">
        <div className="flex items-center justify-around h-16 px-1">
          {mobileNavItems.map((item, idx) => {
            if (item.isAction) {
              return (
                <button
                  key={idx}
                  onClick={item.onClick}
                  className="flex flex-col items-center justify-center -mt-6 celestial-primary w-13 h-13 rounded-full shadow-lg ring-1 ring-border-strong/30 hover:scale-105 active:scale-95 transition-all cursor-pointer"
                  aria-label={item.label}
                >
                  <item.icon className="w-6 h-6 stroke-[2.5]" />
                </button>
              );
            }

            if (item.isMore) {
              return (
                <button
                  key={idx}
                  onClick={item.onClick}
                  className={cn(
                    "flex flex-col items-center justify-center flex-1 py-1.5 text-[10px] font-semibold transition-colors cursor-pointer",
                    item.isActive
                      ? "text-foreground"
                      : "text-foreground-secondary hover:text-foreground",
                  )}
                >
                  <Image
                    src={item.svgIcon!}
                    alt=""
                    width={28}
                    height={28}
                    unoptimized
                    className={cn(
                      "w-7 h-7 mb-0.5 object-contain transition-transform",
                      item.isActive ? "scale-105 opacity-100" : "opacity-80",
                    )}
                  />
                  <span>{item.label}</span>
                </button>
              );
            }

            return (
              <Link
                key={idx}
                href={item.href!}
                className={cn(
                  "flex flex-col items-center justify-center flex-1 py-1.5 text-[10px] font-semibold transition-colors cursor-pointer",
                  item.isActive
                    ? "text-foreground"
                    : "text-foreground-secondary hover:text-foreground",
                )}
              >
                <Image
                  src={item.svgIcon!}
                  alt=""
                  width={28}
                  height={28}
                  unoptimized
                  className={cn(
                    "w-7 h-7 mb-0.5 object-contain transition-transform",
                    item.isActive ? "scale-105 opacity-100" : "opacity-80",
                  )}
                />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </div>
      </nav>

      {/* 2. Modern Desktop Fixed Sidebar */}
      <aside className="hidden md:flex flex-col fixed left-0 top-0 bottom-0 w-64 glass-strong z-40 select-none print:hidden">
        {/* Brand Header */}
        <div className="p-4 flex items-center justify-between border-b border-border">
          <Link href="/dashboard" className="flex items-center gap-2.5 group">
            <Image
              src="/favicon/android-chrome-512x512.png?v=2"
              alt="Pocketly"
              width={28}
              height={28}
              className="w-7 h-7 object-contain"
              priority
            />
            <div className="flex flex-col">
              <span className="font-extrabold text-base tracking-tight text-foreground leading-tight">
                Pocketly
              </span>
              <span className="text-[10px] font-mono text-foreground-secondary leading-none">
                Financial Tracker
              </span>
            </div>
          </Link>
        </div>

        {/* Quick Action & Global Search Buttons */}
        <div className="p-3 pb-2 flex flex-col gap-2">
          {/* Quick Add Button */}
          <button
            type="button"
            onClick={() => setIsQuickAddOpen(true)}
            className="w-full h-9 rounded-xl glass-soft text-xs font-bold transition-all hover:brightness-105 active:scale-[0.98] flex items-center justify-center gap-2 cursor-pointer shadow-xs"
          >
            <Plus className="w-4 h-4 stroke-[2.5]" />
            <span>{t.nav.quickLog}</span>
          </button>

          {/* Global Search Trigger */}
          <button
            type="button"
            onClick={() => setIsSearchOpen(true)}
            className="w-full h-8 px-3 rounded-lg text-xs text-foreground-secondary hover:text-foreground glass hover:glass-strong transition-colors flex items-center justify-between cursor-pointer"
          >
            <div className="flex items-center gap-2">
              <Search className="w-3.5 h-3.5 text-foreground-secondary" />
              <span className="font-medium">{t.common.search}</span>
            </div>
            <kbd className="text-[10px] font-mono px-1 py-0.2 rounded glass text-foreground-secondary">
              ⌘K
            </kbd>
          </button>
        </div>

        {/* Scrollable Navigation Groups */}
        <div className="flex-1 px-3 py-2 overflow-y-auto no-scrollbar flex flex-col gap-4">
          {sidebarGroups.map((group, gIdx) => (
            <div key={gIdx} className="flex flex-col gap-1">
              <span className="px-2.5 text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                {group.title}
              </span>
              <div className="flex flex-col gap-0.5">
                {group.items.map((item, idx) => (
                  <Link
                    key={idx}
                    href={item.href}
                    className={cn(
                      "px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-2.5 transition-colors cursor-pointer",
                      item.isActive
                        ? "glass-soft font-bold"
                        : "text-foreground-secondary hover:glass-soft hover:text-foreground",
                    )}
                  >
                    <Image
                      src={item.svgIcon}
                      alt=""
                      width={20}
                      height={20}
                      unoptimized
                      className="w-5 h-5 shrink-0 object-contain"
                    />
                    <span className="truncate">{item.label}</span>
                  </Link>
                ))}
              </div>
            </div>
          ))}
        </div>

        {/* Footer: Privacy, Language, Theme & Logout */}
        <div className="p-3 glass flex flex-col gap-2">
          <div className="flex items-center justify-between gap-1.5">
            <PrivacyToggle />
            <div className="flex items-center gap-1.5">
              <LanguageToggle />
              <ThemeToggle />
            </div>
          </div>

          <form action={logout}>
            <button
              type="submit"
              className="w-full flex items-center justify-center gap-2 py-2 rounded-lg celestial-destructive-chip font-bold text-xs hover:opacity-90 transition-colors border cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              <span>{t.nav.signOut}</span>
            </button>
          </form>
        </div>
      </aside>

      {/* 3. More Slide-over Sheet (Mobile) */}
      <MobileMoreSheet
        isOpen={isMoreMenuOpen}
        pathname={pathname}
        onClose={() => setIsMoreMenuOpen(false)}
        onOpenSearch={() => setIsSearchOpen(true)}
      />

      {/* 4. Global Search Modal */}
      <GlobalSearch
        isOpen={isSearchOpen}
        onClose={() => setIsSearchOpen(false)}
        accounts={accounts}
        categories={categories}
        transactions={transactions}
        debts={debts}
        allTags={allTags}
      />

      {/* 5. Quick Add Bottom Sheet */}
      <QuickAddSheet
        isOpen={isQuickAddOpen}
        onClose={handleQuickAddClose}
        accounts={accounts}
        categories={categories}
        mostUsedCategoryByAccount={mostUsedCategoryByAccount}
        initialAllTags={allTags}
        initialRates={rates}
        initialRatesAsOf={ratesAsOf}
      />
    </>
  );
}
