'use client'

import React, { useEffect, useMemo, useRef, useState } from 'react'
import Image from 'next/image'
import { useRouter } from 'next/navigation'
import { Modal } from '@/components/ui/modal'
import { BottomSheet } from '@/components/ui/bottom-sheet'
import { DynamicIcon } from '@/components/ui/dynamic-icon'
import { Account, Category } from '@/types/database'
import type { SearchTransaction } from '@/actions/transactions'
import type { DebtSearchItem } from '@/actions/debts'
import { formatCurrency } from '@/lib/utils/currency'
import { getCleanDescription } from '@/lib/utils/description'
import { useLanguage } from '@/lib/i18n/language-context'
import { usePrivacyMode, maskCurrency } from '@/lib/storage/privacy-mode'
import { cn } from '@/lib/utils/cn'
import { ArrowRight, CornerDownLeft, Search, X, type LucideIcon } from 'lucide-react'
import { UTILITY_TOOL_GROUPS } from '@/lib/utilities/tool-registry'
import { utilities as utilitiesI18n } from '@/lib/i18n/modules/utilities'

interface GlobalSearchProps {
  isOpen: boolean
  onClose: () => void
  accounts: Account[]
  categories: Category[]
  transactions?: SearchTransaction[]
  debts?: DebtSearchItem[]
  allTags?: string[]
}

interface FlatResult {
  id: string
  href: string
  label: string
  icon: string | LucideIcon
  svgIcon?: string
  kind: string
  group: string
}

const RECENTS_KEY = 'pocketly-global-search-recents'
const MAX_RECENTS = 6

const MENU_SVG_ICONS: Record<string, string> = {
  '/dashboard': '/icons/home.svg',
  '/transactions': '/icons/transaction.svg',
  '/split-bill': '/icons/split-bill.svg',
  '/budget': '/icons/budget.svg',
  '/due-center': '/icons/due-center.svg',
  '/investments': '/icons/investment.svg',
  '/reports': '/icons/analytic.svg',
  '/goals': '/icons/goal.svg',
  '/recurring': '/icons/recurring.svg',
  '/accounts': '/icons/account.svg',
  '/debts': '/icons/debt.svg',
  '/categories': '/icons/categories.svg',
  '/tags': '/icons/tag.svg',
  '/net-worth': '/icons/net-worth.svg',
  '/guide': '/icons/guide.svg',
  '/settings': '/icons/setting.svg',
  '/audit-log': '/icons/audit-log.svg',
  '/utilities': '/icons/utilities.svg',
}

function resolveSearchSvgIcon(kind: string, href: string): string | undefined {
  const exact = MENU_SVG_ICONS[href]
  if (exact) return exact
  if (kind === 'transaction' || href.startsWith('/transactions/')) return '/icons/transaction.svg'
  if (kind === 'debt' || href.startsWith('/debts/')) return '/icons/debt.svg'
  if (kind === 'goal' || href.startsWith('/goals/')) return '/icons/goal.svg'
  if (kind === 'recurring' || href.startsWith('/recurring/')) return '/icons/recurring.svg'
  if (kind === 'investment' || href.startsWith('/investments/')) return '/icons/investment.svg'
  if (kind === 'account' || href.startsWith('/accounts/')) return '/icons/account.svg'
  if (kind === 'category' || href === '/categories' || href.startsWith('/categories/')) return '/icons/categories.svg'
  if (kind === 'tag' || href.startsWith('/transactions?tag=')) return '/icons/tag.svg'
  if (kind === 'menu') {
    const match = Object.keys(MENU_SVG_ICONS).find((key) => href === key || href.startsWith(`${key}/`))
    if (match) return MENU_SVG_ICONS[match]
  }
  return undefined
}

function SearchResultIcon({
  icon,
  svgIcon,
  className,
  size = 14,
}: {
  icon: string | LucideIcon
  svgIcon?: string
  className?: string
  size?: number
}) {
  if (typeof icon !== 'string') {
    const IconComponent = icon
    return <IconComponent className={className} />
  }
  if (svgIcon) {
    return (
      <Image
        src={svgIcon}
        alt=""
        width={size}
        height={size}
        unoptimized
        className={cn('object-contain', className)}
      />
    )
  }
  return <DynamicIcon name={icon} className={className} />
}

interface RecentItem {
  href: string
  label: string
  icon: string
  svgIcon?: string
  kind: string
}

