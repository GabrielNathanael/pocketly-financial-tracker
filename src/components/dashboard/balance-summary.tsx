'use client'

import React from 'react'
import Link from 'next/link'
import { formatCurrency, convertAmountSafe, type ForexRatesMap } from '@/lib/utils/currency'
import { usePreferredCurrency } from '@/lib/storage/preferred-currency'
import { usePrivacyMode, maskCurrency, togglePrivacyMode } from '@/lib/storage/privacy-mode'
import { useLanguage } from '@/lib/i18n/language-context'
import { FxAsOfNote, MoneyValue } from '@/components/ui/money-display'
import { MultiCurrencyKpi } from '@/components/ui/multi-currency-kpi'
import { ArrowDownRight, ArrowUpRight, ArrowRight, Eye, EyeOff } from 'lucide-react'

interface BalanceSummaryProps {
  totalBalanceIdr: number
  totalIncomeMonthByCurrency: Record<string, number>
  totalExpenseMonthByCurrency: Record<string, number>
  exchangeRate: number
  rates?: ForexRatesMap
  ratesAsOf?: string | null
  rateMissing?: boolean
  hasNonIdrDashboardValues?: boolean
}

export function BalanceSummary({
  totalBalanceIdr,
  totalIncomeMonthByCurrency,
  totalExpenseMonthByCurrency,
  exchangeRate,
  rates,
  ratesAsOf,
  rateMissing,
  hasNonIdrDashboardValues = false,
}: BalanceSummaryProps) {
  const { t } = useLanguage()
  const displayCurrency = usePreferredCurrency()
  const isPrivate = usePrivacyMode()
  const fx = rates ?? exchangeRate

  const displayTotalRaw = convertAmountSafe(totalBalanceIdr, 'IDR', displayCurrency, fx)
  const canShowDisplayCurrency = displayTotalRaw !== null
  const effectiveDisplayCurrency = canShowDisplayCurrency ? displayCurrency : 'IDR'
  const displayTotal = canShowDisplayCurrency ? displayTotalRaw : totalBalanceIdr

  const privacyTooltip = isPrivate
    ? t.dashboard.showBalance
    : t.dashboard.hideBalancePrivacy

  const formattedTotal = maskCurrency(formatCurrency(displayTotal, effectiveDisplayCurrency), isPrivate)

  const getBigBalanceFontSize = (len: number) => {
    if (len > 22) return 'text-xl sm:text-2xl md:text-3xl'
    if (len > 16) return 'text-2xl sm:text-3xl md:text-4xl'
    if (len > 12) return 'text-[1.7rem] sm:text-3xl md:text-4xl'
    return 'text-3xl sm:text-4xl'
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="p-5 sm:p-6 rounded-xl glass-soft flex flex-col gap-4">
        {/* Header row */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-[11px] font-bold uppercase tracking-wider text-foreground-secondary truncate">
              {t.dashboard.netBalance} ({effectiveDisplayCurrency})
            </span>
            <button
              type="button"
              onClick={() => togglePrivacyMode()}
              className="p-1 rounded-md text-foreground-secondary hover:text-foreground hover:glass-soft transition-colors cursor-pointer shrink-0"
              title={privacyTooltip}
              aria-label={privacyTooltip}
            >
              {isPrivate ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            </button>
          </div>
          <Link
            href="/transactions"
            className="inline-flex items-center gap-1 text-xs font-semibold text-foreground hover:underline shrink-0 whitespace-nowrap"
          >
            <span>{t.dashboard.allTransactions}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        {/* Big Balance with Auto-Scale */}
        <div className="flex flex-col gap-1 min-w-0">
          <h2 className={`font-extrabold text-foreground font-mono tracking-tight tnum wrap-break-word leading-none ${getBigBalanceFontSize(formattedTotal.length)}`}>
            <MoneyValue amount={displayTotal} currency={effectiveDisplayCurrency} />
          </h2>
          {canShowDisplayCurrency && displayCurrency !== 'IDR' && (
            <span className="text-xs font-mono text-foreground-secondary tnum">
              ≈ <MoneyValue amount={totalBalanceIdr} currency="IDR" className="text-xs text-foreground-secondary" />
            </span>
          )}
          {canShowDisplayCurrency &&
            ratesAsOf &&
            (displayCurrency !== 'IDR' || hasNonIdrDashboardValues) && (
            <FxAsOfNote asOf={ratesAsOf} />
          )}
          {rateMissing && (
            <span className="text-[10px] text-warning">Some amounts skipped (missing FX rate)</span>
          )}
        </div>

        {/* 2 Mini cards (Income & Expense) with Auto-Scale */}
        <div className="grid grid-cols-2 gap-3 pt-3 border-t border-border">
          {/* Income this month */}
          <div className="flex flex-col gap-1 min-w-0">
            <div className="flex items-center gap-1 text-[11px] font-medium text-foreground-secondary">
              <div className="w-4 h-4 rounded-full celestial-success-chip flex items-center justify-center shrink-0">
                <ArrowUpRight className="w-3 h-3 text-success" />
              </div>
              <span className="truncate">{t.dashboard.incomeMonth}</span>
            </div>
            <MultiCurrencyKpi
              byCurrency={totalIncomeMonthByCurrency}
              isPrivate={isPrivate}
              showSign
              valueClassName="text-sm sm:text-base font-bold font-mono text-success"
              className="min-w-0"
            />
          </div>

          {/* Expense this month */}
          <div className="flex flex-col gap-1 min-w-0">
            <div className="flex items-center gap-1 text-[11px] font-medium text-foreground-secondary">
              <div className="w-4 h-4 rounded-full celestial-destructive-chip flex items-center justify-center shrink-0">
                <ArrowDownRight className="w-3 h-3 text-destructive" />
              </div>
              <span className="truncate">{t.dashboard.expenseMonth}</span>
            </div>
            <MultiCurrencyKpi
              byCurrency={totalExpenseMonthByCurrency}
              isPrivate={isPrivate}
              prefix="-"
              valueClassName="text-sm sm:text-base font-bold font-mono text-destructive"
              className="min-w-0"
            />
          </div>
        </div>
      </div>
    </div>
  )
}
