'use client'

import React, { useState, useTransition, useEffect, useRef } from 'react'
import { useRouter, usePathname, useSearchParams } from 'next/navigation'
import { EnrichedTransaction, Account, Category } from '@/types/database'
import { TransactionsHeader } from './transactions-header'
import { TransactionFilters } from './transaction-filters'
import { TransactionList } from './transaction-list'
import { TransactionSkeletonList } from './transaction-skeleton'
import { Hash, Trash2, FolderInput, Tag, Calculator, Filter } from 'lucide-react'
import { type ForexRatesMap } from '@/lib/utils/currency'
import { MoneyValue } from '@/components/ui/money-display'
import { useLanguage } from '@/lib/i18n/language-context'
import { toast } from 'sonner'
import { TagInput } from '@/components/tags/tag-input'
import { bulkAddTags, bulkRemoveTags } from '@/actions/bulk-tags'
import { bulkDeleteTransactions, bulkUpdateCategory } from '@/actions/bulk-transactions'
import { deleteTransaction, getTransactionsPage, type TransactionFilterParams } from '@/actions/transactions'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/modal'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { SearchableSelect } from '@/components/ui/searchable-select'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useUndo } from '@/lib/context/undo-context'

interface TransactionsViewProps {
  transactions: EnrichedTransaction[]
  /** Exact filtered total from the server (list itself is paginated). */
  totalCount: number
  accounts: Account[]
  categories: Category[]
  availableTags: string[]
  activeCategories?: string[]
  activeTag?: string
  activeTags?: string[]
  /** @deprecated Historical aggregates show per-currency native totals; kept for backward compat. */
  exchangeRates?: ForexRatesMap
  /** @deprecated Historical aggregates show per-currency native totals; kept for backward compat. */
  ratesAsOf?: string | null
}