function readRecents(): RecentItem[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(RECENTS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((item): item is RecentItem =>
        !!item &&
        typeof item === 'object' &&
        typeof (item as RecentItem).href === 'string' &&
        typeof (item as RecentItem).label === 'string' &&
        typeof (item as RecentItem).icon === 'string' &&
        typeof (item as RecentItem).kind === 'string'
      )
      .map((item) => {
        const svgIcon =
          typeof item.svgIcon === 'string' ? item.svgIcon : resolveSearchSvgIcon(item.kind, item.href)
        return {
          href: item.href,
          label: item.label,
          icon: item.icon,
          svgIcon,
          kind: item.kind,
        }
      })
      .slice(0, MAX_RECENTS)
  } catch {
    return []
  }
}

function saveRecent(item: RecentItem) {
  if (typeof window === 'undefined') return
  try {
    const next = [item, ...readRecents().filter((r) => r.href !== item.href)].slice(0, MAX_RECENTS)
    window.localStorage.setItem(RECENTS_KEY, JSON.stringify(next))
  } catch {
    // ignore storage issues
  }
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
  const [isDesktop, setIsDesktop] = useState(false)

  useEffect(() => {
    const m = window.matchMedia('(min-width: 768px)')
    const fn = () => setIsDesktop(m.matches)
    fn()
    m.addEventListener('change', fn)
    return () => m.removeEventListener('change', fn)
  }, [])

  const content = (variant: 'modal' | 'sheet') => (
    <GlobalSearchContent
      key={`${variant}-${isOpen ? 'open' : 'closed'}`}
      accounts={accounts}
      categories={categories}
      transactions={transactions}
      debts={debts}
      allTags={allTags}
      onClose={onClose}
      variant={variant}
    />
  )

  if (isDesktop) {
    return (
      <Modal
        isOpen={isOpen}
        onClose={onClose}
        maxWidth="lg"
        className="!glass-strong !p-0"
      >
        {content('modal')}
      </Modal>
    )
  }

  return (
    <BottomSheet
      isOpen={isOpen}
      onClose={onClose}
      surfaceClassName="glass-strong"
      className="max-h-[88dvh]"
      bodyClassName="!px-0 !pt-0 !pb-0"
      dragFromBodyAtTop
      renderHeader={() => null}
    >
      {content('sheet')}
    </BottomSheet>
  )
}

interface GlobalSearchContentProps {
  accounts: Account[]
  categories: Category[]
  transactions: SearchTransaction[]
  debts: DebtSearchItem[]
  allTags: string[]
  onClose: () => void
  variant?: 'modal' | 'sheet'
}

