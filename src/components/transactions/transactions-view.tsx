'use client'

import React, { useState, useTransition } from 'react'
import { useRouter, usePathname, useSearchParams } from 'next/navigation'
import { EnrichedTransaction, Account, Category } from '@/types/database'
import { TransactionsHeader } from './transactions-header'
import { TransactionFilters } from './transaction-filters'
import { TransactionList } from './transaction-list'
import { TransactionSkeletonList } from './transaction-skeleton'
import { Hash, Trash2, FolderInput, Tag, Calculator } from 'lucide-react'
import { formatCurrency, type ForexRatesMap } from '@/lib/utils/currency'
import { useLanguage } from '@/lib/i18n/language-context'
import { toast } from 'sonner'
import { TagInput } from '@/components/tags/tag-input'
import { bulkAddTags, bulkRemoveTags } from '@/actions/bulk-tags'
import { bulkDeleteTransactions, bulkUpdateCategory } from '@/actions/bulk-transactions'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/modal'
import { SearchableSelect } from '@/components/ui/searchable-select'

interface TransactionsViewProps {
  transactions: EnrichedTransaction[]
  accounts: Account[]
  categories: Category[]
  availableTags: string[]
  activeCategories?: string[]
  activeTag?: string
  activeTags?: string[]
  exchangeRates?: ForexRatesMap
}

