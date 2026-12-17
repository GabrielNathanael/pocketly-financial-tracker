'use client'

import React, { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Account } from '@/types/database'
import { AccountCard } from '@/components/accounts/account-card'
import { AccountForm } from '@/components/accounts/account-form'
import { TransferModal } from '@/components/accounts/transfer-modal'
import { BottomSheet } from '@/components/ui/bottom-sheet'
import { EmptyState } from '@/components/ui/empty-state'
import { Button } from '@/components/ui/button'
import { formatCurrency, convertAmountSafe, roundMoney, type ForexRatesMap } from '@/lib/utils/currency'
import { usePrivacyMode, maskCurrency } from '@/lib/storage/privacy-mode'
import { usePreferredCurrency } from '@/lib/storage/preferred-currency'
import { FxAsOfNote } from '@/components/ui/money-display'
import { useLanguage } from '@/lib/i18n/language-context'
import { Plus, ArrowRightLeft, History } from 'lucide-react'

interface AccountsManagerProps {
  accounts: Account[]
  exchangeRate: number
  rates?: ForexRatesMap
  ratesAsOf?: string | null
}

export function AccountsManager({ accounts: accountsProp, exchangeRate, rates, ratesAsOf }: AccountsManagerProps) {
  const router = useRouter()
  const { t, language } = useLanguage()
  const isPrivate = usePrivacyMode()
  const displayCurrency = usePreferredCurrency()
  const fx = rates ?? exchangeRate
  const [isAddOpen, setIsAddOpen] = useState(false)
  const [isTransferOpen, setIsTransferOpen] = useState(false)

  // Local list so creating an account can patch from the action's
  // returned row instead of a full route refresh. Reset on fresh props.
  const [accountsState, setAccountsState] = useState(accountsProp)
  const [prevAccountsProp, setPrevAccountsProp] = useState(accountsProp)
  if (accountsProp !== prevAccountsProp) {
    setPrevAccountsProp(accountsProp)
    setAccountsState(accountsProp)
  }
  const accounts = accountsState

  const handleAccountSaved = (saved?: Account | null) => {
    setIsAddOpen(false)
    if (!saved) {
      router.refresh()
      return
    }
    setAccountsState((current) => {
      const exists = current.some((a) => a.id === saved.id)
      const next = exists
        ? current.map((a) => (a.id === saved.id ? saved : a))
        : [...current, saved]
      return next.sort((a, b) => a.created_at.localeCompare(b.created_at))
    })
  }

  let totalBalance = 0
  let convertibleActiveCount = 0
  let activeCount = 0
  for (const acc of accounts) {
    if (!acc.is_active) continue
    activeCount++
    const converted = convertAmountSafe(Number(acc.current_balance), acc.currency, displayCurrency, fx)
    if (converted !== null) {
      totalBalance += converted
      convertibleActiveCount++
    }
  }
  totalBalance = roundMoney(totalBalance, displayCurrency)
  const missingRateCount = activeCount - convertibleActiveCount

  const formattedLiquidity = maskCurrency(formatCurrency(totalBalance, displayCurrency), isPrivate)
  const getLiquidityFontSize = (len: number) => {
    if (len > 22) return 'text-lg sm:text-2xl'
    if (len > 16) return 'text-xl sm:text-2xl md:text-3xl'
    return 'text-2xl sm:text-3xl'
  }

  return (
    <div className="flex flex-col gap-5">
      {/* Dynamic Bilingual Header */}
      <div className="min-w-0">
        <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-foreground">
          {t.nav.accounts}
        </h1>
        <p className="text-sm text-foreground-secondary mt-1">
          {t.accounts.subtitle}
        </p>
      </div>

      {/* Top Banner Card */}
      <div className="glass-strong p-5 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="min-w-0">
          <span className="text-[10px] font-bold text-foreground-secondary uppercase tracking-wider block">
            {t.accounts.aggregateLiquidity}
          </span>
          <h2 className={`font-mono font-bold text-foreground tracking-tight mt-0.5 tnum leading-tight break-words ${getLiquidityFontSize(formattedLiquidity.length)}`}>
            {formattedLiquidity}
          </h2>
          <span className="text-xs text-foreground-secondary mt-1 block">
            {t.accounts.acrossAccounts.replace('{n}', String(accounts.length))}
          </span>
          {accounts.some((a) => a.is_active && a.currency !== displayCurrency) && ratesAsOf && (
            <FxAsOfNote asOf={ratesAsOf} className="mt-1 block" />
          )}
          {missingRateCount > 0 && (
            <span className="mt-1 block text-[10px] font-medium text-warning">
              {language === 'en'
                ? `${convertibleActiveCount}/${activeCount} accounts converted \u2022 total may be incomplete`
                : `${convertibleActiveCount}/${activeCount} akun terkonversi \u2022 total bisa tidak lengkap`}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <Link
            href="/accounts/transfers"
            aria-label={t.transfer.historyTitle}
            title={t.transfer.historyTitle}
            className="glass inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-foreground transition-all hover:glass-strong"
          >
            <History className="w-3.5 h-3.5" />
          </Link>
          {accounts.length >= 2 && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsTransferOpen(true)}
              className="gap-1.5"
            >
              <ArrowRightLeft className="w-3.5 h-3.5" />
              {t.dashboard.transferBtn}
            </Button>
          )}
          <Button size="sm" onClick={() => setIsAddOpen(true)} className="gap-1.5">
            <Plus className="w-3.5 h-3.5" />
            {t.accounts.newAccount}
          </Button>
        </div>
      </div>

      {/* Account List Grid */}
      {accounts.length === 0 ? (
        <EmptyState
          icon="Wallet"
          title={t.accounts.emptyTitle}
          description={t.accounts.emptyDesc}
          actionLabel={'+ ' + t.accounts.newAccount}
          onAction={() => setIsAddOpen(true)}
          mascot="idle"
        />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {accounts.map((acc) => (
            <AccountCard key={acc.id} account={acc} rates={fx} />
          ))}
        </div>
      )}

      {/* Create Account Sheet */}
      <BottomSheet
        isOpen={isAddOpen}
        onClose={() => setIsAddOpen(false)}
        title={t.accounts.modalTitle}
        className="max-w-md"
      >
        <AccountForm onSuccess={handleAccountSaved} />
      </BottomSheet>

      {/* Transfer Modal */}
      {accounts.length >= 2 && (
        <TransferModal
          isOpen={isTransferOpen}
          onClose={() => setIsTransferOpen(false)}
          accounts={accounts}
          initialRates={rates}
          initialRatesAsOf={ratesAsOf}
          onSuccess={() => router.refresh()}
        />
      )}
    </div>
  )
}
