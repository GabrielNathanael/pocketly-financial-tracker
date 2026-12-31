'use client'

import React from 'react'
import Link from 'next/link'
import { EnrichedTransaction } from '@/types/database'
import {
  TransactionCard,
  getTransactionEffectiveTimeMs,
} from '@/components/transactions/transaction-card'
import { EmptyState } from '@/components/ui/empty-state'
import { useLanguage } from '@/lib/i18n/language-context'
import { useTimeZone } from '@/lib/timezone/timezone-context'
import { instantToDateStringInTimeZone } from '@/lib/utils/date'
import { ArrowRight } from 'lucide-react'
import type { ForexRatesMap } from '@/lib/utils/currency'
import { openQuickAdd } from '@/lib/storage/quick-add'

interface RecentTransactionsProps {
  transactions: EnrichedTransaction[]
  rates?: ForexRatesMap | null
  displayCurrency?: string
}

export function RecentTransactions({ transactions, rates, displayCurrency }: RecentTransactionsProps) {
  const { t } = useLanguage()
  const timeZone = useTimeZone()

  const sortedTransactions = React.useMemo(() => {
    return [...transactions].sort((a, b) => {
      const dateA = instantToDateStringInTimeZone(a.transaction_date, timeZone)
      const dateB = instantToDateStringInTimeZone(b.transaction_date, timeZone)
      if (dateA !== dateB) return dateB.localeCompare(dateA)
      const timeDiff =
        getTransactionEffectiveTimeMs(b, timeZone) -
        getTransactionEffectiveTimeMs(a, timeZone)
      if (timeDiff !== 0) return timeDiff
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    })
  }, [transactions, timeZone])

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center justify-between px-0.5">
        <h2 className="text-xs font-bold uppercase tracking-wider text-foreground">
          {t.dashboard.recentTransactionsTitle}
        </h2>
        <Link
          href="/transactions"
          className="text-xs font-semibold text-foreground-secondary hover:text-foreground flex items-center gap-0.5"
        >
          <span>{t.dashboard.allTransactions}</span>
          <ArrowRight className="w-3 h-3" />
        </Link>
      </div>

      {transactions.length === 0 ? (
        <EmptyState
          icon="Receipt"
          title={t.dashboard.noTransactions}
          description={t.dashboard.noTransactionsDesc}
          actionLabel={t.transactions.addBtn}
          onAction={() => openQuickAdd()}
          mascot="sleepy"
          mascotSize="sm"
        />
      ) : (
        <div className="flex flex-col gap-1.5">
          {sortedTransactions.map((tx) => (
            <TransactionCard key={tx.id} transaction={tx} rates={rates} displayCurrency={displayCurrency} />
          ))}
        </div>
      )}
    </div>
  )
}
