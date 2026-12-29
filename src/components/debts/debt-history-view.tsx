'use client'

import React, { useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { EnrichedDebtPayment, deleteDebtPayment, getDebtPaymentsPage, type DebtWriteOffEvent } from '@/actions/debts'
import { Account, Debt } from '@/types/database'
import { MoneyValue } from '@/components/ui/money-display'
import { formatDate } from '@/lib/utils/date'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { DebtPaymentEditModal } from '@/components/debts/debt-payment-edit-modal'
import { useLanguage } from '@/lib/i18n/language-context'
import { toNum } from '@/lib/debts/debt-schedule'
// privacy handled by MoneyValue
import { toast } from 'sonner'
import {
  ArrowLeft,
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Eraser,
  Pencil,
  Trash2,
} from 'lucide-react'

interface DebtHistoryViewProps {
  debt: Debt
  accounts: Account[]
  initialPayments: EnrichedDebtPayment[]
  totalPayments: number
  writeOffs?: DebtWriteOffEvent[]
}

export function DebtHistoryView({ debt, accounts, initialPayments, totalPayments, writeOffs = [] }: DebtHistoryViewProps) {
  const router = useRouter()
  const { t, language } = useLanguage()
  // Server-paginated payments: first page arrives as props, load-more
  // appends subsequent pages (previously the whole history was loaded
  // and sliced locally in 30s).
  const [payments, setPayments] = useState(initialPayments)
  const [prevInitialPayments, setPrevInitialPayments] = useState(initialPayments)
  if (initialPayments !== prevInitialPayments) {
    setPrevInitialPayments(initialPayments)
    setPayments(initialPayments)
  }
  const [isLoadingMore, setIsLoadingMore] = useState(false)
  const [editingPayment, setEditingPayment] = useState<EnrichedDebtPayment | null>(null)
  const [deletingPaymentId, setDeletingPaymentId] = useState<string | null>(null)
  const [confirmDeletePaymentId, setConfirmDeletePaymentId] = useState<string | null>(null)

  const isDebt = debt.type === 'debt'
  const isPaid = debt.status === 'paid' || Number(debt.remaining_amount) <= 0

  const handleDeletePayment = async (paymentId: string) => {
    setDeletingPaymentId(paymentId)
    try {
      const res = await deleteDebtPayment(paymentId, debt.id)
      if (res?.error) {
        toast.error(t.debts.deletePaymentFailed, { description: res.error })
      } else {
        toast.success(t.debts.deletePaymentSuccess)
        setConfirmDeletePaymentId(null)
        router.refresh()
      }
    } catch (err) {
      const msg = (err as Error).message
      toast.error(t.common.error, { description: msg })
    } finally {
      setDeletingPaymentId(null)
    }
  }

  const handleLoadMore = async (showAll = false) => {
    if (isLoadingMore || payments.length >= totalPayments) return
    setIsLoadingMore(true)
    try {
      let offset = payments.length
      for (;;) {
        const page = await getDebtPaymentsPage(debt.id, offset, 30)
        if (page.payments.length === 0) break
        setPayments((prev) => {
          const seen = new Set(prev.map((p) => p.id))
          return [...prev, ...page.payments.filter((p) => !seen.has(p.id))]
        })
        offset += page.payments.length
        if (!showAll || offset >= totalPayments || page.payments.length < 30) break
      }
    } catch {
      // Leave the button available for a retry.
    } finally {
      setIsLoadingMore(false)
    }
  }

  const timeline = useMemo(() => {
    const items: Array<
      | { kind: 'payment'; date: string; createdAt: string; payment: EnrichedDebtPayment }
      | { kind: 'writeoff'; date: string; createdAt: string; writeOff: DebtWriteOffEvent }
    > = []
    for (const p of payments) {
      items.push({ kind: 'payment', date: p.payment_date, createdAt: p.created_at || p.payment_date, payment: p })
    }
    for (const w of writeOffs) {
      const d = w.created_at ? String(w.created_at).slice(0, 10) : ''
      items.push({ kind: 'writeoff', date: d, createdAt: w.created_at, writeOff: w })
    }
    items.sort((a, b) => {
      const byDate = new Date(b.date).getTime() - new Date(a.date).getTime()
      if (byDate !== 0) return byDate
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    })
    return items
  }, [payments, writeOffs])

  const sortedPayments = [...payments].sort(
    (a, b) => new Date(b.payment_date).getTime() - new Date(a.payment_date).getTime()
  )

  return (
    <div className="flex flex-col gap-4 sm:gap-5 max-w-xl mx-auto w-full px-0.5">
      {/* Back to detail */}
      <Link
        href={`/debts/${debt.id}`}
        className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground-secondary hover:text-foreground transition-colors"
      >
        <ArrowLeft className="w-4 h-4" />
        <span>{t.common.back}</span>
      </Link>

      {/* History header */}
      <div className="flex items-center justify-between gap-3 px-0.5">
        <div className="flex items-center gap-2.5 min-w-0">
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
            <h1 className="text-sm sm:text-base font-bold text-foreground truncate">
              {t.debts.installmentsTitle}
            </h1>
            <span className="text-[10px] text-foreground-secondary truncate">
              {debt.counterparty_name}
            </span>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className="text-[11px] font-mono text-foreground-secondary">{totalPayments}</span>
          {isPaid && (
            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-success">
              <CheckCircle2 className="w-3.5 h-3.5" />
              {t.debts.paidStatus}
            </span>
          )}
        </div>
      </div>

      {/* History list (payments + write-offs merged) */}
      {timeline.length === 0 ? (
        <div className="p-8 text-center glass-soft rounded-2xl text-foreground-secondary text-xs">
          {t.debts.installmentsEmpty}
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {timeline.map((item, idx) => {
            if (item.kind === 'writeoff') {
              const w = item.writeOff
              const hasSplit = (Number(w.interest_amount) > 0 || Number(w.fee_amount) > 0)
              return (
                <div key={`wo-${w.id}`} className="flex items-center justify-between p-3 sm:p-3.5 rounded-xl glass transition-all hover:ring-1 hover:ring-border-strong gap-3">
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <div className="w-7 h-7 rounded-full celestial-warning-chip border flex items-center justify-center shrink-0">
                      <Eraser className="w-3.5 h-3.5" />
                    </div>
                    <div className="flex flex-col min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <MoneyValue amount={toNum(w.amount)} currency={debt.currency} className="text-xs sm:text-sm font-bold text-foreground break-words [overflow-wrap:anywhere]" />
                        <span className="text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-md celestial-warning-chip border shrink-0">
                          {isDebt ? t.debts.forgivenStatus : t.debts.writtenOffStatus}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1 text-[10px] font-mono text-foreground-secondary">
                        <Clock className="w-3 h-3 shrink-0" />
                        <span>{formatDate(item.date, 'd MMM yyyy', language)}</span>
                        {hasSplit && (
                          <>
                            <span className="inline-flex items-center gap-1 rounded glass-soft px-1.5 py-px text-[9px]">
                              <span className="font-sans">{t.debts.principalLabel}</span>
                              <MoneyValue amount={toNum(w.principal_amount)} currency={debt.currency} className="font-mono font-semibold" />
                            </span>
                            {Number(w.interest_amount) > 0 && (
                              <span className="inline-flex items-center gap-1 rounded glass-soft px-1.5 py-px text-[9px]">
                                <span className="font-sans">{t.debts.interestRemaining}</span>
                                <MoneyValue amount={toNum(w.interest_amount)} currency={debt.currency} className="font-mono font-semibold" />
                              </span>
                            )}
                            {Number(w.fee_amount) > 0 && (
                              <span className="inline-flex items-center gap-1 rounded glass-soft px-1.5 py-px text-[9px]">
                                <span className="font-sans">{t.debts.feeRemaining}</span>
                                <MoneyValue amount={toNum(w.fee_amount)} currency={debt.currency} className="font-mono font-semibold" />
                              </span>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )
            }

            const p = item.payment
            const paymentIndex = sortedPayments.findIndex((sp) => sp.id === p.id)
            const number = paymentIndex >= 0 ? totalPayments - paymentIndex : totalPayments - idx
            return (
              <div key={p.id} className="flex items-center justify-between p-3 sm:p-3.5 rounded-xl glass transition-all hover:ring-1 hover:ring-border-strong gap-3">
                {p.linked_transaction_id ? (
                  <Link href={`/transactions/${p.linked_transaction_id}`} className="flex items-center gap-3 min-w-0 flex-1 hover:opacity-80 transition-opacity cursor-pointer group">
                    <div className="w-7 h-7 rounded-full celestial-success-chip border flex items-center justify-center text-xs font-bold shrink-0 group-hover:scale-105 transition-transform">{number}</div>
                    <div className="flex flex-col min-w-0">
                      <MoneyValue amount={p.amount} currency={debt.currency} className="text-xs sm:text-sm font-bold text-foreground break-words [overflow-wrap:anywhere] group-hover:text-success transition-colors" />
                      <div className="flex flex-wrap items-center gap-1 text-[10px] font-mono text-foreground-secondary">
                        <Clock className="w-3 h-3 shrink-0" />
                        <span>
                          {formatDate(p.payment_date, 'd MMM yyyy', language)}
                          {(() => {
                            const allocs = p.allocations ?? []
                            const interest = allocs.reduce((s, a) => s + toNum(a.interest_amount), 0)
                            const fee = allocs.reduce((s, a) => s + toNum(a.fee_amount), 0)
                            if (interest <= 0 && fee <= 0) return null
                            return (
                              <>
                                <span className="inline-flex items-center gap-1 rounded glass-soft px-1.5 py-px text-[9px]">
                                  <span className="font-sans">{t.debts.interestRemaining}</span>
                                  <MoneyValue amount={interest} currency={debt.currency} className="font-mono font-semibold" />
                                </span>
                                {fee > 0 && (
                                  <span className="inline-flex items-center gap-1 rounded glass-soft px-1.5 py-px text-[9px]">
                                    <span className="font-sans">{t.debts.feeRemaining}</span>
                                    <MoneyValue amount={fee} currency={debt.currency} className="font-mono font-semibold" />
                                  </span>
                                )}
                              </>
                            )
                          })()}
                        </span>
                      </div>
                    </div>
                  </Link>
                ) : (
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <div className="w-7 h-7 rounded-full celestial-success-chip border flex items-center justify-center text-xs font-bold shrink-0">{number}</div>
                    <div className="flex flex-col min-w-0">
                      <MoneyValue amount={p.amount} currency={debt.currency} className="text-xs sm:text-sm font-bold text-foreground break-words [overflow-wrap:anywhere]" />
                      <div className="flex flex-wrap items-center gap-1 text-[10px] font-mono text-foreground-secondary">
                        <Clock className="w-3 h-3 shrink-0" />
                        <span>
                          {formatDate(p.payment_date, 'd MMM yyyy', language)}
                          {(() => {
                            const allocs = p.allocations ?? []
                            const interest = allocs.reduce((s, a) => s + toNum(a.interest_amount), 0)
                            const fee = allocs.reduce((s, a) => s + toNum(a.fee_amount), 0)
                            if (interest <= 0 && fee <= 0) return null
                            return (
                              <>
                                <span className="inline-flex items-center gap-1 rounded glass-soft px-1.5 py-px text-[9px]">
                                  <span className="font-sans">{t.debts.interestRemaining}</span>
                                  <MoneyValue amount={interest} currency={debt.currency} className="font-mono font-semibold" />
                                </span>
                                {fee > 0 && (
                                  <span className="inline-flex items-center gap-1 rounded glass-soft px-1.5 py-px text-[9px]">
                                    <span className="font-sans">{t.debts.feeRemaining}</span>
                                    <MoneyValue amount={fee} currency={debt.currency} className="font-mono font-semibold" />
                                  </span>
                                )}
                              </>
                            )
                          })()}
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                {/* Edit / delete installment */}
                <div className="flex items-center gap-1 shrink-0">
                  <Button type="button" variant="ghost" size="icon" onClick={() => setEditingPayment(p)} className="h-auto w-auto p-1.5 text-foreground-secondary hover:text-foreground rounded-md" title={t.common.edit}>
                    <Pencil className="w-3.5 h-3.5" />
                  </Button>
                  <button type="button" disabled={Boolean(deletingPaymentId)} onClick={() => setConfirmDeletePaymentId(p.id)} className="p-1.5 text-foreground-secondary hover:text-destructive rounded-md transition-colors cursor-pointer disabled:opacity-50" title={t.common.delete}>
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )
          })}

          {/* Pagination */}
          {payments.length < totalPayments && (
            <div className="pt-1 flex flex-col sm:flex-row items-center justify-between gap-3 p-3.5 rounded-xl glass-soft text-xs">
              <span className="text-foreground-secondary font-medium text-center sm:text-left">
                {t.common.showing} <span className="font-bold text-foreground">{payments.length}</span> / {totalPayments}
              </span>
              <div className="flex items-center gap-2 w-full sm:w-auto">
                <Button variant="outline" size="sm" onClick={() => void handleLoadMore(false)} disabled={isLoadingMore} isLoading={isLoadingMore} className="flex-1 sm:flex-initial text-xs font-bold cursor-pointer">
                  {t.common.loadMore} (+{Math.min(30, totalPayments - payments.length)})
                </Button>
                <Button variant="ghost" size="sm" onClick={() => void handleLoadMore(true)} disabled={isLoadingMore} className="flex-1 sm:flex-initial text-xs text-foreground-secondary hover:text-foreground cursor-pointer">
                  {t.common.showAll}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Payment Edit Modal */}
      <DebtPaymentEditModal
        isOpen={Boolean(editingPayment)}
        onClose={() => setEditingPayment(null)}
        payment={editingPayment}
        debt={debt}
        accounts={accounts}
        onSuccess={() => {
          setEditingPayment(null)
          router.refresh()
        }}
      />

      <ConfirmDialog
        isOpen={Boolean(confirmDeletePaymentId)}
        onClose={() => {
          if (!deletingPaymentId) setConfirmDeletePaymentId(null)
        }}
        onConfirm={() => {
          if (confirmDeletePaymentId) void handleDeletePayment(confirmDeletePaymentId)
        }}
        isLoading={Boolean(deletingPaymentId && deletingPaymentId === confirmDeletePaymentId)}
        title={t.debts.deleteConfirmTitle}
        message={
          language === 'id'
            ? 'Hapus cicilan ini? Transaksi tercatat terkait juga akan dihapus dan saldo akan disesuaikan.'
            : 'Delete this installment? The linked recorded transaction will also be deleted and balances will be adjusted.'
        }
      />
    </div>
  )
}
