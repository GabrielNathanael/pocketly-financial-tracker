"use client";

import React, { useState, useEffect, useMemo, useSyncExternalStore } from "react";
import Link from "next/link";

import { ThemeToggle } from "@/components/layout/theme-toggle";
import { Button } from "@/components/ui/button";
import { ExportDataCard } from "@/components/settings/export-data-card";
import { ImportDataCard } from "@/components/settings/import-data-card";
import { MutationImportCard } from "@/components/settings/mutation-import-card";
import { AppLockCard } from "@/components/settings/app-lock-card";
import { PushNotificationsCard } from "@/components/settings/push-notifications-card";
import { PockyPresenceCard } from "@/components/settings/pocky-presence-card";
import { PockyAiSettingsCard } from "@/components/settings/pocky-ai-settings-card";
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
import { SegmentedSwitch } from "@/components/ui/segmented-switch";
import { getCurrencyConfig, getCurrencyOptions, normalizeCurrencyCode, CurrencyCode } from "@/lib/constants/currencies";
import { DEFAULT_TIME_ZONE, formatDateTime, isValidTimeZone, TIMEZONE_COOKIE_NAME } from "@/lib/utils/date";
import { useLanguage } from "@/lib/i18n/language-context";
import {
  RefreshCw,
  LogOut,
  Check,
  Globe,
  BookOpen,
  ArrowRight,
  History,
  Banknote,
  Loader2,
  Clock,
  Search,
  X,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";

const AUTO_TIMEZONE_VALUE = "__auto__";

const subscribeDeviceTimezone = () => () => {};
let cachedDeviceTimezone: string | null | undefined;
function getDeviceTimezoneSnapshot(): string | null {
  if (cachedDeviceTimezone === undefined) {
    try {
      const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
      cachedDeviceTimezone =
        detected && isValidTimeZone(detected) ? detected : null;
    } catch {
      cachedDeviceTimezone = null;
    }
  }
  return cachedDeviceTimezone;
}

interface SettingsViewProps {
  userEmail: string;
  initialTimezone?: string;
  initialTimezoneManual?: string | null;
  initialTimezoneDetected?: string | null;
  initialPreferredCurrency?: string;
  initialBirthDate?: string | null;
  initialFxMeta?: ForexRatesMeta;
  initialFxShowAll?: boolean;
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
  initialTimezoneManual,
  initialTimezoneDetected,
  initialPreferredCurrency,
  initialBirthDate,
  initialFxMeta,
  initialFxShowAll,
  activeCurrencies = [],
}: SettingsViewProps) {
  const { language, setLanguage, t } = useLanguage();
  const [forexRates, setForexRates] = useState<ForexRatesMap>(
    initialFxMeta?.rates || { USD: 1 },
  );
  const [fxMeta, setFxMeta] = useState<ForexRatesMeta | null>(initialFxMeta ?? null);
  const displayCurrency = usePreferredCurrency();
  const fxShowAll = useFxShowAll(initialFxShowAll);
  const currencyOptions = getCurrencyOptions([displayCurrency]);
  const [timezone, setTimezone] = useState(
    initialTimezoneManual && isValidTimeZone(initialTimezoneManual)
      ? initialTimezoneManual
      : AUTO_TIMEZONE_VALUE,
  );
  // Zone the Automatic option follows on this device. The server
  // snapshot seeds from the stored detected zone (matches SSR); after
  // hydration the live device zone wins so another device shows its own.
  const serverDeviceTimezone =
    initialTimezoneDetected && isValidTimeZone(initialTimezoneDetected)
      ? initialTimezoneDetected
      : !initialTimezoneManual &&
          initialTimezone &&
          isValidTimeZone(initialTimezone)
        ? initialTimezone
        : null;
  const liveDeviceTimezone = useSyncExternalStore(
    subscribeDeviceTimezone,
    getDeviceTimezoneSnapshot,
    () => serverDeviceTimezone,
  );
  const deviceTimezone = liveDeviceTimezone ?? serverDeviceTimezone;
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncSuccess, setSyncSuccess] = useState(false);
  const [lastSyncTime, setLastSyncTime] = useState<number | null>(null);
  const [isResettingDemo, setIsResettingDemo] = useState(false);

  const timeZoneOptions = useMemo(() => {
    const opts = getTimeZoneOptions();
    const manualZone = timezone !== AUTO_TIMEZONE_VALUE ? timezone : null;
    if (manualZone && !opts.includes(manualZone)) return [manualZone, ...opts];
    return opts;
  }, [timezone]);

  const autoTimezoneLabel = deviceTimezone
    ? `${t.settings.timezoneAutoOption} (${deviceTimezone})`
    : t.settings.timezoneAutoOption;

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
      } else {
        toast.success(t.settings.settingsSaved);
      }
    } catch {
      // keep local preference as fast source
    }
  };

  const handleTimezoneChange = async (nextTz: string) => {
    if (nextTz === AUTO_TIMEZONE_VALUE) {
      // Back to auto: clear the manual choice account-wide, follow device.
      setTimezone(AUTO_TIMEZONE_VALUE);
      const deviceTz = Intl.DateTimeFormat().resolvedOptions().timeZone || DEFAULT_TIME_ZONE;
      if (isValidTimeZone(deviceTz)) cachedDeviceTimezone = deviceTz;
      try {
        localStorage.removeItem("pocketly_tz_manual");
        document.cookie = `${TIMEZONE_COOKIE_NAME}=${encodeURIComponent(deviceTz)}; path=/; max-age=31536000; SameSite=Lax`;
      } catch {}
      try {
        const res = await updateUserSettings({
          timezoneManual: null,
          timezoneDetected: deviceTz,
        });
        if (!res.success) {
          toast.error(res.error || t.settings.ratesFailed);
        } else {
          toast.success(t.settings.settingsSaved);
        }
      } catch {
        // ignore
      }
      return;
    }
    const normalized = isValidTimeZone(nextTz) ? nextTz : DEFAULT_TIME_ZONE;
    setTimezone(normalized);
    try {
      localStorage.setItem("pocketly_tz_manual", "1");
      document.cookie = `${TIMEZONE_COOKIE_NAME}=${encodeURIComponent(normalized)}; path=/; max-age=31536000; SameSite=Lax`;
    } catch {}
    try {
      const res = await updateUserSettings({ timezoneManual: normalized });
      if (!res.success) {
        toast.error(res.error || t.settings.ratesFailed);
      } else {
        toast.success(t.settings.settingsSaved);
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

  const [settingsQuery, setSettingsQuery] = useState("");
  const normalizedSettingsQuery = settingsQuery.trim().toLowerCase();
  const matchesSettings = (...keywords: string[]) =>
    normalizedSettingsQuery.length === 0 ||
    keywords.some((k) => k.toLowerCase().includes(normalizedSettingsQuery)) ||
    keywords.some((k) => normalizedSettingsQuery.split(/\s+/).every((token) => k.toLowerCase().includes(token)));

  const sectionNav = [
    { id: "settings-account", label: t.settings.sessionTitle },
    { id: "settings-preferences", label: t.settings.sectionPreferences },
    { id: "settings-security", label: t.settings.sectionSecurity },
    { id: "settings-ai", label: language === "id" ? "AI & Privasi" : "AI & Privacy" },
    { id: "settings-data", label: t.settings.sectionData },
  ];

  const displayEmail =
    userEmail || t.settings.authenticatedUser || "Pengguna";

  const fxAsOf = fxMeta?.asOf ?? null;
  const fxAsOfValid =
    fxAsOf !== null && !Number.isNaN(new Date(fxAsOf).getTime()) ? fxAsOf : null;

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

      <div className="flex flex-col gap-3">
        <div className="relative">
          <Input
            type="text"
            value={settingsQuery}
            onChange={(e) => setSettingsQuery(e.target.value)}
            placeholder={language === "id" ? "Cari pengaturan..." : "Search settings..."}
            aria-label={language === "id" ? "Cari pengaturan" : "Search settings"}
            leftIcon={<Search className="w-4 h-4" />}
            className="glass-soft pl-10 pr-10 py-2.5 rounded-full text-xs font-medium"
          />
          {settingsQuery && (
            <button
              type="button"
              onClick={() => setSettingsQuery("")}
              aria-label={t.utilities.toolsSearchClear}
              className="z-10 absolute right-3 top-1/2 -translate-y-1/2 flex items-center justify-center w-6 h-6 rounded-full text-foreground-secondary hover:text-foreground transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
        <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
          {sectionNav.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => document.getElementById(s.id)?.scrollIntoView({ behavior: "smooth", block: "start" })}
              className="shrink-0 rounded-full glass-soft px-3 py-1.5 text-[11px] font-semibold text-foreground-secondary hover:text-foreground transition-colors cursor-pointer"
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      <section
        id="settings-account"
        aria-label={t.settings.sessionTitle}
        className={`rounded-2xl glass p-4 sm:p-5 ${matchesSettings("akun account sesi session email logout keluar sign out profil profile", t.settings.sessionTitle) ? "" : "hidden"}`}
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
              className="w-full sm:w-auto gap-1.5 border-destructive/30 text-destructive hover:bg-destructive/12 hover:text-destructive"
            >
              <LogOut className="w-3.5 h-3.5" />
              {t.settings.signOutBtn}
            </Button>
          </form>
        </div>
      </section>

      <section id="settings-preferences" className={`flex flex-col gap-3 ${matchesSettings("preferensi preferences mata uang currency zona waktu timezone tema theme bahasa language kurs exchange rate fx tampilkan semua show all", t.settings.sectionPreferences) ? "" : "hidden"}`}>
        <div className="px-1">
          <h2 className="text-[11px] font-bold uppercase tracking-[0.18em] text-foreground-secondary">
            {t.settings.sectionPreferences}
          </h2>
        </div>

        <div className="flex flex-col gap-3">
          <div className="p-4 sm:p-5 rounded-xl glass flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-surface-subtle border border-border text-foreground flex items-center justify-center shrink-0">
                <Banknote className="w-4 h-4" />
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
                options={[
                  { value: AUTO_TIMEZONE_VALUE, label: autoTimezoneLabel },
                  ...timeZoneOptions.map((tz) => ({ value: tz, label: tz })),
                ]}
                placeholder={t.settings.timezonePlaceholder}
                searchPlaceholder={language === "en" ? "Search timezone..." : "Cari timezone..."}
                emptyText={language === "en" ? "Timezone not found" : "Timezone tidak ditemukan"}
                showSearch
                minSearchItems={1}
              />
            </div>
          </div>

          <div className="p-4 sm:p-5 rounded-xl glass flex flex-col gap-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-foreground">
                  {t.settings.exchangeRateTitle}
                </h3>
                <p className="text-xs text-foreground-secondary mt-0.5">
                  {t.settings.forexMatrixDesc}
                </p>
                {fxAsOfValid ? (
                  <p className="mt-1.5 flex flex-col gap-0.5 text-[11px] text-foreground-secondary">
                    <span>
                      {t.settings.asOf}{" "}
                      <time dateTime={fxAsOfValid} className="font-medium text-foreground">
                        {formatDateTime(fxAsOfValid, language)}
                      </time>
                    </span>
                    <span>
                      {t.settings.rateSource}:{" "}
                      <span className="font-medium text-foreground break-all">
                        {fxMeta?.source || "—"}
                      </span>
                    </span>
                  </p>
                ) : (
                  <p className="mt-1 text-[11px] text-foreground-secondary">
                    {t.settings.neverSynced}
                  </p>
                )}
              </div>

              <Button
                size="sm"
                variant="outline"
                onClick={handleSyncRate}
                disabled={isSyncing}
                aria-label={t.settings.syncLiveRate}
                title={syncSuccess ? t.settings.syncedSuccess : t.settings.syncLiveRate}
                className="h-10 w-full shrink-0 gap-1.5 sm:h-9 sm:w-auto"
              >
                {isSyncing ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : syncSuccess ? (
                  <Check className="w-4 h-4 text-success" />
                ) : (
                  <RefreshCw className="w-4 h-4" />
                )}
                <span>{syncSuccess ? t.settings.syncedSuccess : t.settings.syncLiveRate}</span>
              </Button>
            </div>

            <div className="flex flex-col gap-3 border-t border-border/60 pt-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="text-xs font-bold text-foreground">{t.settings.fxShowAllTitle}</p>
                <p className="text-[11px] text-foreground-secondary mt-0.5">{t.settings.fxShowAllDesc}</p>
              </div>
              <SegmentedSwitch
                ariaLabel={t.settings.fxShowAllTitle}
                layout="grid"
                containerClassName="w-full shrink-0 glass rounded-lg sm:w-auto"
                indicatorClassName="glass-soft"
                buttonClassName="px-3.5 py-2 text-xs whitespace-nowrap"
                options={[
                  { value: "active", label: t.settings.fxShowActiveOnly, ariaLabel: t.settings.fxShowActiveOnly },
                  { value: "all", label: t.settings.fxShowAllOption, ariaLabel: t.settings.fxShowAllOption },
                ]}
                value={fxShowAll ? "all" : "active"}
                onChange={(value) => setFxShowAll(value === "all")}
              />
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
                        <div className="font-mono text-xs sm:text-sm font-semibold text-foreground whitespace-nowrap shrink-0">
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

            <SegmentedSwitch
              ariaLabel={t.settings.languageTitle}
              layout="grid"
              containerClassName="w-full shrink-0 glass rounded-lg sm:w-auto"
              indicatorClassName="glass-soft"
              buttonClassName="px-3.5 py-2 text-xs whitespace-nowrap"
              options={[
                { value: "id", label: "Bahasa Indonesia", ariaLabel: "Bahasa Indonesia" },
                { value: "en", label: "English", ariaLabel: "English" },
              ]}
              value={language}
              onChange={(value) => setLanguage(value as "id" | "en")}
            />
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

      <section id="settings-ai" className={`flex flex-col gap-3 ${matchesSettings("ai pocky privasi privacy ulang tahun birthday consent mode", "AI privacy") ? "" : "hidden"}`}>
        <div className="px-1">
          <h2 className="text-[11px] font-bold uppercase tracking-[0.18em] text-foreground-secondary">
            {language === "id" ? "AI & Privasi" : "AI & Privacy"}
          </h2>
        </div>
        <div className="flex flex-col gap-3">
          <PockyPresenceCard initialBirthDate={initialBirthDate} />
          <PockyAiSettingsCard />
        </div>
      </section>

      <section id="settings-security" className={`flex flex-col gap-3 ${matchesSettings("keamanan security notifikasi notifications push app lock pin kunci", t.settings.sectionSecurity) ? "" : "hidden"}`}>
        <div className="px-1">
          <h2 className="text-[11px] font-bold uppercase tracking-[0.18em] text-foreground-secondary">
            {t.settings.sectionSecurity}
          </h2>
        </div>
        <div className="flex flex-col gap-3">
          <AppLockCard userEmail={userEmail} />
          <PushNotificationsCard />
        </div>
      </section>

      <section id="settings-data" className={`flex flex-col gap-3 ${matchesSettings("data ekspor export impor import backup restore mutasi bank statement guide panduan audit log riwayat", t.settings.sectionData, t.settings.sectionBackupRestore) ? "" : "hidden"}`}>
        <div className="px-1">
          <h2 className="text-[11px] font-bold uppercase tracking-[0.18em] text-foreground-secondary">
            {t.settings.sectionData}
          </h2>
        </div>
        <div className="flex flex-col gap-3">
          <MutationImportCard />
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
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl glass-soft text-xs font-bold transition-colors hover:brightness-105 shrink-0 whitespace-nowrap cursor-pointer"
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
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl glass-soft text-xs font-bold transition-colors hover:brightness-105 shrink-0 whitespace-nowrap cursor-pointer"
            >
              <span>{t.settings.openGuideBtn}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          <div className="flex flex-col gap-3 pt-1">
            <p className="px-1 text-[10px] font-bold uppercase tracking-[0.18em] text-foreground-secondary">
              {t.settings.sectionBackupRestore}
            </p>
            <ExportDataCard />
            <ImportDataCard />
          </div>
        </div>
      </section>

      {userEmail?.toLowerCase() === "demo@pocketly.app" && (
        <section className="flex flex-col gap-3">
          <div className="px-1">
            <h2 className="text-[11px] font-bold uppercase tracking-[0.18em] text-foreground-secondary">
              {t.settings.sectionAccount}
            </h2>
          </div>
          <div className="p-4 sm:p-5 rounded-xl celestial-warning-chip border flex flex-col sm:flex-row sm:items-center justify-between gap-4">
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
              className="border-warning/30 text-warning hover:bg-warning/12 shrink-0 font-bold"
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
