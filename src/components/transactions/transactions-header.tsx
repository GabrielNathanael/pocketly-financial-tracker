'use client'

import React from 'react'
import { useLanguage } from '@/lib/i18n/language-context'

interface TransactionsHeaderProps {
  count: number
}

export function TransactionsHeader({ count }: TransactionsHeaderProps) {
  const { language, t } = useLanguage()

  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-foreground">
          {t.nav.transactions}
        </h1>
        <p className="text-sm text-foreground-secondary mt-1">
          {language === 'en'
            ? `${count} ledger entries matching current filters`
            : `${count} catatan transaksi sesuai filter`}
        </p>
      </div>
    </div>
  )
}
