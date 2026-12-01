"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";

import { ThemeToggle } from "@/components/layout/theme-toggle";
import { Button } from "@/components/ui/button";
import { ExportDataCard } from "@/components/settings/export-data-card";
import { AppLockCard } from "@/components/settings/app-lock-card";
import { PrivacyScreenCard } from "@/components/settings/privacy-screen-card";
import { logout } from "@/actions/auth";
import {
  fetchAndSaveForexRates,
  getLatestForexRates,
} from "@/actions/exchange-rate";
import {
  formatCurrency,
  ForexRatesMap,
  DEFAULT_FALLBACK_RATES,
  getCrossRate,
} from "@/lib/utils/currency";
import {
  setPreferredCurrency,
  usePreferredCurrency,
} from "@/lib/storage/preferred-currency";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { CURRENCY_LIST, CurrencyCode } from "@/lib/constants/currencies";
import { useLanguage } from "@/lib/i18n/language-context";
import {
  RefreshCw,
  LogOut,
  Check,
  Globe,
  BookOpen,
  ArrowRight,
  History,
  Coins,
  Loader2,
} from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { toast } from "sonner";

interface SettingsViewProps {
  userEmail: string;
}

export function SettingsView({ userEmail }: SettingsViewProps) {
  const { language, setLanguage, t } = useLanguage();
  const [forexRates, setForexRates] = useState<ForexRatesMap>(
    DEFAULT_FALLBACK_RATES,
  );
  const displayCurrency = usePreferredCurrency();
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncSuccess, setSyncSuccess] = useState(false);
  const [lastSyncTime, setLastSyncTime] = useState<number | null>(null);
  const [isResettingDemo, setIsResettingDemo] = useState(false);

  useEffect(() => {
    getLatestForexRates().then(setForexRates);
  }, []);

  const handleSelectDisplayCurrency = (code: CurrencyCode) => {
    setPreferredCurrency(code);
  };

  const handleSyncRate = async () => {
    if (lastSyncTime && Date.now() - lastSyncTime < 30000) {
      toast.success(t.settings.ratesUpToDate);
      return;
    }

    setIsSyncing(true);
    setSyncSuccess(false);
    try {
      const newRates = await fetchAndSaveForexRates();
      setForexRates(newRates);
      setLastSyncTime(Date.now());
      setSyncSuccess(true);
      toast.success(t.settings.ratesUpdated);
      setTimeout(() => setSyncSuccess(false), 3000);
    } catch {
      toast.error(t.settings.ratesFailed);
    } finally {
      setIsSyncing(false);
    }
  };

  const sgdToIdr = getCrossRate("SGD", "IDR", forexRates);
  const displayEmail =
    userEmail || t.settings.authenticatedUser || "Pengguna";

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-foreground">
          {t.settings.title}
        </h1>
        <p className="text-sm text-foreground-secondary leading-relaxed">
          {t.settings.subtitle}
        </p>
      </div>

      <section
        aria-label={t.settings.sessionTitle}
        className="rounded-2xl glass p-4 sm:p-5"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-foreground-secondary">
              {t.settings.sessionTitle}
            </p>
            <p className="mt-1 truncate text-sm sm:text-base font-semibold text-foreground">
              {displayEmail}
            </p>
          </div>

          <form action={logout} className="shrink-0">
            <Button
              type="submit"
              variant="outline"
              size="sm"
              className="w-full sm:w-auto gap-1.5 border-destructive/30 text-destructive hover:bg-destructive-muted hover:text-destructive"
            >
              <LogOut className="w-3.5 h-3.5" />
              {t.settings.signOutBtn}
            </Button>
          </form>
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <div className="px-1">
          <h2 className="text-[11px] font-bold uppercase tracking-[0.18em] text-foreground-secondary">
            {t.settings.sectionPreferences}
          </h2>
        </div>

        <div className="flex flex-col gap-3">
          <div className="p-4 sm:p-5 rounded-xl glass flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-surface-subtle border border-border text-foreground flex items-center justify-center shrink-0">
                <Coins className="w-4 h-4" />
              </div>
              <div className="flex flex-col min-w-0">
                <h3 className="text-sm font-semibold text-foreground">
                  {t.settings.primaryCurrencyTitle}
                </h3>
                <p className="text-xs text-foreground-secondary">
                  {t.settings.primaryCurrencyDesc}
                </p>
              </div>
            </div>

            <div className="w-full sm:w-52 shrink-0">
              <Select
                value={displayCurrency}
                onValueChange={(val) =>
                  handleSelectDisplayCurrency(val as CurrencyCode)
                }
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CURRENCY_LIST.map((curr) => (
                    <SelectItem key={curr.code} value={curr.code}>
                      <span className="flex items-center gap-1.5">
                        <span className="font-bold">{curr.code}</span>
                        <span className="text-[11px] text-foreground-secondary font-normal truncate">
                          ({curr.name})
                        </span>
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="p-4 sm:p-5 rounded-xl glass flex flex-col gap-4">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-foreground">
                  {t.settings.exchangeRateTitle}
                </h3>
                <p className="text-xs text-foreground-secondary mt-0.5">
                  {t.settings.forexMatrixDesc}
                </p>
              </div>

              <Button
                size="sm"
                variant="outline"
                onClick={handleSyncRate}
                disabled={isSyncing}
                className="gap-1.5 shrink-0 whitespace-nowrap self-start sm:self-auto"
              >
                {isSyncing ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>{t.settings.syncLiveRate}</span>
                  </>
                ) : syncSuccess ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-success" />
                    <span>{t.settings.syncedSuccess}</span>
                  </>
                ) : (
                  <>
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>{t.settings.syncLiveRate}</span>
                  </>
                )}
              </Button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 font-mono text-xs">
              <div className="p-3 rounded-xl bg-surface-subtle/50 border border-border/60 flex flex-col">
                <span className="text-[10px] font-sans font-bold uppercase tracking-wider text-foreground-secondary">
                  USD / IDR
                </span>
                <span className="font-bold text-foreground mt-1">
                  1 USD = {formatCurrency(forexRates.IDR || 16200, "IDR")}
                </span>
              </div>

              <div className="p-3 rounded-xl bg-surface-subtle/50 border border-border/60 flex flex-col">
                <span className="text-[10px] font-sans font-bold uppercase tracking-wider text-foreground-secondary">
                  USD / SGD
                </span>
                <span className="font-bold text-foreground mt-1">
                  1 USD = {formatCurrency(forexRates.SGD || 1.34, "SGD")}
                </span>
              </div>

              <div className="p-3 rounded-xl bg-surface-subtle/50 border border-border/60 flex flex-col">
                <span className="text-[10px] font-sans font-bold uppercase tracking-wider text-foreground-secondary">
                  SGD / IDR (Cross)
                </span>
                <span className="font-bold text-success mt-1">
                  1 SGD = {formatCurrency(sgdToIdr, "IDR")}
                </span>
              </div>
            </div>
          </div>

          <div className="p-4 sm:p-5 rounded-xl glass flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-surface-subtle border border-border text-foreground flex items-center justify-center shrink-0">
                <Globe className="w-4 h-4" />
              </div>
              <div className="flex flex-col min-w-0">
                <h3 className="text-sm font-semibold text-foreground">
                  {t.settings.languageTitle}
                </h3>
                <p className="text-xs text-foreground-secondary">
                  {t.settings.languageDesc}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 w-full sm:w-auto p-1 bg-surface-subtle/60 border border-border/60 rounded-xl shrink-0">
              <button
                type="button"
                onClick={() => setLanguage("id")}
                className={cn(
                  "px-3.5 py-2 rounded-lg text-xs whitespace-nowrap transition-all cursor-pointer font-medium text-center",
                  language === "id"
                    ? "gloss-strong text-foreground font-bold shadow-sm"
                    : "text-foreground-secondary hover:text-foreground",
                )}
              >
                Bahasa Indonesia
              </button>
              <button
                type="button"
                onClick={() => setLanguage("en")}
                className={cn(
                  "px-3.5 py-2 rounded-lg text-xs whitespace-nowrap transition-all cursor-pointer font-medium text-center",
                  language === "en"
                    ? "gloss-strong text-foreground font-bold shadow-sm"
                    : "text-foreground-secondary hover:text-foreground",
                )}
              >
                English
              </button>
            </div>
          </div>

          <div className="p-4 sm:p-5 rounded-xl glass flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-foreground">
                {t.settings.themeTitle}
              </h3>
              <p className="text-xs text-foreground-secondary">
                {t.settings.themeDesc}
              </p>
            </div>
            <ThemeToggle showLabels className="w-full sm:w-auto" />
          </div>
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <div className="px-1">
          <h2 className="text-[11px] font-bold uppercase tracking-[0.18em] text-foreground-secondary">
            {t.settings.sectionSecurity}
          </h2>
        </div>
        <div className="flex flex-col gap-3">
          <AppLockCard userEmail={userEmail} />
          <PrivacyScreenCard />
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <div className="px-1">
          <h2 className="text-[11px] font-bold uppercase tracking-[0.18em] text-foreground-secondary">
            {t.settings.sectionData}
          </h2>
        </div>
        <div className="flex flex-col gap-3">
          <div className="p-4 sm:p-5 rounded-xl glass flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-surface-subtle border border-border text-foreground flex items-center justify-center shrink-0">
                <History className="w-4 h-4" />
              </div>
              <div className="flex flex-col min-w-0">
                <h3 className="text-sm font-semibold text-foreground">
                  {t.auditLog.auditShortcutCardTitle}
                </h3>
                <p className="text-xs text-foreground-secondary">
                  {t.auditLog.auditShortcutCardDesc}
                </p>
              </div>
            </div>

            <Link
              href="/audit-log"
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl gloss-strong text-xs font-bold transition-colors hover:brightness-105 shrink-0 whitespace-nowrap cursor-pointer"
            >
              <span>{t.auditLog.openAuditBtn}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          <div className="p-4 sm:p-5 rounded-xl glass flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-surface-subtle border border-border text-foreground flex items-center justify-center shrink-0">
                <BookOpen className="w-4 h-4" />
              </div>
              <div className="flex flex-col min-w-0">
                <h3 className="text-sm font-semibold text-foreground">
                  {t.settings.guideTitle}
                </h3>
                <p className="text-xs text-foreground-secondary">
                  {t.settings.guideDesc}
                </p>
              </div>
            </div>

            <Link
              href="/guide"
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl gloss-strong text-xs font-bold transition-colors hover:brightness-105 shrink-0 whitespace-nowrap cursor-pointer"
            >
              <span>{t.settings.openGuideBtn}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          <ExportDataCard />
        </div>
      </section>

      {userEmail?.toLowerCase() === "demo@pocketly.app" && (
        <section className="flex flex-col gap-3">
          <div className="px-1">
            <h2 className="text-[11px] font-bold uppercase tracking-[0.18em] text-foreground-secondary">
              {t.settings.sectionAccount}
            </h2>
          </div>
          <div className="p-4 sm:p-5 rounded-xl bg-warning-muted border border-warning/30 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-2">
                <RefreshCw className="w-4 h-4 text-warning" />
                <h3 className="text-sm font-semibold text-warning">
                  {t.settings.demoResetTitle}
                </h3>
              </div>
              <p className="text-xs text-warning/80 max-w-md">
                {t.settings.demoResetDesc}
              </p>
            </div>

            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={isResettingDemo}
              onClick={async () => {
                if (isResettingDemo) return;
                setIsResettingDemo(true);
                const loadingId = toast.loading(t.settings.demoResetting);
                try {
                  const { seedDemoData } = await import("@/actions/seed-demo");
                  const res = await seedDemoData();
                  toast.dismiss(loadingId);
                  if (res.success) {
                    toast.success(t.settings.demoResetSuccess);
                    window.location.reload();
                    return;
                  }
                  toast.error(res.error || "Gagal mereset data demo");
                } catch (err) {
                  toast.dismiss(loadingId);
                  toast.error(
                    (err as Error).message || "Gagal mereset data demo",
                  );
                } finally {
                  setIsResettingDemo(false);
                }
              }}
              className="border-warning/40 text-warning hover:bg-warning-muted shrink-0 font-bold"
            >
              {isResettingDemo ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>{t.settings.demoResetting}</span>
                </>
              ) : (
                t.settings.demoResetBtn
              )}
            </Button>
          </div>
        </section>
      )}
    </div>
  );
}
