'use client'

import React, { useState, useMemo } from 'react'
import { useRouter } from 'next/navigation'
import { Modal } from '@/components/ui/modal'
import { DynamicIcon } from '@/components/ui/dynamic-icon'
import { Account, Category } from '@/types/database'
import type { SearchTransaction } from '@/actions/transactions'
import type { DebtSearchItem } from '@/actions/debts'
import { formatCurrency } from '@/lib/utils/currency'
import { getCleanDescription } from '@/lib/utils/description'
import { useLanguage } from '@/lib/i18n/language-context'
import { usePrivacyMode, maskCurrency } from '@/lib/storage/privacy-mode'
import { Search, ArrowRight } from 'lucide-react'

interface GlobalSearchProps {
  isOpen: boolean
  onClose: () => void
  accounts: Account[]
  categories: Category[]
  transactions?: SearchTransaction[]
  debts?: DebtSearchItem[]
  allTags?: string[]
}

export function GlobalSearch({
  isOpen,
  onClose,
  accounts = [],
  categories = [],
  transactions = [],
  debts = [],
  allTags = [],
}: GlobalSearchProps) {
  const { t } = useLanguage()

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={t.common.search}
      description={t.transactions.searchPlaceholder}
      maxWidth="lg"
      className="!glass-strong"
    >
      <GlobalSearchContent
        accounts={accounts}
        categories={categories}
        transactions={transactions}
        debts={debts}
        allTags={allTags}
        onClose={onClose}
      />
    </Modal>
  )
}

interface GlobalSearchContentProps {
  accounts: Account[]
  categories: Category[]
  transactions: SearchTransaction[]
  debts: DebtSearchItem[]
  allTags: string[]
  onClose: () => void
}