export function TransactionsView({
  transactions,
  accounts,
  categories,
  availableTags,
  activeCategories = [],
  activeTag,
  activeTags = [],
  exchangeRates,
}: TransactionsViewProps) {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const { t } = useLanguage()
  const [isPending, startTransition] = useTransition()
  const [bulkMode, setBulkMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [bulkTags, setBulkTags] = useState<string[]>([])
  const [bulkCategoryId, setBulkCategoryId] = useState('')
  const [pendingAction, setPendingAction] = useState<
    'tags' | 'category' | 'delete' | null
  >(null)
  const [bulkTagMode, setBulkTagMode] = useState<'add' | 'remove'>('add')
  const [isApplying, setIsApplying] = useState(false)
  const [showTotal, setShowTotal] = useState(false)

  const selectedTransactions = transactions.filter((tx) => selectedIds.includes(tx.id))
  const totalsByCurrency = selectedTransactions.reduce<Record<string, { expense: number; income: number }>>(
    (acc, tx) => {
      const currency = tx.currency || tx.account?.currency || 'IDR'
      if (!acc[currency]) acc[currency] = { expense: 0, income: 0 }
      const amount = Number(tx.amount) || 0
      if (tx.type === 'expense') acc[currency].expense += amount
      else acc[currency].income += amount
      return acc
    },
    {},
  )
  const currencyEntries = Object.entries(totalsByCurrency)
  const totalGridColsClass =
    currencyEntries.length <= 1
      ? 'grid-cols-1'
      : currencyEntries.length === 2
        ? 'grid-cols-1 sm:grid-cols-2'
        : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
  const selectedCategory = categories.find((c) => c.id === bulkCategoryId)
  const compatibleCount = selectedCategory
    ? selectedTransactions.filter((tx) => tx.type === selectedCategory.type).length
    : 0

  const handleConfirmBulk = async () => {
    if (!pendingAction) return
    setIsApplying(true)

    // Semua hasil filter bisa lebih dari 200 — jalankan per potongan.
    let error: string | undefined
    for (let i = 0; i < selectedIds.length; i += 200) {
      const chunk = selectedIds.slice(i, i + 200)
      let result: { error?: string; updated?: number }
      if (pendingAction === 'tags') {
        result =
          bulkTagMode === 'add'
            ? await bulkAddTags(chunk, bulkTags)
            : await bulkRemoveTags(chunk, bulkTags)
      } else if (pendingAction === 'category') {
        result = await bulkUpdateCategory(chunk, bulkCategoryId)
      } else {
        result = await bulkDeleteTransactions(chunk)
      }
      if (result.error) {
        error = result.error
        break
      }
    }

    setIsApplying(false)
    if (error) {
      toast.error(error)
      return
    }
    setPendingAction(null)
    setSelectedIds([])
    setShowTotal(false)
    router.refresh()
  }

  const handleFilterChange = (updates: Record<string, string | null>) => {
    const params = new URLSearchParams(searchParams.toString())
    for (const [key, value] of Object.entries(updates)) {
      if (value === null || value === '' || value === 'all') {
        params.delete(key)
      } else {
        params.set(key, value)
      }
    }
    startTransition(() => {
      router.replace(`${pathname}?${params.toString()}`)
    })
  }

  const handleReset = () => {
    startTransition(() => {
      router.replace(pathname)
    })
  }

  return (
    <div className="flex flex-col gap-4">
      {/* Dynamic Bilingual Header */}
      <TransactionsHeader count={transactions.length} />

      {/* Filter Bar with Skeleton Feedback Hook */}
      <TransactionFilters
        accounts={accounts}
        categories={categories}
        availableTags={availableTags}
        isPending={isPending}
        onFilterChange={handleFilterChange}
        onReset={handleReset}
        bulkMode={bulkMode}
        onToggleBulkMode={() => setBulkMode(!bulkMode)}
      />

      {/* Active filter summary pill */}
      {(activeTag && activeTag !== 'all') || activeTags.length > 0 || activeCategories.length > 0 ? (
        <div className="p-3.5 rounded-xl gloss-strong flex items-center justify-between shadow-xs">
          <div className="flex items-center gap-2">
            <div className="p-1.5 rounded-lg glass-soft">
              <Hash className="w-4 h-4" />
            </div>
            <div>
              <span className="text-[10px] uppercase font-bold tracking-wider opacity-70 block">
                {t.tags.multiFilter}
              </span>
              <span className="text-sm font-bold">
                {activeTag && activeTag !== 'all'
                  ? `#${activeTag}`
                  : activeTags.length > 0
                    ? activeTags.map((tag) => `#${tag}`).join(' / ')
                    : activeCategories
                        .map((id) => categories.find((category) => category.id === id)?.name ?? id)
                        .join(' / ')}
              </span>
            </div>
          </div>
          <div className="text-right">
            <span className="text-[10px] uppercase font-bold tracking-wider opacity-70 block">
              {t.tags.analyticsTransactions}
            </span>
            <span className="text-sm font-mono font-bold">
              {transactions.length} {t.tags.analyticsTransactions}
            </span>
          </div>
        </div>
      ) : null}

      {/* Bulk toolbar hanya muncul saat aktif; toggle-nya ada di bar filter (ikon saja) */}
      {bulkMode && (
        <div className="glass sticky top-2 z-20 flex flex-col gap-2.5 rounded-xl p-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <span className="text-xs text-foreground-secondary">
              {t.tags.bulkSelected.replace('{count}', String(selectedIds.length))}
            </span>
            <button
              type="button"
              onClick={() =>
                setSelectedIds(
                  selectedIds.length === transactions.length
                    ? []
                    : transactions.map((tx) => tx.id),
                )
              }
              className="text-xs font-bold text-primary"
            >
              {selectedIds.length === transactions.length
                ? t.tags.bulkClear.replace('{count}', String(selectedIds.length))
                : t.tags.bulkSelectAll.replace('{count}', String(transactions.length))}
            </button>
            {selectedIds.length > 0 && (
              <button
                type="button"
                title={showTotal ? t.tags.bulkHideTotal : t.tags.bulkShowTotal}
                aria-label={showTotal ? t.tags.bulkHideTotal : t.tags.bulkShowTotal}
                aria-pressed={showTotal}
                onClick={() => setShowTotal(!showTotal)}
                className={`ml-auto inline-flex h-7 w-7 items-center justify-center rounded-md border transition-colors ${
                  showTotal
                    ? 'gloss-strong border border-primary/20'
                    : 'border-border glass-soft text-foreground-secondary hover:glass-strong'
                }`}
              >
                <Calculator className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="flex flex-col gap-3">
            {/* Total tampil hanya kalau lu minta — nggak langsung muncul */}
            {showTotal && (
              <div className="glass-soft rounded-lg p-2.5">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                    {t.tags.bulkTotal}
                  </span>
                  <span className="text-[10px] text-foreground-secondary">
                    {selectedIds.length} {t.tags.analyticsTransactions}
                  </span>
                </div>
                {selectedIds.length === 0 ? (
                  <div className="flex items-center gap-2 rounded-md border border-dashed border-border glass-soft px-3 py-3 text-xs text-foreground-secondary">
                    <Calculator className="h-4 w-4 shrink-0" />
                    {t.tags.bulkTotalEmpty}
                  </div>
                ) : (
                  <div className={`grid gap-2 ${totalGridColsClass}`}>
                    {currencyEntries.map(([currency, totals]) => {
                      const net = totals.income - totals.expense
                      return (
                        <div
                          key={currency}
                          className="glass-soft flex min-w-0 items-center justify-between gap-2 rounded-md px-2.5 py-2"
                        >
                          <div className="min-w-0">
                            <p className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                              {currency}
                            </p>
                            <p className="truncate text-[10px] text-foreground-secondary">
                              +{formatCurrency(totals.income, currency, { compact: true })} · -{formatCurrency(totals.expense, currency, { compact: true })}
                            </p>
                          </div>
                          <p className={`shrink-0 text-sm font-bold tnum ${net >= 0 ? 'text-success' : 'text-destructive'}`}>
                            {formatCurrency(net, currency)}
                          </p>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Cuma 3 aksi, semua input pindah ke dialog */}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <Button
                size="sm"
                variant="outline"
                disabled={selectedIds.length === 0}
                onClick={() => {
                  setBulkTagMode('add')
                  setBulkTags([])
                  setPendingAction('tags')
                }}
              >
                <Tag className="mr-1.5 h-3.5 w-3.5" />
                {t.tags.bulkTagAction}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={selectedIds.length === 0}
                onClick={() => setPendingAction('category')}
              >
                <FolderInput className="mr-1.5 h-3.5 w-3.5" />
                {t.tags.bulkCategory}
              </Button>
              <Button
                size="sm"
                variant="danger"
                disabled={selectedIds.length === 0}
                onClick={() => setPendingAction('delete')}
              >
                <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                {t.tags.bulkDelete}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Semua input bulk ada di dalam dialog — toolbar cuma tempat milih + 3 aksi */}
      <Modal
        isOpen={pendingAction !== null}
        onClose={() => setPendingAction(null)}
        title={
          pendingAction === 'delete'
            ? t.tags.bulkDelete
            : pendingAction === 'category'
              ? t.tags.bulkCategory
              : t.tags.bulkTagAction
        }
        maxWidth="md"
      >
        <div className="flex flex-col gap-4 p-5">
          {pendingAction === 'tags' && (
            <>
              <div className="glass-soft flex gap-1 rounded-lg p-0.5">
                <button
                  type="button"
                  onClick={() => setBulkTagMode('add')}
                  className={`flex-1 rounded-md px-2 py-1.5 text-xs font-bold ${bulkTagMode === 'add' ? 'glass text-foreground' : 'text-foreground-secondary'}`}
                >
                  {t.tags.bulkAddToSelected}
                </button>
                <button
                  type="button"
                  onClick={() => setBulkTagMode('remove')}
                  className={`flex-1 rounded-md px-2 py-1.5 text-xs font-bold ${bulkTagMode === 'remove' ? 'glass text-foreground' : 'text-foreground-secondary'}`}
                >
                  {t.tags.bulkRemoveFromSelected}
                </button>
              </div>
              <div className="flex flex-col gap-1">
                <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                  {t.tags.bulkTagsToApply}
                </span>
                <TagInput
                  value={bulkTags}
                  onChange={setBulkTags}
                  suggestions={availableTags}
                  placeholder={t.tags.bulkTagPlaceholder}
                  suggestionsLabel={t.tags.manageSearch}
                />
                <span className="text-[10px] text-foreground-secondary">
                  {t.tags.bulkTagHint}
                </span>
              </div>
              <p className="text-sm text-foreground-secondary">
                {(bulkTagMode === 'add' ? t.tags.bulkAddPreview : t.tags.bulkRemovePreview)
                  .replace('{count}', String(selectedIds.length))
                  .replace('{tags}', bulkTags.length > 0 ? bulkTags.map((tag) => `#${tag}`).join(', ') : '—')}
              </p>
            </>
          )}

          {pendingAction === 'category' && (
            <>
              <SearchableSelect
                value={bulkCategoryId || 'all'}
                onValueChange={(value) => setBulkCategoryId(value === 'all' ? '' : value)}
                options={[
                  { value: 'all', label: '—' },
                  ...categories.map((category) => ({
                    value: category.id,
                    label: `${category.name} · ${category.type === 'expense' ? t.transactions.expenseCategoryFilter : t.transactions.incomeCategoryFilter}`,
                  })),
                ]}
                placeholder={t.tags.bulkSelectCategory}
                searchPlaceholder={t.transactions.searchCategoryPlaceholder}
                emptyText={t.transactions.noCategoryFound}
              />
              <p className="text-sm text-foreground-secondary">
                {t.tags.bulkCategoryPreview.replace('{count}', String(compatibleCount))}
              </p>
            </>
          )}

          {pendingAction === 'delete' && (
            <>
              <p className="text-sm text-foreground-secondary">
                {t.tags.bulkDeletePreview.replace('{count}', String(selectedIds.length))}
              </p>
              <div className="glass-soft rounded-lg p-3 text-xs">
                {Object.entries(totalsByCurrency).map(([currency, totals]) => (
                  <p key={currency} className="font-bold text-foreground">
                    {currency}: {formatCurrency(totals.income - totals.expense, currency)}
                  </p>
                ))}
              </div>
            </>
          )}

          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setPendingAction(null)}>
              {t.tags.manageCancel}
            </Button>
            <Button
              size="sm"
              variant={pendingAction === 'delete' ? 'danger' : 'primary'}
              isLoading={isApplying}
              disabled={
                isApplying ||
                (pendingAction === 'tags' && bulkTags.length === 0) ||
                (pendingAction === 'category' && compatibleCount === 0)
              }
              onClick={handleConfirmBulk}
            >
              {pendingAction === 'delete' ? t.tags.bulkDelete : t.tags.bulkApply}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Render Skeleton Loader when isPending, otherwise render TransactionList */}
      {isPending ? (
        <TransactionSkeletonList count={6} />
      ) : (
        <TransactionList
          transactions={transactions}
          exchangeRates={exchangeRates}
          bulkMode={bulkMode}
          selectedIds={selectedIds}
          onToggleSelect={(id) =>
            setSelectedIds(
              selectedIds.includes(id)
                ? selectedIds.filter((item) => item !== id)
                : [...selectedIds, id],
            )
          }
        />
      )}
    </div>
  )
}
