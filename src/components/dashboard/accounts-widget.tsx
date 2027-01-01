'use client'

import React, { useState, useRef } from 'react'
import Link from 'next/link'
import { ViewTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Account } from '@/types/database'
import { DynamicIcon } from '@/components/ui/dynamic-icon'
import { type ForexRatesMap } from '@/lib/utils/currency'
import { usePreferredCurrency } from '@/lib/storage/preferred-currency'
import { MoneyWithConversion } from '@/components/ui/money-display'
import { TransferModal } from '@/components/accounts/transfer-modal'
import { useLanguage } from '@/lib/i18n/language-context'
import { ArrowRightLeft, Plus, ArrowRight, ChevronLeft, ChevronRight } from 'lucide-react'
import { outstandingAmount } from '@/lib/credit-cards/summary'
import { cn } from '@/lib/utils/cn'
import { IntentPrefetchLink } from '@/components/ui/intent-prefetch-link'

interface AccountsWidgetProps {
  accounts: Account[]
  exchangeRate?: number
  rates?: ForexRatesMap
  ratesAsOf?: string | null
}

export function AccountsWidget({ accounts, exchangeRate, rates, ratesAsOf }: AccountsWidgetProps) {
  const router = useRouter()
  const { t } = useLanguage()
  const displayCurrency = usePreferredCurrency()
  const fx = rates ?? exchangeRate
  const [isTransferOpen, setIsTransferOpen] = useState(false)
  const scrollContainerRef = useRef<HTMLDivElement>(null)

  const scrollLeft = () => {
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollBy({ left: -220, behavior: 'smooth' })
    }
  }

  const scrollRight = () => {
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollBy({ left: 220, behavior: 'smooth' })
    }
  }

  return (
    <div className="flex flex-col gap-2.5">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 px-0.5 flex-wrap">
        <div className="flex items-center gap-2 min-w-0">
          <h2 className="text-xs font-bold uppercase tracking-wider text-foreground truncate">
            {t.dashboard.accountsTitle} ({accounts.length})
          </h2>
        </div>
        <div className="flex items-center gap-2 sm:gap-2.5 flex-wrap justify-end ml-auto">
          {/* Scroll Navigation Arrows: Hidden on mobile (touch swipe), visible on desktop */}
          <div className="hidden sm:flex items-center gap-1">
            <button
              type="button"
              onClick={scrollLeft}
              className="p-1 rounded-md glass-soft hover:glass text-foreground-secondary hover:text-foreground transition-all cursor-pointer"
              title={t.dashboard.scrollLeft || 'Scroll Left'}
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={scrollRight}
              className="p-1 rounded-md glass-soft hover:glass text-foreground-secondary hover:text-foreground transition-all cursor-pointer"
              title={t.dashboard.scrollRight || 'Scroll Right'}
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {accounts.length >= 2 && (
            <button
              onClick={() => setIsTransferOpen(true)}
              className="text-xs font-semibold text-foreground hover:underline flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <ArrowRightLeft className="w-3 h-3" />
              <span>{t.dashboard.transferBtn}</span>
            </button>
          )}

          <Link
            href="/accounts"
            className="text-xs font-semibold text-foreground-secondary hover:text-foreground flex items-center gap-0.5 cursor-pointer whitespace-nowrap"
          >
            <span>{t.dashboard.allAccounts}</span>
            <ArrowRight className="w-3 h-3" />
          </Link>
        </div>
      </div>

      {/* Horizontal Scrollable Carousel */}
      <div
        ref={scrollContainerRef}
        className="flex items-center gap-2.5 overflow-x-auto pb-1.5 -mx-4 px-4 sm:mx-0 sm:px-0 no-scrollbar scroll-smooth"
      >
        {accounts.map((acc) => {
          const accBalance = Number(acc.current_balance) || 0
          const accOutstanding =
            acc.type === 'credit_card' ? outstandingAmount(accBalance) : 0
          const showOutstanding = accOutstanding > 0
          return (
          <ViewTransition
            key={acc.id}
            name={`account-${acc.id}`}
            share="shared-morph"
            default="none"
          >
            <IntentPrefetchLink
              href={`/accounts/${acc.id}`}
              transitionTypes={['nav-forward']}
              className="flex flex-col justify-between p-3.5 rounded-xl glass hover:glass-strong transition-all shrink-0 w-44 sm:w-48 h-28 cursor-pointer group"
            >
              <div className="flex items-center justify-between mb-2">
                <div className="w-7 h-7 rounded-md glass-soft text-foreground flex items-center justify-center">
                  <DynamicIcon name={acc.icon || 'Wallet'} className="w-3.5 h-3.5" />
                </div>
                <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded glass-soft text-foreground-secondary">
                  {acc.currency}
                </span>
              </div>

              <div className="flex flex-col min-w-0">
                <span className="text-xs font-medium text-foreground-secondary truncate">
                  {acc.name}
                </span>
                {showOutstanding && (
                  <span className="mt-0.5 text-[9px] font-bold uppercase tracking-wider text-foreground-secondary">
                    {t.accounts.creditCard.outstandingLabel}
                  </span>
                )}
                <MoneyWithConversion
                  amount={showOutstanding ? accOutstanding : acc.current_balance}
                  currency={acc.currency}
                  displayCurrency={displayCurrency}
                  rates={fx}
                  truncate
                  className="mt-0.5"
                  amountClassName={cn(
                    'text-sm sm:text-base font-mono font-bold tracking-tight tnum',
                    showOutstanding ? 'text-destructive' : 'text-foreground',
                  )}
                  approxClassName="text-[10px] font-mono text-foreground-secondary tnum"
                />
              </div>
            </IntentPrefetchLink>
          </ViewTransition>
          )
        })}

        {/* Add Account Trigger Card */}
        <Link
          href="/accounts"
          className="flex flex-col items-center justify-center p-3.5 rounded-xl border border-dashed border-border-strong hover:border-foreground text-foreground-secondary hover:text-foreground shrink-0 w-28 h-28 transition-colors cursor-pointer"
        >
          <div className="w-8 h-8 rounded-full glass-soft flex items-center justify-center mb-1">
            <Plus className="w-4 h-4" />
          </div>
          <span className="text-xs font-semibold">{t.dashboard.addAccount}</span>
        </Link>
      </div>

      <TransferModal
        isOpen={isTransferOpen}
        onClose={() => setIsTransferOpen(false)}
        onSuccess={() => router.refresh()}
        accounts={accounts}
        initialRates={rates}
        initialRatesAsOf={ratesAsOf}
      />
    </div>
  )
}
