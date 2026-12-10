"use client";

import React, { useState, useEffect, useMemo } from "react";
import Link from "next/link";

import { ThemeToggle } from "@/components/layout/theme-toggle";
import { Button } from "@/components/ui/button";
import { ExportDataCard } from "@/components/settings/export-data-card";
import { AppLockCard } from "@/components/settings/app-lock-card";
import { PockyPresenceCard } from "@/components/settings/pocky-presence-card";
import { logout } from "@/actions/auth";
import {
  fetchAndSaveForexRates,
  getLatestForexRatesWithMeta,
} from "@/actions/exchange-rate";
import { updateUserSettings } from "@/actions/user-settings";
import type { ForexRatesMeta } from "@/actions/exchange-rate";
import {
  formatSmartForexPair,
  type ForexRatesMap,
} from "@/lib/utils/currency";
import {
  setPreferredCurrency,
  syncPreferredCurrencyFromServer,
  usePreferredCurrency,
} from "@/lib/storage/preferred-currency";
import {
  setFxShowAll,
  useFxShowAll,
} from "@/lib/storage/exchange-rate-preferences";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { getCurrencyConfig, getCurrencyOptions, normalizeCurrencyCode, CurrencyCode } from "@/lib/constants/currencies";
import { DEFAULT_TIME_ZONE, isValidTimeZone, TIMEZONE_COOKIE_NAME } from "@/lib/utils/date";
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
  Clock,
} from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { toast } from "sonner";

interface SettingsViewProps {
  userEmail: string;
  initialTimezone?: string;
  initialPreferredCurrency?: string;
  initialFxMeta?: ForexRatesMeta;
  activeCurrencies?: string[];
}

function getTimeZoneOptions(): string[] {
  try {
    const intl = Intl as unknown as { supportedValuesOf?: (key: string) => string[] };
    const supported = intl.supportedValuesOf?.("timeZone");
    if (Array.isArray(supported) && supported.length > 0) return supported;
  } catch {
    // Fallback below
  }
  return [
    "UTC",
    "Asia/Jakarta",
    "Asia/Makassar",
    "Asia/Jayapura",
    "Asia/Singapore",
    "Asia/Kuala_Lumpur",
    "Asia/Bangkok",
    "Asia/Tokyo",
    "Australia/Sydney",
    "Europe/London",
    "America/New_York",
    "America/Los_Angeles",
  ];
}