function GlobalSearchContent({
  accounts,
  categories,
  transactions,
  debts,
  allTags,
  onClose,
}: GlobalSearchContentProps) {
  const router = useRouter()
  const { t } = useLanguage()
  const isPrivate = usePrivacyMode()
  const [query, setQuery] = useState('')

  const renderAmount = (amount: number, currency: string, className: string, prefix = "") => {
    const masked = maskCurrency(formatCurrency(amount, currency), isPrivate)
    return (
      <span className={className}>
        <span className="block">{prefix}{masked}</span>
      </span>
    )
  }

  const navRoutes = useMemo(
    () => [
      { name: t.nav.home, href: '/dashboard', icon: 'LayoutDashboard' },
      { name: t.nav.transactions, href: '/transactions', icon: 'Receipt' },
      { name: t.nav.splitBill, href: '/split-bill', icon: 'Split' },
      { name: t.nav.budget, href: '/budget', icon: 'PieChart' },
      { name: t.nav.dueDatesBills, href: '/due-center', icon: 'CalendarClock' },
      { name: t.investments?.title || 'Portofolio Investasi', href: '/investments', icon: 'TrendingUp' },
      { name: t.nav.analytics, href: '/reports', icon: 'BarChart3' },
      { name: t.nav.goals, href: '/goals', icon: 'Target' },
      { name: t.nav.recurring, href: '/recurring', icon: 'RefreshCw' },
      { name: t.nav.accounts, href: '/accounts', icon: 'Wallet' },
      { name: t.nav.debts, href: '/debts', icon: 'Scale' },
      { name: t.nav.categories, href: '/categories', icon: 'Tags' },
      { name: t.tags.title, href: '/tags', icon: 'Hash' },
      { name: t.nav.netWorth, href: '/net-worth', icon: 'Coins' },
      { name: t.nav.guide, href: '/guide', icon: 'BookOpen' },
      { name: t.nav.settings, href: '/settings', icon: 'Settings' },
      { name: t.nav.auditTrail, href: '/audit-log', icon: 'History' },
      { name: t.nav.utilities, href: '/utilities', icon: 'Wrench' },
      { name: t.utilities.needTitle, href: '/utilities/need-analysis', icon: 'ShoppingBasket' },
      { name: t.utilities.intervalTitle, href: '/utilities/purchase-interval', icon: 'Repeat' },
    ],
    [t]
  )

  const q = query.trim().toLowerCase()

  const filteredRoutes = useMemo(() => {
    if (!q) return navRoutes.slice(0, 5)
    return navRoutes.filter((r) => r.name.toLowerCase().includes(q))
  }, [navRoutes, q])

  const filteredAccounts = useMemo(() => {
    if (!q) return []
    return accounts.filter((a) => a.name.toLowerCase().includes(q)).slice(0, 4)
  }, [accounts, q])

  const filteredCategories = useMemo(() => {
    if (!q) return []
    return categories.filter((c) => c.name.toLowerCase().includes(q)).slice(0, 4)
  }, [categories, q])

  const filteredTransactions = useMemo(() => {
    if (!q) return []
    const cleanQ = q.replace(/^#/, '')
    return transactions
      .filter(
        (tx) =>
          tx.category?.name.toLowerCase().includes(q) ||
          (tx.description && getCleanDescription(tx.description).toLowerCase().includes(q)) ||
          tx.tags?.some((t) => t.toLowerCase().includes(cleanQ))
      )
      .slice(0, 6)
  }, [transactions, q])

  const filteredDebts = useMemo(() => {
    if (!q) return []
    return debts
      .filter((d) => d.counterparty_name.toLowerCase().includes(q))
      .slice(0, 4)
  }, [debts, q])

  const filteredTags = useMemo(() => {
    if (!q) return []
    const cleanQ = q.replace(/^#/, '')
    return allTags.filter((tag) => tag.toLowerCase().includes(cleanQ)).slice(0, 6)
  }, [allTags, q])

  const handleSelect = (href: string) => {
    onClose()
    router.push(href)
  }

  return (
    <div className="flex flex-col gap-3">
      {/* Search Input Bar */}
      <div className="relative">
        <Search className="z-10 absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-foreground-secondary pointer-events-none" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t.transactions.searchPlaceholder}
          autoFocus
          className="w-full pl-9 pr-4 py-2.5 rounded-xl glass text-sm text-foreground placeholder:text-foreground-secondary focus:outline-none focus:border-border-strong transition-colors"
        />
      </div>

      {/* Results List */}
      <div className="flex flex-col gap-3 max-h-[60vh] overflow-y-auto pr-1">
        {/* Navigation Section */}
        {filteredRoutes.length > 0 && (
          <div className="flex flex-col gap-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary px-2">
              Menu
            </span>
            {filteredRoutes.map((r) => (
              <button
                key={r.href}
                onClick={() => handleSelect(r.href)}
                className="flex items-center justify-between p-2 rounded-lg hover:glass-soft text-left transition-colors cursor-pointer group"
              >
                <div className="flex items-center gap-2.5">
                  <div className="w-6 h-6 rounded glass-soft flex items-center justify-center text-foreground-secondary">
                    <DynamicIcon name={r.icon} className="w-3.5 h-3.5" />
                  </div>
                  <span className="text-xs font-semibold text-foreground">
                    {r.name}
                  </span>
                </div>
                <ArrowRight className="w-3.5 h-3.5 text-foreground-secondary opacity-0 group-hover:opacity-100 transition-opacity" />
              </button>
            ))}
          </div>
        )}

        {/* Accounts */}
        {filteredAccounts.length > 0 && (
          <div className="flex flex-col gap-1 pt-1 border-t border-border">
            <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary px-2">
              {t.accounts.title}
            </span>
            {filteredAccounts.map((a) => (
              <button
                key={a.id}
                onClick={() => handleSelect(`/accounts/${a.id}`)}
                className="flex items-center justify-between p-2 rounded-lg hover:glass-soft text-left transition-colors cursor-pointer group"
              >
                <div className="flex items-center gap-2.5">
                  <div className="w-6 h-6 rounded glass-soft flex items-center justify-center text-foreground-secondary">
                    <DynamicIcon name={a.icon || 'Wallet'} className="w-3.5 h-3.5" />
                  </div>
                  <span className="text-xs font-semibold text-foreground">
                    {a.name}
                  </span>
                </div>
                {renderAmount(a.current_balance, a.currency, "text-xs font-mono font-bold text-foreground tnum text-right shrink-0")}
              </button>
            ))}
          </div>
        )}

        {/* Categories */}
        {filteredCategories.length > 0 && (
          <div className="flex flex-col gap-1 pt-1 border-t border-border">
            <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary px-2">
              {t.categories.title}
            </span>
            {filteredCategories.map((c) => (
              <button
                key={c.id}
                onClick={() => handleSelect('/categories')}
                className="flex items-center justify-between p-2 rounded-lg hover:glass-soft text-left transition-colors cursor-pointer group"
              >
                <div className="flex items-center gap-2.5">
                  <div className="w-6 h-6 rounded glass-soft flex items-center justify-center text-foreground-secondary">
                    <DynamicIcon name={c.icon || 'Tag'} className="w-3.5 h-3.5" />
                  </div>
                  <span className="text-xs font-semibold text-foreground">
                    {c.name}
                  </span>
                </div>
                <span className="text-[10px] font-mono text-foreground-secondary uppercase">
                  {c.type}
                </span>
              </button>
            ))}
          </div>
        )}

        {/* Transactions */}
        {filteredTransactions.length > 0 && (
          <div className="flex flex-col gap-1 pt-1 border-t border-border">
            <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary px-2">
              {t.transactions.title}
            </span>
            {filteredTransactions.map((tx) => (
              <button
                key={tx.id}
                onClick={() => handleSelect(`/transactions/${tx.id}`)}
                className="flex items-center justify-between p-2 rounded-lg hover:glass-soft text-left transition-colors cursor-pointer group"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-6 h-6 rounded glass-soft flex items-center justify-center text-foreground-secondary shrink-0">
                    <DynamicIcon name={tx.category?.icon || 'Tag'} className="w-3.5 h-3.5" />
                  </div>
                  <div className="flex flex-col min-w-0">
                    <span className="text-xs font-semibold text-foreground truncate">
                      {tx.category?.name || 'Transaksi'}
                    </span>
                    {getCleanDescription(tx.description) && (
                      <span className="text-[10px] text-foreground-secondary truncate">
                        {getCleanDescription(tx.description)}
                      </span>
                    )}
                  </div>
                </div>
                {renderAmount(
                  tx.amount,
                  tx.currency,
                  `text-xs font-mono font-bold tnum shrink-0 text-right ${tx.type === 'income' ? 'text-success' : 'text-destructive'}`,
                  tx.type === 'income' ? '+' : '-'
                )}
              </button>
            ))}
          </div>
        )}

        {/* Debts */}
        {filteredDebts.length > 0 && (
          <div className="flex flex-col gap-1 pt-1 border-t border-border">
            <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary px-2">
              {t.debts.title}
            </span>
            {filteredDebts.map((d) => (
              <button
                key={d.id}
                onClick={() => handleSelect(`/debts/${d.id}`)}
                className="flex items-center justify-between p-2 rounded-lg hover:glass-soft text-left transition-colors cursor-pointer group"
              >
                <div className="flex items-center gap-2.5">
                  <div className="w-6 h-6 rounded glass-soft flex items-center justify-center text-foreground-secondary">
                    <DynamicIcon name="Scale" className="w-3.5 h-3.5" />
                  </div>
                  <span className="text-xs font-semibold text-foreground">
                    {d.counterparty_name}
                  </span>
                </div>
                {renderAmount(d.remaining_amount, d.currency, "text-xs font-mono font-bold text-foreground tnum text-right shrink-0")}
              </button>
            ))}
          </div>
        )}

        {/* Tags */}
        {filteredTags.length > 0 && (
          <div className="flex flex-col gap-1 pt-1 border-t border-border">
            <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary px-2">
              {t.tags.title}
            </span>
            {filteredTags.map((tag) => (
              <button
                key={tag}
                onClick={() => handleSelect(`/transactions?tag=${encodeURIComponent(tag)}`)}
                className="flex items-center justify-between p-2 rounded-lg hover:glass-soft text-left transition-colors cursor-pointer group"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-6 h-6 rounded glass-soft flex items-center justify-center text-foreground-secondary shrink-0">
                    <DynamicIcon name="Hash" className="w-3.5 h-3.5" />
                  </div>
                  <span className="text-xs font-semibold text-foreground truncate">
                    #{tag}
                  </span>
                </div>
                <ArrowRight className="w-3.5 h-3.5 text-foreground-secondary opacity-0 group-hover:opacity-100 transition-opacity" />
              </button>
            ))}
          </div>
        )}

        {q &&
          filteredRoutes.length === 0 &&
          filteredAccounts.length === 0 &&
          filteredCategories.length === 0 &&
          filteredTransactions.length === 0 &&
          filteredDebts.length === 0 &&
          filteredTags.length === 0 && (
            <div className="py-8 text-center text-xs text-foreground-secondary">
              {t.nav.noResultsFor ? t.nav.noResultsFor.replace('{query}', query) : `No results found for "${query}"`}
            </div>
          )}
      </div>
    </div>
  )
}
