'use client'

import React, { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Account } from '@/types/database'
import { AccountMutation } from '@/actions/accounts'
import { DynamicIcon } from '@/components/ui/dynamic-icon'
import { Button } from '@/components/ui/button'
import { formatCurrency, formatNaturalForexRate } from '@/lib/utils/currency'
import { formatCategoryName } from '@/lib/utils/category-i18n'
import { usePrivacyMode, maskCurrency } from '@/lib/storage/privacy-mode'
import { formatDateTime } from '@/lib/utils/date'
import { useLanguage } from '@/lib/i18n/language-context'
import { ArrowLeft, ArrowDownRight, ArrowUpRight, ArrowRightLeft, Scale, BadgeCheck } from 'lucide-react'
import { AccountEditTrigger } from '@/components/accounts/account-edit-trigger'
import { AdjustBalanceModal } from '@/components/accounts/adjust-balance-modal'
import { TransferModal } from '@/components/accounts/transfer-modal'
import { TransferDetailModal } from '@/components/accounts/transfer-detail-modal'
import { DateRangePicker } from '@/components/ui/date-range-picker'
import { cn } from '@/lib/utils/cn'

interface AccountDetailViewProps {
  account: Account
  mutations: AccountMutation[]
  totalMutations: number
  page: number
  totalPages: number
  startDate?: string
  endDate?: string
  accounts?: Account[]
}

const PAGE_SIZE = 50

