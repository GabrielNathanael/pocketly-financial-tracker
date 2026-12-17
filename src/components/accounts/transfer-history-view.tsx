'use client'

import React, { useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import type { Account, EnrichedTransfer } from '@/types/database'
import type { AccountMutation } from '@/actions/accounts'
import { TransferDetailModal } from '@/components/accounts/transfer-detail-modal'
import { TransferModal } from '@/components/accounts/transfer-modal'
import { DateRangePicker } from '@/components/ui/date-range-picker'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { DynamicIcon } from '@/components/ui/dynamic-icon'
import { EmptyState } from '@/components/ui/empty-state'
import { MoneyValue } from '@/components/ui/money-display'
import { Button } from '@/components/ui/button'
import { useLanguage } from '@/lib/i18n/language-context'
import { useTimeZone } from '@/lib/timezone/timezone-context'
import {
  formatDate,
  formatInstantInTimeZone,
  instantToDateStringInTimeZone,
} from '@/lib/utils/date'
import { formatNaturalForexRate } from '@/lib/utils/currency'
import { ArrowLeft, ArrowRightLeft, ChevronDown } from 'lucide-react'

const PAGE_SIZE = 30

interface TransferHistoryViewProps {
  transfers: EnrichedTransfer[]
  accounts: Account[]
}

export function TransferHistoryView({
  transfers,
  accounts,
}: TransferHistoryViewProps) {
  const { t, language } = useLanguage()
  const timeZone = useTimeZone()
  const router = useRouter()

  const [accountFilter, setAccountFilter] = useState('all')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE)
  const [selectedTransfer, setSelectedTransfer] =
    useState<EnrichedTransfer | null>(null)
  const [editingTransfer, setEditingTransfer] = useState<EnrichedTransfer | null>(null)

  const locale = language === 'en' ? 'en-US' : 'id-ID'

  const accountById = useMemo(
    () => new Map(accounts.map((account) => [account.id, account])),
    [accounts],
  )

  const sortedTransfers = useMemo(
    () =>
      [...transfers].sort(
        (a, b) =>
          b.transfer_date.localeCompare(a.transfer_date) ||
          b.created_at.localeCompare(a.created_at),
      ),
    [transfers],
  )

  const filteredTransfers = useMemo(
    () =>
      sortedTransfers.filter((transfer) => {
        if (
          accountFilter !== 'all' &&
          transfer.from_account_id !== accountFilter &&
          transfer.to_account_id !== accountFilter
        ) {
          return false
        }
        if (startDate || endDate) {
          const day = instantToDateStringInTimeZone(transfer.transfer_date, timeZone)
          if (startDate && day < startDate) return false
          if (endDate && day > endDate) return false
        }
        return true
      }),
    [sortedTransfers, accountFilter, startDate, endDate, timeZone],
  )

  const visibleTransfers = filteredTransfers.slice(0, visibleCount)

  const accountName = (account?: Account) => account?.name || t.transfer.unknownAccount

  const dayLabel = (value: string) =>
    formatDate(instantToDateStringInTimeZone(value, timeZone), 'dd MMM yyyy', language)

  const timeLabel = (value: string) =>
    formatInstantInTimeZone(
      value,
      timeZone,
      { hour: '2-digit', minute: '2-digit', hour12: language === 'en' },
      locale,
    )

  const fromAccount = selectedTransfer
    ? selectedTransfer.from_account ?? accountById.get(selectedTransfer.from_account_id)
    : undefined
  const toAccount = selectedTransfer
    ? selectedTransfer.to_account ?? accountById.get(selectedTransfer.to_account_id)
    : undefined

  const selectedMutation: AccountMutation | null = selectedTransfer
    ? (() => {
        const isCross = selectedTransfer.from_currency !== selectedTransfer.to_currency
        const rate = Number(selectedTransfer.exchange_rate_used) || 1
        const targetName = accountName(toAccount)
        return {
          id: selectedTransfer.id,
          date: selectedTransfer.transfer_date,
          createdAt: selectedTransfer.created_at,
          type: 'transfer_out',
          amount: Number(selectedTransfer.amount),
          currency: selectedTransfer.from_currency,
          title: isCross
            ? t.transfer.exchangeTo.replace('{name}', targetName)
            : t.transfer.transferTo.replace('{name}', targetName),
          description: selectedTransfer.description,
          counterpartyOrCategory: targetName,
          isCross,
          exchangeRateUsed: rate,
          counterpartyCurrency: selectedTransfer.to_currency,
          receivedAmount: Number(selectedTransfer.amount) * rate,
          exchangeRateAsOf: selectedTransfer.exchange_rate_as_of,
          exchangeRateSource: selectedTransfer.exchange_rate_source,
        } as AccountMutation
      })()
    : null

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
      <Link
        href="/accounts"
        className="inline-flex items-center gap-1.5 self-start text-xs font-semibold text-foreground-secondary transition-colors hover:text-foreground"
      >
        <ArrowLeft className="h-4 w-4" />
        <span>{t.accounts.backToAccounts}</span>
      </Link>

      <div className="min-w-0">
        <h1 className="text-2xl font-extrabold tracking-tight text-foreground sm:text-3xl">
          {t.transfer.historyTitle}
        </h1>
        <p className="mt-1 text-sm text-foreground-secondary">
          {t.transfer.historySubtitle}
        </p>
      </div>

      <div className="glass-soft flex flex-col gap-2.5 rounded-xl p-3 sm:flex-row sm:items-center">
        <div className="min-w-0 flex-1">
          <Select
            value={accountFilter}
            onValueChange={(value) => {
              setAccountFilter(value)
              setVisibleCount(PAGE_SIZE)
            }}
          >
            <SelectTrigger className="h-10 w-full text-xs">
              <SelectValue placeholder={t.transfer.historyAllAccounts} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t.transfer.historyAllAccounts}</SelectItem>
              {accounts.map((account) => (
                <SelectItem key={account.id} value={account.id}>
                  {account.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <DateRangePicker
          startDate={startDate}
          endDate={endDate}
          onChange={(start, end) => {
            setStartDate(start)
            setEndDate(end)
            setVisibleCount(PAGE_SIZE)
          }}
          className="sm:w-auto"
        />
      </div>

      <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-foreground-secondary">
        <span>
          {t.transfer.historyCount.replace('{n}', String(filteredTransfers.length))}
        </span>
      </div>

      {filteredTransfers.length === 0 ? (
        <EmptyState
          icon="History"
          title={t.transfer.historyEmptyTitle}
          description={t.transfer.historyEmptyDesc}
          mascot="idle"
        />
      ) : (
        <div className="flex flex-col gap-2.5">
          {visibleTransfers.map((transfer) => {
            const from = transfer.from_account ?? accountById.get(transfer.from_account_id)
            const to = transfer.to_account ?? accountById.get(transfer.to_account_id)
            const isCross = transfer.from_currency !== transfer.to_currency
            const rate = Number(transfer.exchange_rate_used) || 1
            const receivedAmount = Number(transfer.amount) * rate
            const feeAmount = Number(transfer.fee_amount) || 0

            return (
              <button
                key={transfer.id}
                type="button"
                onClick={() => setSelectedTransfer(transfer)}
                className="glass flex cursor-pointer flex-col gap-2.5 rounded-xl p-3.5 text-left transition-colors hover:glass-strong sm:p-4"
              >
                <div className="flex flex-col gap-1">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md glass-soft text-foreground">
                      <DynamicIcon name={from?.icon || 'Wallet'} className="h-3.5 w-3.5" />
                    </span>
                    <span className="truncate text-xs font-bold text-foreground">
                      {accountName(from)}
                    </span>
                    <ArrowRightLeft className="h-3 w-3 shrink-0 text-foreground-secondary" />
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md glass-soft text-foreground">
                      <DynamicIcon name={to?.icon || 'Wallet'} className="h-3.5 w-3.5" />
                    </span>
                    <span className="truncate text-xs font-bold text-foreground">
                      {accountName(to)}
                    </span>
                  </div>
                  <MoneyValue
                    amount={Number(transfer.amount)}
                    currency={transfer.from_currency}
                    className="font-mono text-sm font-bold"
                  />
                </div>

                {isCross && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-foreground-secondary">
                    <span>
                      {t.transfer.historyRate}:{' '}
                      {formatNaturalForexRate(
                        transfer.from_currency,
                        transfer.to_currency,
                        rate,
                      ).formattedText}
                    </span>
                    <span className="flex items-center gap-1">
                      <span>{t.transfer.historyReceived}</span>
                      <MoneyValue
                        amount={receivedAmount}
                        currency={transfer.to_currency}
                        className="font-bold text-success"
                      />
                    </span>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-foreground-secondary">
                  <span className="flex items-center gap-1.5">
                    <span>{dayLabel(transfer.transfer_date)}</span>
                    <span>{timeLabel(transfer.created_at)}</span>
                  </span>
                  {feeAmount > 0 && (
                    <span className="flex items-center gap-1">
                      <span>{t.transfer.historyFee}:</span>
                      <MoneyValue
                        amount={feeAmount}
                        currency={transfer.fee_currency ?? transfer.from_currency}
                      />
                    </span>
                  )}
                </div>

                {transfer.description && (
                  <p className="line-clamp-1 text-[11px] text-foreground-secondary">
                    {transfer.description}
                  </p>
                )}
              </button>
            )
          })}

          {visibleCount < filteredTransfers.length && (
            <Button
              type="button"
              variant="outline"
              onClick={() => setVisibleCount((count) => count + PAGE_SIZE)}
              className="mx-auto mt-1 gap-1.5"
            >
              <ChevronDown className="h-3.5 w-3.5" />
              {t.transfer.historyLoadMore}
            </Button>
          )}
        </div>
      )}

      <TransferDetailModal
        isOpen={!!selectedTransfer}
        onClose={() => setSelectedTransfer(null)}
        mutation={selectedMutation}
        currentAccountName={accountName(fromAccount)}
        onEdit={() => {
          if (!selectedTransfer) return
          setEditingTransfer(selectedTransfer)
          setSelectedTransfer(null)
        }}
        onSuccess={() => router.refresh()}
      />

      <TransferModal
        isOpen={Boolean(editingTransfer)}
        onClose={() => setEditingTransfer(null)}
        accounts={accounts}
        editTransfer={editingTransfer}
        onSuccess={() => router.refresh()}
      />
    </div>
  )
}
