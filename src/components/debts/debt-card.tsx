'use client'

import React from 'react'
import Link from 'next/link'
import { EnrichedDebtWithPayments } from '@/actions/debts'
import { type ForexRatesMap } from '@/lib/utils/currency'
import { formatDate } from '@/lib/utils/date'
import { Badge } from '@/components/ui/badge'
import { useLanguage } from '@/lib/i18n/language-context'
import { usePreferredCurrency } from '@/lib/storage/preferred-currency'
import { MoneyValue, MoneyWithConversion } from '@/components/ui/money-display'
import { ArrowDownRight, ArrowUpRight, ChevronRight, Calendar } from 'lucide-react'

interface DebtCardProps {
  debt: EnrichedDebtWithPayments
  rates?: ForexRatesMap | null
  displayCurrency?: string
  onRecordPaymentClick?: () => void
}

export function DebtCard({ debt, rates, displayCurrency: displayCurrencyProp, onRecordPaymentClick }: DebtCardProps) {
  const { t } = useLanguage()
  const preferred = usePreferredCurrency()
  const displayCurrency = displayCurrencyProp || preferred
  const isDebt = debt.type === 'debt'
  const isPaid = debt.status === 'paid' || Number(debt.remaining_amount) <= 0
  const progress =
    Number(debt.initial_amount) > 0
      ? ((Number(debt.initial_amount) - Number(debt.remaining_amount)) / Number(debt.initial_amount)) * 100
      : 100

  return (
    <div className="p-4 rounded-xl glass flex flex-col gap-3 transition-all hover:ring-1 hover:ring-border-strong">
      <div className="flex items-center justify-between">
        <Link href={`/debts/${debt.id}`} className="flex items-center gap-2.5 min-w-0 group cursor-pointer">
          <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 glass-soft ${
            isDebt ? 'text-destructive' : 'text-success'
          }`}>
            {isDebt ? (
              <ArrowDownRight className="w-4 h-4" />
            ) : (
              <ArrowUpRight className="w-4 h-4" />
            )}
          </div>

          <div className="flex flex-col min-w-0">
            <div className="flex items-center gap-1">
              <span className="text-xs sm:text-sm font-bold text-foreground truncate">
                {debt.counterparty_name}
              </span>
              <ChevronRight className="w-3.5 h-3.5 text-foreground-secondary opacity-0 group-hover:opacity-100 transition-opacity" />
            </div>
            <div className="flex items-center gap-2 text-[11px] text-foreground-secondary">
              <span>{isDebt ? t.debts.debtType : t.debts.receivableType}</span>
              {debt.due_date && (
                <span className="flex items-center gap-0.5 text-[10px] font-mono text-foreground-secondary">
                  <Calendar className="w-3 h-3" /> {formatDate(debt.due_date, 'dd MMM')}
                </span>
              )}
            </div>
          </div>
        </Link>

        <Badge variant={isPaid ? 'success' : isDebt ? 'danger' : 'success'}>
          {isPaid ? t.debts.paidStatus : t.debts.activeStatus}
        </Badge>
      </div>

      {/* Progress Track */}
      <div className="w-full bg-surface-muted h-1.5 rounded-full overflow-hidden">
        <div
          className={`h-full transition-all duration-300 ${
            isPaid ? 'bg-success' : isDebt ? 'bg-destructive' : 'bg-success'
          }`}
          style={{ width: `${Math.min(100, Math.max(0, progress))}%` }}
        />
      </div>

      {/* Details */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between text-xs pt-0.5 font-mono tnum">
        <div className="min-w-0">
          <span className="text-foreground-secondary text-[10px] font-sans uppercase tracking-wider block truncate">{t.debts.remainingTagihan}</span>
          <MoneyWithConversion
            amount={debt.remaining_amount}
            currency={debt.currency}
            displayCurrency={displayCurrency}
            rates={rates}
            amountClassName={`font-bold break-words [overflow-wrap:anywhere] ${
              isPaid ? 'text-foreground-secondary' : isDebt ? 'text-destructive' : 'text-success'
            }`}
            approxClassName="block text-[10px] font-mono text-foreground-secondary break-words [overflow-wrap:anywhere]"
            className="min-w-0"
          />
        </div>

        <div className="min-w-0 sm:text-right">
          <span className="text-foreground-secondary text-[10px] font-sans uppercase tracking-wider block truncate">{t.debts.principalLabel}</span>
          <MoneyValue
            amount={debt.initial_amount}
            currency={debt.currency}
            className="font-semibold text-foreground-secondary break-words [overflow-wrap:anywhere]"
          />
        </div>
      </div>

      {!isPaid && onRecordPaymentClick && (
        <div className="pt-2 border-t border-border flex justify-end">
          <button
            type="button"
            onClick={onRecordPaymentClick}
            className="text-xs font-semibold text-foreground hover:underline cursor-pointer"
          >
            + {t.debts.recordPayment}
          </button>
        </div>
      )}
    </div>
  )
}