export function TransactionsView({
  transactions,
  totalCount,
  accounts,
  categories,
  availableTags,
  activeCategories = [],
  activeTag,
  activeTags = [],
  exchangeRates: _exchangeRates,
  ratesAsOf: _ratesAsOf,
}: TransactionsViewProps) {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const { t } = useLanguage()
  const { queueDelete } = useUndo()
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
  const [openSwipeId, setOpenSwipeId] = useState<string | null>(null)
  const [pendingSwipeDelete, setPendingSwipeDelete] =
    useState<EnrichedTransaction | null>(null)

  // Server-paginated list: `transactions` prop is only the first page.
  // Load-more appends subsequent pages locally; a new server prop
  // (filter change, post-mutation refresh) resets to the fresh first page.
  const [loadedTransactions, setLoadedTransactions] = useState(transactions)
  const [isLoadingMore, setIsLoadingMore] = useState(false)
  const loadMoreRunRef = useRef(0)
  // Reset the loaded pages when a fresh server prop arrives (filter
  // change / post-mutation refresh) — React's adjust-state-during-render
  // pattern for deriving state from props.
  const [prevTransactionsProp, setPrevTransactionsProp] = useState(transactions)
  if (transactions !== prevTransactionsProp) {
    setPrevTransactionsProp(transactions)
    setLoadedTransactions(transactions)
    setIsLoadingMore(false)
  }
  // Invalidate any in-flight load-more from the previous filter set.
  useEffect(() => {
    loadMoreRunRef.current++
  }, [transactions])
  const hasMore = loadedTransactions.length < totalCount

  const buildFilterParams = (): TransactionFilterParams => {
    const sortRaw = searchParams.get('sort')
    const sort =
      sortRaw === 'date_desc' || sortRaw === 'date_asc' || sortRaw === 'amount_desc' || sortRaw === 'amount_asc'
        ? sortRaw
        : undefined
    return {
      type: (searchParams.get('type') as TransactionFilterParams['type']) || undefined,
      accountId: searchParams.get('accountId') || undefined,
      categoryId: searchParams.get('categoryId') || undefined,
      categories: searchParams.get('categories')?.split(',').filter(Boolean),
      tag: searchParams.get('tag') || undefined,
      tags: searchParams.get('tags')?.split(',').filter(Boolean),
      tagMode: searchParams.get('tagMode') === 'all' ? 'all' : undefined,
      startDate: searchParams.get('startDate') || undefined,
      endDate: searchParams.get('endDate') || undefined,
      search: searchParams.get('search') || undefined,
      sort,
    }
  }

  const handleLoadMore = async (showAll = false) => {
    if (isLoadingMore || loadedTransactions.length >= totalCount) return
    const runId = ++loadMoreRunRef.current
    const filterParams = buildFilterParams()
    setIsLoadingMore(true)
    try {
      let offset = loadedTransactions.length
      for (;;) {
        const batch = await getTransactionsPage(filterParams, offset, 50)
        if (loadMoreRunRef.current !== runId) return
        if (batch.length === 0) break
        setLoadedTransactions((prev) => {
          const seen = new Set(prev.map((tx) => tx.id))
          const fresh = batch.filter((tx) => !seen.has(tx.id))
          return fresh.length > 0 ? [...prev, ...fresh] : prev
        })
        offset += batch.length
        if (!showAll || offset >= totalCount || batch.length < 50) break
      }
    } catch {
      // Leave hasMore intact so the user can retry with the same button.
    } finally {
      if (loadMoreRunRef.current === runId) setIsLoadingMore(false)
    }
  }

  const selectedTransactions = loadedTransactions.filter((tx) => selectedIds.includes(tx.id))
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
  const currencyEntries = Object.entries(totalsByCurrency).sort(([a], [b]) =>
    a.localeCompare(b),
  )
  const activeTagFilters =
    activeTag && activeTag !== 'all' ? [`#${activeTag}`] : activeTags.map((tag) => `#${tag}`)
  const activeCategoryNames = activeCategories.map(
    (id) => categories.find((category) => category.id === id)?.name ?? id,
  )
  const hasTagFilters = activeTagFilters.length > 0
  const hasCategoryFilters = activeCategoryNames.length > 0
  const filterSummaryTitle =
    hasTagFilters && hasCategoryFilters
      ? t.common.filter
      : hasCategoryFilters
        ? t.tags.multiCategoryFilter
        : activeTag && activeTag !== 'all'
          ? t.transactions.tagLabel
          : t.tags.multiFilter
  const hasMultiCurrency = currencyEntries.length > 1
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

  const handleConfirmSwipeDelete = () => {
    if (!pendingSwipeDelete) return

    const transaction = pendingSwipeDelete
    setPendingSwipeDelete(null)
    queueDelete({
      id: transaction.id,
      title:
        transaction.description ||
        transaction.category?.name ||
        t.transactions.fallbackTransactionTitle,
      onExecuteDelete: async () => {
        const result = await deleteTransaction(transaction.id)
        if (result?.error) {
          toast.error(t.transactions.deleteFailed, {
            description: result.error,
          })
        } else {
          router.refresh()
        }
      },
      onUndo: () => {
        // Nothing was deleted server-side yet (execute is delayed), and
        // clearing the pending flag re-shows the row locally — a full
        // route refresh here re-ran the page queries for no change.
        toast.success(t.undo.transactionRestored)
      },
    })
  }

  const handleFilterChange = (updates: Record<string, string | null>) => {
    setOpenSwipeId(null)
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
    setOpenSwipeId(null)
    startTransition(() => {
      router.replace(pathname)
    })
  }

  return (
    <div className="flex flex-col gap-4">
      {/* Dynamic Bilingual Header */}
      <TransactionsHeader count={totalCount} />

      {/* Filter Bar with Skeleton Feedback Hook */}
      <TransactionFilters
        accounts={accounts}
        categories={categories}
        availableTags={availableTags}
        isPending={isPending}
        onFilterChange={handleFilterChange}
        onReset={handleReset}
        bulkMode={bulkMode}
        onToggleBulkMode={() => {
          setBulkMode((current) => !current)
          setOpenSwipeId(null)
        }}
      />

      {/* Active filter summary pill */}
      {hasTagFilters || hasCategoryFilters ? (
        <div className="flex items-start gap-2 rounded-xl px-2.5 py-2 gloss-strong">
          <div className="mt-0.5 shrink-0 rounded-md p-1 glass-soft">
            {hasTagFilters && !hasCategoryFilters ? (
              <Hash className="h-3.5 w-3.5" />
            ) : (
              <Filter className="h-3.5 w-3.5 text-primary" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <span className="block text-[10px] font-semibold leading-4 text-foreground-secondary">
              {filterSummaryTitle}
            </span>
            <div className="mt-1 flex flex-col gap-1">
              {hasCategoryFilters && (
                <div className="flex flex-wrap gap-1">
                  {hasTagFilters && (
                    <span className="self-center text-[10px] text-foreground-secondary">
                      {t.common.category}:
                    </span>
                  )}
                  {activeCategoryNames.map((name, index) => (
                    <span
                      key={`${activeCategories[index]}-${name}`}
                      className="max-w-full break-words rounded-md px-1.5 py-0.5 text-[11px] leading-4 glass-soft [overflow-wrap:anywhere]"
                    >
                      {name}
                    </span>
                  ))}
                </div>
              )}
              {hasTagFilters && (
                <div className="flex flex-wrap gap-1">
                  {hasCategoryFilters && (
                    <span className="self-center text-[10px] text-foreground-secondary">
                      {t.transactions.tagLabel}:
                    </span>
                  )}
                  {activeTagFilters.map((tag, index) => (
                    <span
                      key={`${tag}-${index}`}
                      className="max-w-full break-words rounded-md px-1.5 py-0.5 text-[11px] leading-4 glass-soft [overflow-wrap:anywhere]"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
          <div className="shrink-0 pt-0.5 text-right text-[11px] font-semibold leading-4 text-foreground-secondary">
            {totalCount} {t.tags.analyticsTransactions}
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
                  selectedIds.length === loadedTransactions.length
                    ? []
                    : loadedTransactions.map((tx) => tx.id),
                )
              }
              className="text-xs font-bold text-primary"
            >
              {selectedIds.length === loadedTransactions.length && loadedTransactions.length > 0
                ? t.tags.bulkClear.replace('{count}', String(selectedIds.length))
                : t.tags.bulkSelectAll.replace('{count}', String(loadedTransactions.length))}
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
                  <div className="flex max-h-56 flex-col gap-1.5 overflow-y-auto overscroll-contain pr-0.5">
                    {currencyEntries.slice(0, 2).map(([currency, totals]) => {
                      const net = totals.income - totals.expense
                      return (
                        <div key={currency} className="glass-soft rounded-md px-2.5 py-2">
                          <p className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                            {currency}
                          </p>
                          <p className={`break-words text-sm font-bold tnum [overflow-wrap:anywhere] ${net >= 0 ? 'text-success' : 'text-destructive'}`}>
                            <MoneyValue amount={net} currency={currency} showSign />
                          </p>
                          <div className="flex flex-col text-[10px] text-foreground-secondary">
                            <MoneyValue amount={totals.income} currency={currency} compact showSign truncate />
                            <MoneyValue amount={-totals.expense} currency={currency} compact truncate />
                          </div>
                        </div>
                      )
                    })}
                    {currencyEntries.length > 2 && (
                      <Popover>
                        <PopoverTrigger asChild>
                          <button
                            type="button"
                            className="inline-flex items-center justify-center rounded-md px-2 py-1.5 text-[10px] font-bold text-foreground-secondary hover:text-foreground glass-soft border border-border/60"
                          >
                            +{currencyEntries.length - 2}
                          </button>
                        </PopoverTrigger>
                        <PopoverContent align="start" className="w-[min(320px,calc(100vw-2rem))] max-h-[min(60vh,420px)] overflow-y-auto p-2">
                          <div className="flex flex-col gap-1.5">
                            {currencyEntries.map(([currency, totals]) => {
                              const net = totals.income - totals.expense
                              return (
                                <div key={currency} className="glass-soft rounded-md px-2.5 py-2">
                                  <p className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">{currency}</p>
                                  <p className={`break-words text-sm font-bold tnum [overflow-wrap:anywhere] ${net >= 0 ? 'text-success' : 'text-destructive'}`}>
                                    <MoneyValue amount={net} currency={currency} showSign />
                                  </p>
                                  <div className="flex flex-col text-[10px] text-foreground-secondary">
                                    <MoneyValue amount={totals.income} currency={currency} compact showSign truncate />
                                    <MoneyValue amount={-totals.expense} currency={currency} compact truncate />
                                  </div>
                                </div>
                              )
                            })}
                          </div>
                        </PopoverContent>
                      </Popover>
                    )}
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
              <div className="glass-soft rounded-lg p-3 text-xs flex flex-col gap-1">
                {currencyEntries.slice(0, 2).map(([currency, totals]) => (
                  <p key={currency} className="font-bold text-foreground">
                    {currency}: <MoneyValue amount={totals.income - totals.expense} currency={currency} />
                  </p>
                ))}
                {currencyEntries.length > 2 && (
                  <Popover>
                    <PopoverTrigger asChild>
                      <button type="button" className="self-start inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-bold text-foreground-secondary hover:text-foreground glass-soft border border-border/60">
                        +{currencyEntries.length - 2}
                      </button>
                    </PopoverTrigger>
                    <PopoverContent align="start" className="w-auto min-w-[180px] max-w-[min(320px,calc(100vw-2rem))] p-2">
                      <div className="flex flex-col gap-1">
                        {currencyEntries.map(([currency, totals]) => (
                          <div key={currency} className="flex items-center justify-between gap-4 rounded-md px-2 py-1.5 text-xs">
                            <span className="font-semibold text-foreground-secondary">{currency}</span>
                            <MoneyValue
                              amount={totals.income - totals.expense}
                              currency={currency}
                              className="font-bold text-foreground whitespace-nowrap"
                            />
                          </div>
                        ))}
                      </div>
                    </PopoverContent>
                  </Popover>
                )}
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
          transactions={loadedTransactions}
          totalCount={totalCount}
          hasMore={hasMore}
          isLoadingMore={isLoadingMore}
          onLoadMore={() => handleLoadMore(false)}
          onShowAll={() => handleLoadMore(true)}
          bulkMode={bulkMode}
          selectedIds={selectedIds}
          openSwipeId={openSwipeId}
          onSwipeActionsChange={setOpenSwipeId}
          onRequestDelete={setPendingSwipeDelete}
          onToggleSelect={(id) =>
            setSelectedIds(
              selectedIds.includes(id)
                ? selectedIds.filter((item) => item !== id)
                : [...selectedIds, id],
            )
          }
        />
      )}
      <ConfirmDialog
        isOpen={pendingSwipeDelete !== null}
        onClose={() => setPendingSwipeDelete(null)}
        onConfirm={handleConfirmSwipeDelete}
        title={t.transactions.deleteConfirmTitle}
        message={t.transactions.deleteConfirmMsg}
      />
    </div>
  )
}
