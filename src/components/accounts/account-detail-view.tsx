'use client'

import React, { useEffect, useState } from 'react'
import Link from 'next/link'
import { ViewTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Account } from '@/types/database'
import { AccountMutation } from '@/actions/accounts'
import {
  getCreditCardStatements,
  type CreditCardStatementHistoryItem,
} from '@/actions/credit-cards'
import { DynamicIcon } from '@/components/ui/dynamic-icon'
import { Button } from '@/components/ui/button'
import { formatNaturalForexRate, type ForexRatesMap } from '@/lib/utils/currency'
import { formatCategoryName } from '@/lib/utils/category-i18n'
import { usePreferredCurrency } from '@/lib/storage/preferred-currency'
import {
  formatDate,
  formatInstantInTimeZone,
  instantToDateStringInTimeZone,
} from '@/lib/utils/date'
import { useTimeZone } from '@/lib/timezone/timezone-context'
import { useLanguage } from '@/lib/i18n/language-context'
import { FxAsOfNote, MoneyValue, MoneyWithConversion } from '@/components/ui/money-display'
import { Badge } from '@/components/ui/badge'
import {
  availableCredit,
  isOverLimit,
  outstandingAmount,
  utilizationPct,
} from '@/lib/credit-cards/summary'
import { ArrowLeft, ArrowDownRight, ArrowUpRight, ArrowRightLeft, BadgeCheck, CalendarClock, CalendarDays, CreditCard } from 'lucide-react'
import { AccountActionsMenu } from '@/components/accounts/account-actions-menu'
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
  rates?: ForexRatesMap | number
  ratesAsOf?: string | null
}

const PAGE_SIZE = 50

