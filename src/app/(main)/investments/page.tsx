import React from 'react'
import { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { getAccounts } from '@/actions/accounts'
import { getInvestmentHoldings, getInvestmentTradesHistory } from '@/actions/investments'
import { getCryptoHoldings, getCryptoTrades } from '@/actions/crypto'
import { getEtfHoldings, getEtfTrades } from '@/actions/etf'
import { getTransfers } from '@/actions/transfers'
import { getLatestForexRatesMeta } from '@/actions/exchange-rate'
import { getUserSettings } from '@/actions/user-settings'
import { getRequiredForexCurrencies } from '@/lib/utils/currency'
import { normalizeCurrencyCode } from '@/lib/constants/currencies'
import { getAssetPrices } from '@/lib/net-worth/prices'
import { PortfolioInvestmentView } from '@/components/investments/portfolio-investment-view'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Investment Portfolio | Pocketly',
  description: 'Manage stocks, crypto assets, platform balances, and investment performance',
}

export default async function InvestmentsPage() {
  const supabase = await createServerSupabaseClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect('/login')
  }

  const [accounts, holdings, trades, cryptoHoldings, cryptoTrades, etfHoldings, etfTrades, transfers, priceMap] = await Promise.all([
    getAccounts(),
    getInvestmentHoldings(),
    getInvestmentTradesHistory(),
    getCryptoHoldings(),
    getCryptoTrades(),
    getEtfHoldings(),
    getEtfTrades(),
    getTransfers(),
    getAssetPrices(supabase as never),
  ])

  const portfolioCurrencies = new Set<string>()
  const addPortfolioCurrency = (value: string | null | undefined) => {
    const currency = normalizeCurrencyCode(value || 'IDR')
    if (/^[A-Z]{3}$/.test(currency)) portfolioCurrencies.add(currency)
  }
  const addQuoteCurrency = (kind: 'stock' | 'crypto' | 'etf', symbol: string | null | undefined) => {
    const quote = priceMap.get(`${kind}:${(symbol || '').toUpperCase()}`)
    if (quote && quote.price > 0) addPortfolioCurrency(quote.currency)
  }

  for (const account of accounts) {
    if (account.type === 'investment' && account.is_active) {
      addPortfolioCurrency(account.currency)
    }
  }
  for (const holding of holdings) {
    addPortfolioCurrency(holding.currency || holding.account?.currency)
    addQuoteCurrency('stock', holding.ticker)
  }
  for (const holding of cryptoHoldings) {
    addPortfolioCurrency(holding.price_currency)
    addQuoteCurrency('crypto', holding.symbol)
  }
  for (const holding of etfHoldings) {
    addPortfolioCurrency(holding.currency || holding.account?.currency)
    addQuoteCurrency('etf', holding.ticker)
  }

  let requiredFxCurrencies: string[] = []
  if (portfolioCurrencies.size > 0) {
    const { preferredDisplayCurrency } = await getUserSettings()
    requiredFxCurrencies = getRequiredForexCurrencies(
      portfolioCurrencies,
      preferredDisplayCurrency,
    )
  }
  const forexMeta = await getLatestForexRatesMeta(requiredFxCurrencies)

  return (
    <PortfolioInvestmentView
      stocks={holdings}
      stockTrades={trades}
      cryptos={cryptoHoldings}
      cryptoTrades={cryptoTrades}
      etfs={etfHoldings}
      etfTrades={etfTrades}
      accounts={accounts}
      transfers={transfers}
      rates={forexMeta.rates}
      ratesAsOf={forexMeta.asOf}
      prices={Array.from(priceMap.values())}
    />
  )
}
