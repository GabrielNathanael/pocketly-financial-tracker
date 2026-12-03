import React from 'react'
import { getTransactions } from '@/actions/transactions'
import { getCategories } from '@/actions/categories'
import { getLatestForexRatesMeta } from '@/actions/exchange-rate'
import { getUserSettings } from '@/actions/user-settings'
import { getInvestmentHoldings } from '@/actions/investments'
import { getCryptoHoldings } from '@/actions/crypto'
import { getEtfHoldings } from '@/actions/etf'
import { getAssetPrices } from '@/lib/net-worth/prices'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { getRequiredForexCurrencies } from '@/lib/utils/currency'
import { AiCashflowExportCard } from '@/components/reports/ai-cashflow-export-card'
import { ReportsView } from '@/components/reports/reports-view'

export const dynamic = 'force-dynamic'

export default async function ReportsPage() {
  const supabase = await createServerSupabaseClient()
  const [transactions, categories, stocks, cryptos, etfs, priceMap, userSettings] = await Promise.all([
    getTransactions(),
    getCategories(),
    getInvestmentHoldings(),
    getCryptoHoldings(),
    getEtfHoldings(),
    getAssetPrices(supabase as never),
    getUserSettings(),
  ])
  const reportCurrencies = new Set<string>()
  const addCurrency = (value: string | null | undefined) => {
    if (value) reportCurrencies.add(value)
  }
  for (const transaction of transactions) {
    addCurrency(transaction.currency || transaction.account?.currency)
  }
  for (const holding of stocks) {
    addCurrency(holding.currency || holding.account?.currency)
    const price = priceMap.get(`stock:${(holding.ticker || '').toUpperCase()}`)
    if (price && Number(price.price) > 0) addCurrency(price.currency)
  }
  for (const holding of cryptos) {
    addCurrency(holding.price_currency)
    const price = priceMap.get(`crypto:${(holding.symbol || '').toUpperCase()}`)
    if (price && Number(price.price) > 0) addCurrency(price.currency)
  }
  for (const holding of etfs) {
    addCurrency(holding.currency || holding.account?.currency)
    const price = priceMap.get(`etf:${(holding.ticker || '').toUpperCase()}`)
    if (price && Number(price.price) > 0) addCurrency(price.currency)
  }
  const requiredCurrencies = getRequiredForexCurrencies(
    reportCurrencies,
    userSettings.preferredDisplayCurrency,
  )
  const forexMeta = await getLatestForexRatesMeta(requiredCurrencies)

  return (
    <>
      <div className="mb-4">
        <AiCashflowExportCard />
      </div>
      <ReportsView
        transactions={transactions}
        categories={categories}
        rates={forexMeta.rates}
        ratesAsOf={forexMeta.asOf}
        stocks={stocks}
        cryptos={cryptos}
        etfs={etfs}
        prices={Array.from(priceMap.values())}
      />
    </>
  )
}