export function AccountDetailView({ account, mutations, totalMutations, page, totalPages, startDate = '', endDate = '', accounts = [] }: AccountDetailViewProps) {
  const router = useRouter()
  const { t, language } = useLanguage()
  const isPrivate = usePrivacyMode()
  const [isAdjustModalOpen, setIsAdjustModalOpen] = useState(false)
  const [isTransferModalOpen, setIsTransferModalOpen] = useState(false)
  const [selectedTransfer, setSelectedTransfer] = useState<AccountMutation | null>(null)

  const getMutationTitle = (m: AccountMutation) => {
    if (m.type === 'transfer_out') {
      const targetName = m.counterpartyOrCategory || t.accounts.unknownAccount
      if (m.isCross) {
        return (t.transfer.exchangeTo || 'Exchange to {name}').replace('{name}', targetName)
      }
      return (t.transfer.transferTo || 'Transfer to {name}').replace('{name}', targetName)
    }
    if (m.type === 'transfer_in') {
      const sourceName = m.counterpartyOrCategory || t.accounts.unknownAccount
      if (m.isCross) {
        return (t.transfer.exchangeFrom || 'Exchange from {name}').replace('{name}', sourceName)
      }
      return (t.transfer.transferFrom || 'Transfer from {name}').replace('{name}', sourceName)
    }
    return formatCategoryName(m.title, language)
  }

  return (
    <div className="flex flex-col gap-5 max-w-xl mx-auto">
      {/* Back button */}
      <Link
        href="/accounts"
        className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground-secondary hover:text-foreground transition-colors self-start"
      >
        <ArrowLeft className="w-4 h-4" />
        <span>{t.accounts.backToAccounts}</span>
      </Link>

      {/* Account Info Card */}
      <div className="glass-strong p-4 sm:p-6 rounded-xl flex flex-col gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3.5">
          <div className="flex items-center gap-3 min-w-0">
            <div className="glass-soft w-11 h-11 sm:w-12 sm:h-12 rounded-xl text-foreground flex items-center justify-center shrink-0">
              <DynamicIcon name={account.icon || 'Wallet'} className="w-5 h-5 sm:w-6 sm:h-6" />
            </div>
            <div className="flex flex-col min-w-0">
              <div className="flex items-center gap-1.5 min-w-0">
                <h1 className="text-base sm:text-lg font-bold text-foreground truncate min-w-0">
                  {account.name}
                </h1>
                {account.is_default && (
                  <span
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] font-bold glass-soft text-foreground-secondary border border-border shrink-0"
                    title={t.common.defaultBadge}
                  >
                    <BadgeCheck className="w-2.5 h-2.5" />
                    <span className="hidden lg:inline">{t.common.defaultBadge}</span>
                  </span>
                )}
              </div>
              <span className="text-xs text-foreground-secondary truncate">
                {t.accounts.types[account.type] || account.type} • {account.currency}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap sm:flex-nowrap pt-1 sm:pt-0">
            {accounts.length > 1 && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setIsTransferModalOpen(true)}
                className="flex-1 sm:flex-initial gap-1.5 text-xs font-bold cursor-pointer h-8 sm:h-9 px-2.5 sm:px-3"
              >
                <ArrowRightLeft className="w-3.5 h-3.5 text-info" />
                <span>Transfer</span>
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsAdjustModalOpen(true)}
              className="flex-1 sm:flex-initial gap-1.5 text-xs font-bold cursor-pointer h-8 sm:h-9 px-2.5 sm:px-3"
            >
              <Scale className="w-3.5 h-3.5 text-warning" />
              <span>{t.accounts.adjustBalanceBtn}</span>
            </Button>
            <AccountEditTrigger account={account} />
          </div>
        </div>

        <div className="pt-3 border-t border-border">
          <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary block">
            {t.accounts.settledBalance}
          </span>
          <span className="text-2xl sm:text-3xl font-mono font-bold text-foreground tracking-tight tnum">
            {maskCurrency(formatCurrency(account.current_balance, account.currency), isPrivate)}
          </span>
        </div>
      </div>

      {/* Mutation History */}
      <div className="flex flex-col gap-2.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-0.5">
          <h2 className="text-xs font-bold uppercase tracking-wider text-foreground">
            {t.accounts.historyTitle} ({totalMutations})
          </h2>
          <div className="w-full sm:w-64 shrink-0">
            <DateRangePicker
              startDate={startDate}
              endDate={endDate}
              onChange={(s, e) => {
                // Single push with both dates (avoid double-push bug)
                const params = new URLSearchParams()
                if (s) params.set('start', s)
                if (e) params.set('end', e)
                router.push(`?${params.toString()}`)
              }}
              placeholder={t.accounts.dateRangePlaceholder}
            />
          </div>
        </div>

        {mutations.length === 0 ? (
          <div className="glass p-8 text-center rounded-xl text-foreground-secondary text-xs">
            {t.accounts.historyEmpty}
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            {mutations.map((m) => {
              const isPlus = m.type === 'income' || m.type === 'transfer_in'
              const isRegularTx = m.type === 'income' || m.type === 'expense'
              const formattedMutation = `${isPlus ? '+' : '-'}${formatCurrency(m.amount, m.currency)}`
              const displayTitle = getMutationTitle(m)
              
              const content = (
                <div
                  className="glass flex items-center justify-between p-3 sm:p-3.5 rounded-xl transition-all group cursor-pointer hover:outline-1 hover:outline-border-strong"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="glass-soft w-8 h-8 rounded-lg text-foreground flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
                      {m.type === 'transfer_out' ? (
                        <ArrowDownRight className="w-4 h-4 text-destructive" />
                      ) : m.type === 'transfer_in' ? (
                        <ArrowUpRight className="w-4 h-4 text-success" />
                      ) : (
                        <DynamicIcon name={m.icon || 'Tag'} className="w-4 h-4" />
                      )}
                    </div>

                    <div className="flex flex-col min-w-0">
                      <span className="text-xs sm:text-sm font-bold text-foreground truncate group-hover:text-success transition-colors">
                        {displayTitle}
                      </span>
                      <div className="flex items-center gap-1.5 text-[11px] text-foreground-secondary truncate">
                        {m.isCross && m.exchangeRateUsed && m.counterpartyCurrency ? (
                          <>
                            <span className="font-mono text-foreground-secondary">
                              {formatNaturalForexRate(
                                m.type === 'transfer_out' ? m.currency : m.counterpartyCurrency,
                                m.type === 'transfer_out' ? m.counterpartyCurrency : m.currency,
                                m.exchangeRateUsed
                              ).formattedText}
                            </span>
                            <span>•</span>
                          </>
                        ) : m.description ? (
                          <>
                            <span className="truncate max-w-40 sm:max-w-60 text-foreground-secondary">
                              {m.description}
                            </span>
                            <span>•</span>
                          </>
                        ) : null}
                        <span>{formatDateTime(m.date, language, { style: 'medium' })}</span>
                      </div>
                    </div>
                  </div>

                  <span
                    className={cn(
                      'text-xs sm:text-sm font-mono font-bold tracking-tight shrink-0 ml-3 tnum',
                      isPlus ? 'text-success' : 'text-foreground'
                    )}
                  >
                    {maskCurrency(formattedMutation, isPrivate)}
                  </span>
                </div>
              )

              if (isRegularTx) {
                return (
                  <Link key={m.id} href={`/transactions/${m.id}`} className="block">
                    {content}
                  </Link>
                )
              }

              return (
                <div key={m.id} onClick={() => setSelectedTransfer(m)} className="block">
                  {content}
                </div>
              )
            })}

            {/* Pagination Controls (server-side) */}
            {totalPages > 1 && (
              <div className="glass pt-2 flex flex-col sm:flex-row items-center justify-between gap-3 p-3.5 rounded-xl text-xs">
                <span className="text-foreground-secondary font-medium text-center sm:text-left">
                  {t.common.showing} <span className="font-bold text-foreground">{mutations.length === 0 ? 0 : (page - 1) * PAGE_SIZE + 1} - {(page - 1) * PAGE_SIZE + mutations.length}</span> / {totalMutations}
                </span>
                <div className="flex items-center gap-2 w-full sm:w-auto">
                  {(() => {
                    const goToPage = (p: number) => {
                      const params = new URLSearchParams()
                      params.set('page', String(p))
                      if (startDate) params.set('start', startDate)
                      if (endDate) params.set('end', endDate)
                      router.push(`?${params.toString()}`)
                    }
                    return (
                      <>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={page <= 1}
                          onClick={() => goToPage(page - 1)}
                          className="flex-1 sm:flex-initial text-xs font-bold cursor-pointer disabled:opacity-50"
                        >
                          {t.accounts.previousBtn}
                        </Button>
                        <span className="font-mono text-foreground-secondary shrink-0">
                          {page} / {totalPages}
                        </span>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={page >= totalPages}
                          onClick={() => goToPage(page + 1)}
                          className="flex-1 sm:flex-initial text-xs font-bold cursor-pointer disabled:opacity-50"
                        >
                          {t.accounts.nextBtn}
                        </Button>
                      </>
                    )
                  })()}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      <AdjustBalanceModal
        isOpen={isAdjustModalOpen}
        onClose={() => setIsAdjustModalOpen(false)}
        account={account}
        onSuccess={() => {
          router.refresh()
        }}
      />

      <TransferModal
        isOpen={isTransferModalOpen}
        onClose={() => setIsTransferModalOpen(false)}
        accounts={accounts}
        defaultFromAccountId={account.id}
        onSuccess={() => {
          router.refresh()
        }}
      />

      <TransferDetailModal
        isOpen={!!selectedTransfer}
        onClose={() => setSelectedTransfer(null)}
        mutation={selectedTransfer}
        currentAccountName={account.name}
        onSuccess={() => {
          router.refresh()
        }}
      />
    </div>
  )
}