export function SettingsView({
  userEmail,
  initialTimezone,
  initialPreferredCurrency,
  initialFxMeta,
  activeCurrencies = [],
}: SettingsViewProps) {
  const { language, setLanguage, t } = useLanguage();
  const [forexRates, setForexRates] = useState<ForexRatesMap>(
    initialFxMeta?.rates || { USD: 1 },
  );
  const [fxMeta, setFxMeta] = useState<ForexRatesMeta | null>(initialFxMeta ?? null);
  const displayCurrency = usePreferredCurrency();
  const fxShowAll = useFxShowAll();
  const currencyOptions = getCurrencyOptions([displayCurrency]);
  const [timezone, setTimezone] = useState(
    initialTimezone && isValidTimeZone(initialTimezone) ? initialTimezone : DEFAULT_TIME_ZONE,
  );
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncSuccess, setSyncSuccess] = useState(false);
  const [lastSyncTime, setLastSyncTime] = useState<number | null>(null);
  const [isResettingDemo, setIsResettingDemo] = useState(false);

  const timeZoneOptions = useMemo(() => {
    const opts = getTimeZoneOptions();
    if (timezone && !opts.includes(timezone)) return [timezone, ...opts];
    return opts;
  }, [timezone]);

  useEffect(() => {
    if (initialPreferredCurrency) {
      syncPreferredCurrencyFromServer(initialPreferredCurrency);
    }
  }, [initialPreferredCurrency]);

  useEffect(() => {
    if (!initialTimezone || !isValidTimeZone(initialTimezone)) return;
    try {
      const match = document.cookie.split("; ").find((c) => c.startsWith(`${TIMEZONE_COOKIE_NAME}=`));
      const current = match ? decodeURIComponent(match.slice(TIMEZONE_COOKIE_NAME.length + 1)) : null;
      if (current !== initialTimezone) {
        document.cookie = `${TIMEZONE_COOKIE_NAME}=${encodeURIComponent(initialTimezone)}; path=/; max-age=31536000; SameSite=Lax`;
      }
    } catch {}
  }, [initialTimezone]);

  useEffect(() => {
    if (initialFxMeta?.rates) return;
    getLatestForexRatesWithMeta()
      .then((meta) => {
        setForexRates(meta.rates);
        setFxMeta(meta);
      })
      .catch(() => {});
  }, [initialFxMeta]);

  const handleSelectDisplayCurrency = async (code: CurrencyCode) => {
    setPreferredCurrency(code);
    try {
      const res = await updateUserSettings({ preferredDisplayCurrency: code });
      if (!res.success) {
        toast.error(res.error || t.settings.ratesFailed);
      }
    } catch {
      // keep local preference as fast source
    }
  };

  const handleTimezoneChange = async (nextTz: string) => {
    const normalized = isValidTimeZone(nextTz) ? nextTz : DEFAULT_TIME_ZONE;
    setTimezone(normalized);
    try {
      localStorage.setItem("pocketly_tz_manual", "1");
      document.cookie = `${TIMEZONE_COOKIE_NAME}=${encodeURIComponent(normalized)}; path=/; max-age=31536000; SameSite=Lax`;
    } catch {}
    try {
      const res = await updateUserSettings({ timezone: normalized });
      if (!res.success) {
        toast.error(res.error || t.settings.ratesFailed);
      }
      // No router.refresh(): the action revalidates the layout for the
      // next navigation, and this page already reflects the new zone via
      // local state + cookie above.
    } catch {
      // ignore
    }
  };

  const handleSyncRate = async () => {
    if (lastSyncTime && Date.now() - lastSyncTime < 30000) {
      toast.success(t.settings.ratesUpToDate);
      return;
    }

    setIsSyncing(true);
    setSyncSuccess(false);
    try {
      const meta = await fetchAndSaveForexRates();
      setForexRates(meta.rates);
      setFxMeta(meta);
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

  const activeSet = useMemo(() => new Set(activeCurrencies.map((c) => normalizeCurrencyCode(c))), [activeCurrencies]);

  const rateEntries = useMemo(() => {
    const entries = Object.entries(forexRates || {})
      .map(([code, rate]) => ({ code: normalizeCurrencyCode(code), rate: Number(rate) }))
      .filter((entry) => entry.code && entry.code !== "USD" && Number.isFinite(entry.rate) && entry.rate > 0);

    const seen = new Set<string>();
    const deduped = entries.filter((entry) => {
      if (seen.has(entry.code)) return false;
      seen.add(entry.code);
      return true;
    });

    // Show-all off: only the user's own currencies. On: every currency,
    // with the user's own sorted first (one list, no separate sections).
    const visible = deduped.filter(
      (entry) =>
        entry.code !== displayCurrency &&
        (fxShowAll || activeSet.has(entry.code)),
    );

    visible.sort((a, b) => {
      if (fxShowAll) {
        const aRank = activeSet.has(a.code) ? 0 : 1;
        const bRank = activeSet.has(b.code) ? 0 : 1;
        if (aRank !== bRank) return aRank - bRank;
      }
      return a.code.localeCompare(b.code);
    });

    return visible;
  }, [forexRates, displayCurrency, activeSet, fxShowAll]);

  const displayEmail =
    userEmail || t.settings.authenticatedUser || "Pengguna";

  return (
    <div className="flex flex-col gap-6">
      <div className="min-w-0">
        <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-foreground">
          {t.settings.title}
        </h1>
        <p className="text-sm text-foreground-secondary mt-1">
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
              <SearchableSelect
                value={displayCurrency}
                onValueChange={(val) =>
                  handleSelectDisplayCurrency(val as CurrencyCode)
                }
                options={currencyOptions.map((c) => ({ value: c.code, label: c.label }))}
                placeholder={t.settings.primaryCurrencyTitle}
                searchPlaceholder={t.settings.primaryCurrencyTitle}
              />
            </div>
          </div>

          <div className="p-4 sm:p-5 rounded-xl glass flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-surface-subtle border border-border text-foreground flex items-center justify-center shrink-0">
                <Clock className="w-4 h-4" />
              </div>
              <div className="flex flex-col min-w-0">
                <h3 className="text-sm font-semibold text-foreground">
                  {t.settings.timezoneTitle}
                </h3>
                <p className="text-xs text-foreground-secondary">
                  {t.settings.timezoneDesc}
                </p>
              </div>
            </div>
            <div className="w-full sm:w-64 shrink-0">
              <SearchableSelect
                value={timezone}
                onValueChange={(v) => void handleTimezoneChange(v)}
                options={timeZoneOptions.map((tz) => ({ value: tz, label: tz }))}
                placeholder={t.settings.timezonePlaceholder}
                searchPlaceholder={language === "en" ? "Search timezone..." : "Cari timezone..."}
                emptyText={language === "en" ? "Timezone not found" : "Timezone tidak ditemukan"}
                showSearch
                minSearchItems={1}
              />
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
                <p className="mt-1 text-[11px] text-foreground-secondary">
                  {fxMeta?.asOf
                    ? `${t.settings.asOf} ${new Date(fxMeta.asOf).toLocaleString(language === "id" ? "id-ID" : "en-US")} • ${fxMeta.source || "—"}`
                    : t.settings.neverSynced}
                </p>
              </div>

              <Button
                size="sm"
                variant="outline"
                onClick={handleSyncRate}
                disabled={isSyncing}
                aria-label={t.settings.syncLiveRate}
                title={syncSuccess ? t.settings.syncedSuccess : t.settings.syncLiveRate}
                className="h-9 w-9 p-0 shrink-0 self-start flex items-center justify-center"
              >
                {isSyncing ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : syncSuccess ? (
                  <Check className="w-4 h-4 text-success" />
                ) : (
                  <RefreshCw className="w-4 h-4" />
                )}
              </Button>
            </div>

            <div className="flex items-center justify-between gap-3 border-t border-border/60 pt-3">
              <div className="min-w-0">
                <p className="text-xs font-bold text-foreground">{t.settings.fxShowAllTitle}</p>
                <p className="text-[11px] text-foreground-secondary mt-0.5">{t.settings.fxShowAllDesc}</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={fxShowAll}
                aria-label={t.settings.fxShowAllTitle}
                onClick={() => setFxShowAll(!fxShowAll)}
                className="shrink-0 cursor-pointer"
              >
                <span
                  className={cn(
                    "relative block h-5 w-9 shrink-0 rounded-full border transition-colors",
                    fxShowAll
                      ? "gloss-strong border border-primary/20"
                      : "glass-soft",
                  )}
                >
                  <span
                    className={cn(
                      "absolute top-0.5 h-3.5 w-3.5 rounded-full transition-all",
                      fxShowAll
                        ? "left-[18px] bg-surface-inverse"
                        : "left-0.5 bg-foreground-muted",
                    )}
                  />
                </span>
              </button>
            </div>

            <div className="flex flex-col">
              {rateEntries.length === 0 ? (
                <div className="py-3 text-xs text-foreground-secondary border-t border-border/60">
                  {language === "en" ? "No exchange rates available." : "Belum ada kurs yang tersedia."}
                </div>
              ) : (
                <div className="flex flex-col divide-y divide-border/60 border-t border-border/60">
                  {rateEntries.slice(0, 3).map(({ code }) => {
                    const config = getCurrencyConfig(code);
                    const pairText = formatSmartForexPair(displayCurrency, code, forexRates);
                    return (
                      <div key={code} className="flex items-center justify-between gap-3 py-2.5">
                        <div className="min-w-0">
                          <span className="text-xs font-bold uppercase tracking-wider text-foreground">
                            {code}
                          </span>
                          <p className="text-[11px] text-foreground-secondary truncate">
                            {config.name}
                          </p>
                        </div>
                        <div className="font-mono text-xs sm:text-sm font-semibold text-foreground whitespace-nowrap">
                          {pairText}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
              <Link
                href="/settings/exchange-rates"
                className="mt-2 inline-flex items-center justify-between gap-1.5 px-1 py-2 text-xs font-semibold text-foreground-secondary hover:text-foreground transition-colors"
              >
                {t.settings.viewAllRates}
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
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

          <PockyPresenceCard />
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
          <div className="p-4 sm:p-5 rounded-xl bg-warning-muted text-warning border border-warning/20 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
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
              className="border-warning/30 text-warning hover:bg-warning-muted shrink-0 font-bold"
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