function GlobalSearchContent({
  accounts,
  categories,
  transactions,
  debts,
  allTags,
  onClose,
  variant = 'modal',
}: GlobalSearchContentProps) {
  const router = useRouter()
  const { t, language } = useLanguage()
  const isPrivate = usePrivacyMode()
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const [recents, setRecents] = useState<RecentItem[]>(() => readRecents())
  const listRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)

  const isEn = language === 'en'
  const q = query.trim().toLowerCase()
  const cleanQ = q.replace(/^#/, '')

  const renderAmount = (amount: number, currency: string, className: string, prefix = '') => {
    const masked = maskCurrency(formatCurrency(amount, currency), isPrivate)
    return <span className={className}><span className="block">{prefix}{masked}</span></span>
  }

  const navRoutes = useMemo(
    () => [
      { name: t.nav.home, href: '/dashboard', icon: 'LayoutDashboard', svgIcon: '/icons/home.svg' },
      { name: t.nav.transactions, href: '/transactions', icon: 'Receipt', svgIcon: '/icons/transaction.svg' },
      { name: t.nav.splitBill, href: '/split-bill', icon: 'Split', svgIcon: '/icons/split-bill.svg' },
      { name: t.nav.budget, href: '/budget', icon: 'PieChart', svgIcon: '/icons/budget.svg' },
      { name: t.nav.dueDatesBills, href: '/due-center', icon: 'CalendarClock', svgIcon: '/icons/due-center.svg' },
      { name: t.investments?.title || 'Portofolio Investasi', href: '/investments', icon: 'TrendingUp', svgIcon: '/icons/investment.svg' },
      { name: t.nav.analytics, href: '/reports', icon: 'BarChart3', svgIcon: '/icons/analytic.svg' },
      { name: t.nav.goals, href: '/goals', icon: 'Target', svgIcon: '/icons/goal.svg' },
      { name: t.nav.recurring, href: '/recurring', icon: 'RefreshCw', svgIcon: '/icons/recurring.svg' },
      { name: t.nav.accounts, href: '/accounts', icon: 'Wallet', svgIcon: '/icons/account.svg' },
      { name: t.nav.debts, href: '/debts', icon: 'Scale', svgIcon: '/icons/debt.svg' },
      { name: t.nav.categories, href: '/categories', icon: 'Tags', svgIcon: '/icons/categories.svg' },
      { name: t.tags.title, href: '/tags', icon: 'Hash', svgIcon: '/icons/tag.svg' },
      { name: t.nav.netWorth, href: '/net-worth', icon: 'Gem', svgIcon: '/icons/net-worth.svg' },
      { name: t.nav.guide, href: '/guide', icon: 'BookOpen', svgIcon: '/icons/guide.svg' },
      { name: t.nav.settings, href: '/settings', icon: 'Settings', svgIcon: '/icons/setting.svg' },
      { name: t.settings.mutationTitle, href: '/settings/import-mutation', icon: 'FileSpreadsheet', svgIcon: '/icons/setting.svg' },
      { name: t.settings.exchangeRateTitle, href: '/settings/exchange-rates', icon: 'ArrowLeftRight', svgIcon: '/icons/setting.svg' },
      { name: t.nav.auditTrail, href: '/audit-log', icon: 'History', svgIcon: '/icons/audit-log.svg' },
      { name: t.nav.utilities, href: '/utilities', icon: 'Wrench', svgIcon: '/icons/utilities.svg' },
    ],
    [t]
  )

  // All 36 utility tools from the shared registry, searchable in both
  // languages plus per-tool aliases (e.g. "kpr" -> loan simulator).
  const utilityTools = useMemo(
    () =>
      UTILITY_TOOL_GROUPS.flatMap((group) =>
        group.tools.map((tool) => ({
          href: tool.href,
          icon: tool.icon as LucideIcon,
          name: t.utilities[tool.titleKey],
          searchText: [
            utilitiesI18n.id[tool.titleKey],
            utilitiesI18n.id[tool.descKey],
            utilitiesI18n.en[tool.titleKey],
            utilitiesI18n.en[tool.descKey],
            utilitiesI18n.id[group.labelKey],
            utilitiesI18n.en[group.labelKey],
            ...(tool.aliases ?? []),
          ]
            .join(' ')
            .toLowerCase(),
        })),
      ),
    [t],
  )

  const quickDestinations = useMemo(
    () => navRoutes.filter((r) =>
      ['/transactions', '/due-center', '/budget', '/accounts', '/goals', '/investments', '/debts', '/reports'].includes(r.href)
    ),
    [navRoutes]
  )

  const filteredRoutes = useMemo(() => {
    if (!q) return []
    const tokens = q.split(/\s+/).filter(Boolean)
    return navRoutes
      .filter((r) => tokens.every((token) => r.name.toLowerCase().includes(token)))
      .slice(0, 12)
  }, [navRoutes, q])

  const filteredTools = useMemo(() => {
    if (!q) return []
    const tokens = q.split(/\s+/).filter(Boolean)
    return utilityTools
      .filter((tool) => tokens.every((token) => tool.searchText.includes(token)))
      .slice(0, 24)
  }, [utilityTools, q])

  const filteredAccounts = useMemo(() => {
    if (!q) return []
    return accounts.filter((a) => a.name.toLowerCase().includes(q)).slice(0, 5)
  }, [accounts, q])

  const filteredCategories = useMemo(() => {
    if (!q) return []
    return categories.filter((c) => c.name.toLowerCase().includes(q)).slice(0, 5)
  }, [categories, q])

  const filteredTransactions = useMemo(() => {
    if (!q) return []
    return transactions
      .filter((tx) =>
        tx.category?.name.toLowerCase().includes(q) ||
        (tx.description && getCleanDescription(tx.description).toLowerCase().includes(q)) ||
        tx.tags?.some((tag) => tag.toLowerCase().includes(cleanQ))
      )
      .slice(0, 6)
  }, [transactions, q, cleanQ])

  const filteredDebts = useMemo(() => {
    if (!q) return []
    return debts.filter((d) => d.counterparty_name.toLowerCase().includes(q)).slice(0, 5)
  }, [debts, q])

  const filteredTags = useMemo(() => {
    if (!q) return []
    return allTags.filter((tag) => tag.toLowerCase().includes(cleanQ)).slice(0, 8)
  }, [allTags, q, cleanQ])

  const groups = useMemo(() => {
    const result: Array<{ key: string; label: string; items: FlatResult[] }> = []
    if (filteredRoutes.length > 0) {
      result.push({
        key: 'menu',
        label: 'Menu',
        items: filteredRoutes.map((r) => ({
          id: `route-${r.href}`,
          href: r.href,
          label: r.name,
          icon: r.icon,
          svgIcon: 'svgIcon' in r ? r.svgIcon : undefined,
          kind: 'menu',
          group: 'Menu',
        })),
      })
    }
    if (filteredTools.length > 0) {
      result.push({
        key: 'tools',
        label: t.nav.utilities,
        items: filteredTools.map((tool) => ({
          id: `tool-${tool.href}`,
          href: tool.href,
          label: tool.name,
          icon: tool.icon,
          kind: 'menu',
          group: t.nav.utilities,
        })),
      })
    }
    if (filteredAccounts.length > 0) {
      result.push({
        key: 'accounts',
        label: t.accounts.title,
        items: filteredAccounts.map((a) => ({
          id: `account-${a.id}`,
          href: `/accounts/${a.id}`,
          label: a.name,
          icon: a.icon || 'Wallet',
          svgIcon: '/icons/account.svg',
          kind: 'account',
          group: t.accounts.title,
        })),
      })
    }
    if (filteredTransactions.length > 0) {
      result.push({
        key: 'transactions',
        label: t.transactions.title,
        items: filteredTransactions.map((tx) => ({
          id: `tx-${tx.id}`,
          href: `/transactions/${tx.id}`,
          label: tx.category?.name || 'Transaksi',
          icon: tx.category?.icon || 'Tag',
          svgIcon: '/icons/transaction.svg',
          kind: 'transaction',
          group: t.transactions.title,
        })),
      })
    }
    if (filteredDebts.length > 0) {
      result.push({
        key: 'debts',
        label: t.debts.title,
        items: filteredDebts.map((d) => ({
          id: `debt-${d.id}`,
          href: `/debts/${d.id}`,
          label: d.counterparty_name,
          icon: 'Scale',
          svgIcon: '/icons/debt.svg',
          kind: 'debt',
          group: t.debts.title,
        })),
      })
    }
    if (filteredCategories.length > 0) {
      result.push({
        key: 'categories',
        label: t.categories.title,
        items: filteredCategories.map((c) => ({
          id: `category-${c.id}`,
          href: '/categories',
          label: c.name,
          icon: c.icon || 'Tag',
          svgIcon: '/icons/categories.svg',
          kind: 'category',
          group: t.categories.title,
        })),
      })
    }
    if (filteredTags.length > 0) {
      result.push({
        key: 'tags',
        label: t.tags.title,
        items: filteredTags.map((tag) => ({
          id: `tag-${tag}`,
          href: `/transactions?tag=${encodeURIComponent(tag)}`,
          label: `#${tag}`,
          icon: 'Hash',
          svgIcon: '/icons/tag.svg',
          kind: 'tag',
          group: t.tags.title,
        })),
      })
    }
    return result
  }, [filteredRoutes, filteredTools, filteredAccounts, filteredCategories, filteredTransactions, filteredDebts, filteredTags, t])

  const flatResults = useMemo(() => groups.flatMap((g) => g.items), [groups])
  const totalResults = flatResults.length

  useEffect(() => { setActiveIndex(0) }, [q])
  useEffect(() => {
    const active = listRef.current?.querySelector<HTMLElement>(`[data-result-index="${activeIndex}"]`)
    active?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex])

  const handleSelect = (item: FlatResult) => {
    const iconName =
      typeof item.icon === 'string'
        ? item.icon
        : ((item.icon as { displayName?: string }).displayName ?? 'Wrench')
    saveRecent({ href: item.href, label: item.label, icon: iconName, svgIcon: item.svgIcon, kind: item.kind })
    setRecents(readRecents())
    onClose()
    router.push(item.href)
  }

  const handleRecentSelect = (item: RecentItem) => {
    saveRecent(item)
    onClose()
    router.push(item.href)
  }

  const removeRecent = (href: string) => {
    try {
      const next = readRecents().filter((r) => r.href !== href)
      window.localStorage.setItem(RECENTS_KEY, JSON.stringify(next))
      setRecents(next)
    } catch {
      setRecents((prev) => prev.filter((r) => r.href !== href))
    }
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (totalResults === 0) return
      setActiveIndex((i) => (i + 1) % totalResults)
      return
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      if (totalResults === 0) return
      setActiveIndex((i) => (i - 1 + totalResults) % totalResults)
      return
    }
    if (e.key === 'Enter') {
      if (totalResults === 0) return
      e.preventDefault()
      const item = flatResults[activeIndex]
      if (item) handleSelect(item)
      return
    }
    if (e.key === 'Escape' && query) {
      e.preventDefault()
      setQuery('')
    }
  }

  const showEmptyQueryState = !q
  const showNoResults = !!q && totalResults === 0
  let runningIndex = -1

  return (
    <div className={cn('flex flex-col', variant === 'modal' && '-m-5')} onKeyDown={onKeyDown}>
      <style>{`.global-search-input:focus-visible{outline:none !important;outline-offset:0 !important;}`}</style>
      <div className="flex items-center gap-2 px-4 pt-4 pb-3 border-b border-border">
        <div className="flex-1 h-11 px-3.5 rounded-2xl glass flex items-center gap-2.5 min-w-0 focus-within:ring-2 focus-within:ring-ring/60 focus-within:outline-none">
          <Search className="w-4 h-4 text-foreground-secondary shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={isEn ? 'Search anything...' : 'Cari apa saja...'}
            className="global-search-input flex-1 min-w-0 bg-transparent text-sm text-foreground placeholder:text-foreground-secondary outline-none focus:outline-none focus:ring-0 focus-visible:outline-none border-0 shadow-none"
            role="combobox"
            aria-expanded={totalResults > 0}
            aria-controls="global-search-results"
            aria-activedescendant={flatResults[activeIndex] ? `search-result-${flatResults[activeIndex].id}` : undefined}
            aria-label={t.common.search}
          />
          {query ? (
            <button
              type="button"
              onClick={() => { setQuery(''); inputRef.current?.focus() }}
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-foreground-secondary hover:text-foreground hover:glass-soft transition-colors cursor-pointer shrink-0"
              aria-label={isEn ? 'Clear search' : 'Hapus pencarian'}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          ) : null}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="inline-flex h-10 w-10 items-center justify-center rounded-2xl glass text-foreground-secondary hover:text-foreground hover:glass-strong transition-colors cursor-pointer shrink-0"
          aria-label={isEn ? 'Close' : 'Tutup'}
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div ref={listRef} id="global-search-results" role="listbox" className="flex flex-col gap-3 max-h-[58vh] overflow-y-auto px-3 pt-3 pb-8 sm:pb-3">
        {showEmptyQueryState && recents.length > 0 && (
          <div className="flex flex-col gap-1.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary px-2">
              {isEn ? 'Recent' : 'Terakhir dibuka'}
            </span>
            {recents.map((item) => (
              <div
                key={`recent-${item.href}-${item.label}`}
                className="flex items-center gap-2 p-2.5 rounded-2xl glass border border-border hover:glass-soft transition-colors group"
              >
                <button
                  type="button"
                  onClick={() => handleRecentSelect(item)}
                  className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
                >
                  <div className="w-10 h-10 rounded-xl glass-soft flex items-center justify-center text-foreground-secondary shrink-0">
                    <SearchResultIcon icon={item.icon || 'ArrowRight'} svgIcon={item.svgIcon} className="w-5 h-5" />
                  </div>
                  <span className="text-xs font-semibold text-foreground truncate">{item.label}</span>
                </button>
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); removeRecent(item.href) }}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-foreground-secondary hover:text-foreground hover:glass-strong transition-colors cursor-pointer shrink-0"
                  aria-label={isEn ? `Remove ${item.label}` : `Hapus ${item.label}`}
                  title={isEn ? 'Remove' : 'Hapus'}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        {showEmptyQueryState && (
          <div className="flex flex-col gap-1.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary px-2">
              {isEn ? 'Quick destinations' : 'Tujuan cepat'}
            </span>
            <div className="grid grid-cols-2 gap-2">
              {quickDestinations.map((r) => (
                <button
                  key={r.href}
                  type="button"
                  onClick={() => handleSelect({ id: `quick-${r.href}`, href: r.href, label: r.name, icon: r.icon, svgIcon: 'svgIcon' in r ? r.svgIcon : undefined, kind: 'menu', group: 'Menu' })}
                  className="flex items-center gap-3 p-2.5 rounded-2xl glass border border-border hover:glass-soft transition-colors cursor-pointer text-left min-w-0"
                >
                  <div className="w-9 h-9 rounded-xl glass-soft flex items-center justify-center shrink-0">
                    <SearchResultIcon icon={r.icon} svgIcon={'svgIcon' in r ? r.svgIcon : undefined} className="w-5 h-5" />
                  </div>
                  <span className="text-[11px] font-semibold text-foreground leading-snug whitespace-normal break-words">{r.name}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {!showEmptyQueryState && groups.map((group, groupIndex) => (
          <div key={group.key} className={cn('flex flex-col gap-1', groupIndex > 0 && 'pt-2 border-t border-border')}>
            <div className="flex items-center justify-between px-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">{group.label}</span>
              <span className="text-[10px] font-mono text-foreground-secondary">{group.items.length}</span>
            </div>
            {group.items.map((item) => {
              runningIndex += 1
              const index = runningIndex
              const isActive = index === activeIndex

              if (group.key === 'accounts') {
                const account = filteredAccounts.find((a) => `account-${a.id}` === item.id)
                return (
                  <button key={item.id} id={`search-result-${item.id}`} data-result-index={index} role="option" aria-selected={isActive} onMouseEnter={() => setActiveIndex(index)} onClick={() => handleSelect(item)} className={cn('flex items-center justify-between gap-3 p-3 rounded-2xl text-left transition-colors cursor-pointer border', isActive ? 'glass-strong border-border-strong shadow-sm' : 'glass border-border hover:glass-soft')}>
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-xl glass-soft flex items-center justify-center text-foreground-secondary shrink-0"><SearchResultIcon icon={item.icon} svgIcon={item.svgIcon} className="w-5 h-5" /></div>
                      <div className="flex flex-col min-w-0">
                        <span className="text-xs font-semibold text-foreground truncate">{item.label}</span>
                        <span className="text-[10px] text-foreground-secondary truncate">{account?.currency || ''}</span>
                      </div>
                    </div>
                    {account && renderAmount(account.current_balance, account.currency, 'text-xs font-mono font-bold text-foreground tnum text-right shrink-0')}
                  </button>
                )
              }

              if (group.key === 'categories') {
                const category = filteredCategories.find((c) => `category-${c.id}` === item.id)
                return (
                  <button key={item.id} id={`search-result-${item.id}`} data-result-index={index} role="option" aria-selected={isActive} onMouseEnter={() => setActiveIndex(index)} onClick={() => handleSelect(item)} className={cn('flex items-center justify-between gap-3 p-3 rounded-2xl text-left transition-colors cursor-pointer border', isActive ? 'glass-strong border-border-strong shadow-sm' : 'glass border-border hover:glass-soft')}>
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-xl glass-soft flex items-center justify-center text-foreground-secondary shrink-0"><SearchResultIcon icon={item.icon} svgIcon={item.svgIcon} className="w-5 h-5" /></div>
                      <span className="text-xs font-semibold text-foreground truncate">{item.label}</span>
                    </div>
                    <span className="text-[10px] font-mono text-foreground-secondary uppercase shrink-0">{category?.type || ''}</span>
                  </button>
                )
              }

              if (group.key === 'transactions') {
                const tx = filteredTransactions.find((t) => `tx-${t.id}` === item.id)
                const desc = tx?.description ? getCleanDescription(tx.description) : ''
                return (
                  <button key={item.id} id={`search-result-${item.id}`} data-result-index={index} role="option" aria-selected={isActive} onMouseEnter={() => setActiveIndex(index)} onClick={() => handleSelect(item)} className={cn('flex items-center justify-between gap-3 p-3 rounded-2xl text-left transition-colors cursor-pointer border', isActive ? 'glass-strong border-border-strong shadow-sm' : 'glass border-border hover:glass-soft')}>
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-xl glass-soft flex items-center justify-center text-foreground-secondary shrink-0"><SearchResultIcon icon={item.icon} svgIcon={item.svgIcon} className="w-5 h-5" /></div>
                      <div className="flex flex-col min-w-0">
                        <span className="text-xs font-semibold text-foreground truncate">{item.label}</span>
                        {desc && <span className="text-[10px] text-foreground-secondary truncate">{desc}</span>}
                      </div>
                    </div>
                    {tx && renderAmount(tx.amount, tx.currency, `text-xs font-mono font-bold tnum shrink-0 text-right ${tx.type === 'income' ? 'text-success' : 'text-destructive'}`, tx.type === 'income' ? '+' : '-')}
                  </button>
                )
              }

              if (group.key === 'debts') {
                const debt = filteredDebts.find((d) => `debt-${d.id}` === item.id)
                return (
                  <button key={item.id} id={`search-result-${item.id}`} data-result-index={index} role="option" aria-selected={isActive} onMouseEnter={() => setActiveIndex(index)} onClick={() => handleSelect(item)} className={cn('flex items-center justify-between gap-3 p-3 rounded-2xl text-left transition-colors cursor-pointer border', isActive ? 'glass-strong border-border-strong shadow-sm' : 'glass border-border hover:glass-soft')}>
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-xl glass-soft flex items-center justify-center text-foreground-secondary shrink-0"><SearchResultIcon icon={item.icon} svgIcon={item.svgIcon} className="w-5 h-5" /></div>
                      <div className="flex flex-col min-w-0">
                        <span className="text-xs font-semibold text-foreground truncate">{item.label}</span>
                        <span className="text-[10px] text-foreground-secondary truncate">{debt?.currency || ''}</span>
                      </div>
                    </div>
                    {debt && renderAmount(debt.remaining_amount, debt.currency, 'text-xs font-mono font-bold text-foreground tnum text-right shrink-0')}
                  </button>
                )
              }

              return (
                <button key={item.id} id={`search-result-${item.id}`} data-result-index={index} role="option" aria-selected={isActive} onMouseEnter={() => setActiveIndex(index)} onClick={() => handleSelect(item)} className={cn('flex items-center justify-between gap-3 p-3 rounded-2xl text-left transition-colors cursor-pointer border', isActive ? 'glass-strong border-border-strong shadow-sm' : 'glass border-border hover:glass-soft')}>
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-xl glass-soft flex items-center justify-center text-foreground-secondary shrink-0"><SearchResultIcon icon={item.icon} svgIcon={item.svgIcon} className="w-5 h-5" /></div>
                    <span className="text-xs font-semibold text-foreground leading-snug whitespace-normal break-words">{item.label}</span>
                  </div>
                  <ArrowRight className={cn('w-3.5 h-3.5 text-foreground-secondary transition-opacity shrink-0', isActive ? 'opacity-100' : 'opacity-0 group-hover:opacity-100')} />
                </button>
              )
            })}
          </div>
        ))}

        {showNoResults && (
          <div className="py-10 px-4 text-center flex flex-col items-center gap-2">
            <div className="w-10 h-10 rounded-2xl glass-soft flex items-center justify-center text-foreground-secondary">
              <Search className="w-4 h-4" />
            </div>
            <p className="text-sm font-semibold text-foreground">
              {t.nav.noResultsFor ? t.nav.noResultsFor.replace('{query}', query) : (isEn ? `No results for "${query}"` : `Tidak ada hasil untuk "${query}"`)}
            </p>
            <p className="text-[11px] text-foreground-secondary max-w-xs">
              {isEn ? 'Try a different name, tag, account, or menu keyword.' : 'Coba kata kunci lain: nama transaksi, tag, akun, atau menu.'}
            </p>
          </div>
        )}
      </div>

      <div className="hidden sm:flex items-center gap-3 px-4 py-2.5 border-t border-border text-[10px] text-foreground-secondary">
        <span className="inline-flex items-center gap-1"><span className="rounded border border-border bg-surface-subtle px-1 py-0.5 font-mono">↑↓</span>{isEn ? 'Navigate' : 'Navigasi'}</span>
        <span className="inline-flex items-center gap-1"><span className="rounded border border-border bg-surface-subtle px-1 py-0.5 font-mono inline-flex items-center"><CornerDownLeft className="w-2.5 h-2.5" /></span>{isEn ? 'Open' : 'Buka'}</span>
        <span className="inline-flex items-center gap-1"><span className="rounded border border-border bg-surface-subtle px-1 py-0.5 font-mono">Esc</span>{isEn ? 'Close' : 'Tutup'}</span>
      </div>
    </div>
  )
}