export function AccountDetailView({ account, mutations, totalMutations, page, totalPages, startDate = '', endDate = '', accounts = [], rates, ratesAsOf }: AccountDetailViewProps) {
  const router = useRouter()
  const { t, language } = useLanguage()
  const timeZone = useTimeZone()
  const displayCurrency = usePreferredCurrency()
  const [isTransferModalOpen, setIsTransferModalOpen] = useState(false)
  const [editingTransferId, setEditingTransferId] = useState<string | null>(null)
  const [selectedTransfer, setSelectedTransfer] = useState<AccountMutation | null>(null)
  // Set when the sheet is opened as a bill payment: destination = this card
  // and amount = outstanding (when there is something to pay).
  const [transferPrefill, setTransferPrefill] = useState<{
    toAccountId?: string
    amount?: number
  } | null>(null)
  // Statement history is informational: fetched after mount, failures degrade
  // to the empty state instead of breaking the account page.
  const [statements, setStatements] = useState<CreditCardStatementHistoryItem[]>([])
  const [statementsAccountId, setStatementsAccountId] = useState<string | null>(null)
  const [statementsLoading, setStatementsLoading] = useState(account.type === 'credit_card')

  const balance = Number(account.current_balance) || 0
  const isCreditCard = account.type === 'credit_card'
  const outstanding = outstandingAmount(balance)
  const available = availableCredit(account.credit_limit, balance)
  const utilization = utilizationPct(account.credit_limit, balance)
  const overLimit = isOverLimit(account.credit_limit, balance)

  useEffect(() => {
    if (!isCreditCard) return
    let active = true
    getCreditCardStatements(account.id)
      .then((rows) => {
        if (!active) return
        setStatements(rows)
        setStatementsAccountId(account.id)
      })
      .catch(() => {
        if (!active) return
        setStatements([])
        setStatementsAccountId(account.id)
      })
      .finally(() => {
        if (active) setStatementsLoading(false)
      })
    return () => {
      active = false
    }
  }, [account.id, isCreditCard])

  // While another account's statements are still loaded, show the loading
  // state instead of stale rows from the previous card.
  const statementsReady = statementsAccountId === account.id

  const openTransferSheet = () => {
    setTransferPrefill(null)
    setIsTransferModalOpen(true)
  }
  const openPayBillSheet = () => {
    setTransferPrefill({
      toAccountId: account.id,
      amount: outstanding > 0 ? outstanding : undefined,
    })
    setIsTransferModalOpen(true)
  }
  const openPayStatementSheet = (remaining: number) => {
    setTransferPrefill({
      toAccountId: account.id,
      amount: remaining > 0 ? remaining : undefined,
    })
    setIsTransferModalOpen(true)
  }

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

  const getStatementStatus = (
    status: CreditCardStatementHistoryItem['status']
  ): { label: string; variant: 'success' | 'warning' | 'info' | 'danger' } => {
    switch (status) {
      case 'paid':
        return { label: t.accounts.creditCard.statusPaid, variant: 'success' }
      case 'partial':
        return { label: t.accounts.creditCard.statusPartial, variant: 'warning' }
      case 'overdue':
        return { label: t.accounts.creditCard.statusOverdue, variant: 'danger' }
      default:
        return { label: t.accounts.creditCard.statusOpen, variant: 'info' }
    }
  }

  return (
    <div className="flex flex-col gap-5 max-w-xl mx-auto">
      {/* Back button */}
      <Link
        href="/accounts"
        transitionTypes={["nav-back"]}
        className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground-secondary hover:text-foreground transition-colors self-start"
      >
        <ArrowLeft className="w-4 h-4" />
        <span>{t.accounts.backToAccounts}</span>
      </Link>

      {/* Account Info Card */}
      <ViewTransition
        name={`account-${account.id}`}
        share="shared-morph"
        default="none"
      >
      <div className="glass-soft p-4 sm:p-6 rounded-xl flex flex-col gap-4">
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
              <span className="flex items-center gap-2 text-xs text-foreground-secondary truncate">
                <span>{t.accounts.types[account.type] || account.type}</span>
                <span>{account.currency}</span>
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap sm:flex-nowrap pt-1 sm:pt-0">
            {accounts.length > 1 && (
              <Button
                variant="outline"
                size="sm"
                onClick={openTransferSheet}
                className="flex-1 sm:flex-initial gap-1.5 text-xs font-bold cursor-pointer h-8 sm:h-9 px-2.5 sm:px-3"
              >
                <ArrowRightLeft className="w-3.5 h-3.5 text-info" />
                <span>Transfer</span>
              </Button>
            )}
            {isCreditCard && accounts.length > 1 && outstanding > 0 && (
              <Button
                size="sm"
                onClick={openPayBillSheet}
                className="flex-1 sm:flex-initial gap-1.5 text-xs font-bold cursor-pointer h-8 sm:h-9 px-2.5 sm:px-3"
              >
                <CreditCard className="w-3.5 h-3.5" />
                <span>{t.accounts.creditCard.payBillBtn}</span>
              </Button>
            )}
            <AccountActionsMenu account={account} />
          </div>
        </div>

        <div className="pt-3 border-t border-border">
          <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary block">
            {isCreditCard && outstanding > 0
              ? t.accounts.creditCard.outstandingLabel
              : t.accounts.settledBalance}
          </span>
          <div className="flex flex-col min-w-0">
            <MoneyWithConversion
              amount={isCreditCard && outstanding > 0 ? outstanding : account.current_balance}
              currency={account.currency}
              displayCurrency={displayCurrency}
              rates={rates}
              amountClassName={cn(
                'text-2xl sm:text-3xl font-mono font-bold tracking-tight tnum break-words',
                isCreditCard && outstanding > 0 ? 'text-destructive' : 'text-foreground',
              )}
              approxClassName="text-[10px] font-mono text-foreground-secondary tnum break-words"
              className="min-w-0"
            />
            {ratesAsOf && rates && account.currency !== displayCurrency && (
              <FxAsOfNote asOf={ratesAsOf} className="mt-0.5 block" />
            )}
          </div>
        </div>

        {isCreditCard && (
          <div className="pt-3 border-t border-border flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                {t.accounts.creditCard.sectionTitle}
              </span>
              {overLimit && (
                <Badge variant="danger" className="shrink-0">
                  {t.accounts.creditCard.overLimitBadge}
                </Badge>
              )}
            </div>

            <div className={cn('grid gap-3', outstanding > 0 ? 'grid-cols-1' : 'grid-cols-2')}>
              {outstanding <= 0 && (
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="text-[10px] font-semibold text-foreground-secondary">
                  {t.accounts.creditCard.outstandingLabel}
                </span>
                <MoneyWithConversion
                  amount={outstanding}
                  currency={account.currency}
                  displayCurrency={displayCurrency}
                  rates={rates}
                  truncate
                  amountClassName={cn(
                    'text-sm font-mono font-bold tracking-tight tnum',
                    outstanding > 0 ? 'text-destructive' : 'text-foreground'
                  )}
                  approxClassName="text-[10px] font-mono text-foreground-secondary tnum"
                />
              </div>
              )}

              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="text-[10px] font-semibold text-foreground-secondary">
                  {t.accounts.creditCard.availableCreditLabel}
                </span>
                {available !== null ? (
                  <MoneyWithConversion
                    amount={Math.max(0, available)}
                    currency={account.currency}
                    displayCurrency={displayCurrency}
                    rates={rates}
                    truncate
                    amountClassName="text-sm font-mono font-bold tracking-tight tnum text-foreground"
                    approxClassName="text-[10px] font-mono text-foreground-secondary tnum"
                  />
                ) : (
                  <span className="text-[11px] text-foreground-secondary">
                    {t.accounts.creditCard.noLimitHint}
                  </span>
                )}
              </div>
            </div>

            {utilization !== null && (
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between gap-2 text-[10px] font-semibold text-foreground-secondary">
                  <span>{t.accounts.creditCard.utilizationLabel}</span>
                  <span className="font-mono tnum text-foreground">
                    {Math.round(utilization)}%
                  </span>
                </div>
                <div
                  className="h-1.5 w-full overflow-hidden rounded-full celestial-bar-track"
                  role="progressbar"
                  aria-label={t.accounts.creditCard.utilizationLabel}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(utilization)}
                >
                  <div
                    className={cn(
                      'h-full rounded-full transition-all duration-300 ease-out',
                      utilization >= 90
                        ? 'celestial-bar-destructive'
                        : utilization >= 70
                          ? 'celestial-bar-warning'
                          : 'celestial-bar-success'
                    )}
                    style={{ width: `${utilization}%` }}
                  />
                </div>
              </div>
            )}

            {(account.statement_day !== null || account.due_day !== null) && (
              <div className="flex flex-wrap items-center gap-1.5">
                {account.statement_day !== null && (
                  <Badge variant="outline" className="normal-case tracking-normal gap-1">
                    <CalendarDays className="h-3 w-3" />
                    <span>{t.accounts.creditCard.statementDayLabel}</span>
                    <span className="font-mono tnum text-foreground">{account.statement_day}</span>
                  </Badge>
                )}
                {account.due_day !== null && (
                  <Badge variant="outline" className="normal-case tracking-normal gap-1">
                    <CalendarClock className="h-3 w-3" />
                    <span>{t.accounts.creditCard.dueDayLabel}</span>
                    <span className="font-mono tnum text-foreground">{account.due_day}</span>
                  </Badge>
                )}
              </div>
            )}
          </div>
        )}
      </div>
      </ViewTransition>

      {/* Credit card statement history */}
      {isCreditCard && (
        <div className="flex flex-col gap-2.5">
          <h2 className="px-0.5 text-xs font-bold uppercase tracking-wider text-foreground">
            {t.accounts.creditCard.statementsTitle}
          </h2>

          {statementsLoading || !statementsReady ? (
            <div className="glass rounded-xl p-6 text-center text-xs text-foreground-secondary">
              {t.accounts.creditCard.statementsLoading}
            </div>
          ) : statements.length === 0 ? (
            <div className="glass rounded-xl p-6 text-center text-xs text-foreground-secondary">
              {t.accounts.creditCard.statementsEmpty}
            </div>
          ) : (
            <div className="flex flex-col gap-1.5">
              {statements.map((statement) => {
                const status = getStatementStatus(statement.status)
                const hasCharges =
                  statement.interestCharged > 0 || statement.lateFee > 0
                return (
                  <div
                    key={statement.id}
                    className="glass flex flex-col gap-2 rounded-xl p-3 sm:p-3.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 flex-col">
                        <span className="truncate text-xs font-bold text-foreground sm:text-sm">
                          {formatDate(statement.periodStart, 'dd MMM yyyy', language)}
                          {' – '}
                          {formatDate(statement.periodEnd, 'dd MMM yyyy', language)}
                        </span>
                        <span className="text-[11px] text-foreground-secondary">
                          {t.accounts.creditCard.dueDateLabel}{' '}
                          {formatDate(statement.dueDate, 'dd MMM yyyy', language)}
                        </span>
                      </div>
                      <Badge variant={status.variant} className="shrink-0">
                        {status.label}
                      </Badge>
                    </div>

                    <div className="grid grid-cols-3 gap-2 text-[11px]">
                      <div className="flex min-w-0 flex-col gap-0.5">
                        <span className="text-[10px] font-semibold text-foreground-secondary">
                          {t.accounts.creditCard.statementTotalLabel}
                        </span>
                        <MoneyValue
                          amount={statement.totalDue}
                          currency={account.currency}
                          truncate
                          className="font-bold text-foreground"
                        />
                      </div>
                      <div className="flex min-w-0 flex-col gap-0.5">
                        <span className="text-[10px] font-semibold text-foreground-secondary">
                          {t.accounts.creditCard.statementPaidLabel}
                        </span>
                        <MoneyValue
                          amount={statement.paidAmount}
                          currency={account.currency}
                          truncate
                          className="text-success"
                        />
                      </div>
                      <div className="flex min-w-0 flex-col gap-0.5">
                        <span className="text-[10px] font-semibold text-foreground-secondary">
                          {t.accounts.creditCard.statementRemainingLabel}
                        </span>
                        <MoneyValue
                          amount={statement.remaining}
                          currency={account.currency}
                          truncate
                          className={cn(
                            statement.remaining > 0 ? 'text-destructive' : 'text-foreground'
                          )}
                        />
                      </div>
                    </div>

                    {hasCharges && (
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border pt-2 text-[10px]">
                        {statement.interestCharged > 0 && (
                          <span className="inline-flex items-center gap-1 text-warning">
                            <span className="font-semibold">
                              {t.accounts.creditCard.statementInterestLabel}
                            </span>
                            <MoneyValue
                              amount={statement.interestCharged}
                              currency={account.currency}
                            />
                          </span>
                        )}
                        {statement.lateFee > 0 && (
                          <span className="inline-flex items-center gap-1 text-destructive">
                            <span className="font-semibold">
                              {t.accounts.creditCard.statementFeeLabel}
                            </span>
                            <MoneyValue
                              amount={statement.lateFee}
                              currency={account.currency}
                            />
                          </span>
                        )}
                      </div>
                    )}

                    {statement.remaining > 0 && (
                      <div
                        className={cn(
                          'flex flex-wrap items-center justify-between gap-2 text-[11px]',
                          hasCharges && 'mt-0.5',
                        )}
                      >
                        <span className="inline-flex items-center gap-1.5 text-foreground-secondary">
                          <span className="font-semibold">
                            {t.accounts.creditCard.statementMinimumLabel}
                          </span>
                          <MoneyValue
                            amount={Math.min(statement.minPayment, statement.remaining)}
                            currency={account.currency}
                            className="font-bold text-foreground"
                          />
                        </span>
                        {accounts.length > 1 && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => openPayStatementSheet(statement.remaining)}
                            className="gap-1.5 text-[11px] font-bold"
                          >
                            <CreditCard className="w-3.5 h-3.5" />
                            {t.accounts.creditCard.payStatementBtn}
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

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
                      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-foreground-secondary min-w-0">
                        {m.isCross && m.exchangeRateUsed && m.counterpartyCurrency ? (
                          <>
                            <span className="font-mono text-foreground-secondary break-words">
                              {formatNaturalForexRate(
                                m.type === 'transfer_out' ? m.currency : m.counterpartyCurrency,
                                m.type === 'transfer_out' ? m.counterpartyCurrency : m.currency,
                                m.exchangeRateUsed
                              ).formattedText}
                            </span>
                            <span className="hidden sm:inline">•</span>
                          </>
                        ) : m.description ? (
                          <>
                            <span className="truncate max-w-40 sm:max-w-60 text-foreground-secondary">
                              {m.description}
                            </span>
                            <span className="hidden sm:inline">•</span>
                          </>
                        ) : null}
                        <span className="flex shrink-0 items-center gap-1.5">
                          <span>
                            {formatDate(
                              instantToDateStringInTimeZone(m.date, timeZone),
                              'dd MMM yyyy',
                              language,
                            )}
                          </span>
                          <span className="font-mono text-foreground-secondary">
                            {formatInstantInTimeZone(
                              m.createdAt ?? m.date,
                              timeZone,
                              {
                                hour: '2-digit',
                                minute: '2-digit',
                                hour12: language === 'en',
                              },
                              language === 'en' ? 'en-US' : 'id-ID',
                            )}
                          </span>
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="ml-3 flex min-w-0 max-w-[45%] flex-col items-end">
                    <MoneyValue
                      amount={isPlus ? m.amount : -m.amount}
                      currency={m.currency}
                      showSign={isPlus}
                      className={cn(
                        'max-w-full break-words text-right text-xs font-bold tracking-tight [overflow-wrap:anywhere] sm:text-sm',
                        isPlus ? 'text-success' : 'text-foreground'
                      )}
                    />

                  </div>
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

      <TransferModal
        isOpen={isTransferModalOpen || Boolean(editingTransferId)}
        onClose={() => {
          setIsTransferModalOpen(false)
          setEditingTransferId(null)
          setTransferPrefill(null)
        }}
        accounts={accounts}
        defaultFromAccountId={transferPrefill?.toAccountId ? undefined : account.id}
        defaultToAccountId={transferPrefill?.toAccountId}
        defaultAmount={transferPrefill?.amount}
        defaultAmountCurrency={transferPrefill?.toAccountId ? account.currency : undefined}
        initialRates={rates && typeof rates === "object" ? rates : undefined}
        initialRatesAsOf={ratesAsOf}
        editTransferId={editingTransferId}
        onSuccess={() => {
          router.refresh()
        }}
      />

      <TransferDetailModal
        isOpen={!!selectedTransfer}
        onClose={() => setSelectedTransfer(null)}
        mutation={selectedTransfer}
        currentAccountName={account.name}
        onEdit={() => {
          if (!selectedTransfer) return
          setEditingTransferId(selectedTransfer.id)
          setSelectedTransfer(null)
        }}
        onSuccess={() => {
          router.refresh()
        }}
      />
    </div>
  )
}
