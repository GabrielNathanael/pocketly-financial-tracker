import React from 'react'
import { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { getCachedAuthClient } from '@/lib/supabase/auth-cache'
import { getAccounts } from '@/actions/accounts'
import { getInvestmentHoldings } from '@/actions/investments'
import { getCryptoHoldings } from '@/actions/crypto'
import { getEtfHoldings } from '@/actions/etf'
import { getLatestForexRatesMeta } from '@/actions/exchange-rate'
import { getUserSettings } from '@/actions/user-settings'
import { normalizeCurrencyCode } from '@/lib/constants/currencies'
import { getRequiredForexCurrencies } from '@/lib/utils/currency'
import { getAssetPrices } from '@/lib/net-worth/prices'
import { getInvestmentAssets } from '@/actions/investment-assets'
import { PortfolioInvestmentView } from '@/components/investments/portfolio-investment-view'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Investment Portfolio | Pocketly',
  description: 'Manage stocks, crypto assets, platform balances, and investment performance',
}

export default async function InvestmentsPage() {
  const { supabase, user } = await getCachedAuthClient()

  if (!user) {
    redirect('/login')
  }

  // Settings start immediately (independent) instead of being awaited
  // after the main batch as a serial waterfall step.
  const userSettingsPromise = getUserSettings()

  const accounts = await getAccounts()

  // Portfolio tab only needs holdings + prices for held symbols. Trade
  // histories and transfers (all of them, unfiltered before) are now
  // lazy-loaded by the view on first open of Activity/Reporting, and
  // prices are filtered server-side to symbols actually held instead
  // of transferring every cached price row (1000-row limit, all users).
  const [holdings, cryptoHoldings, etfHoldings, generalizedAssets] = await Promise.all([
    getInvestmentHoldings(),
    getCryptoHoldings(),
    getEtfHoldings(),
    getInvestmentAssets(),
  ])

  const heldSymbols = Array.from(
    new Set(
      [
        ...holdings.map((h) => String(h.ticker || '').toUpperCase()),
        ...cryptoHoldings.map((h) => String(h.symbol || '').toUpperCase()),
        ...etfHoldings.map((h) => String(h.ticker || '').toUpperCase()),
        ...(generalizedAssets.some(
          (a) => a.asset_class === 'gold' && a.valuation_mode === 'spot_auto' && a.status === 'active',
        )
          ? ['XAU']
          : []),
      ].filter(Boolean),
    ),
  )

  const [priceMap, userSettings] = await Promise.all([
    getAssetPrices(supabase as never, heldSymbols),
    userSettingsPromise,
  ])

  const portfolioCurrencies = new Set<string>()
  const addPortfolioCurrency = (value: string | null | undefined) => {
    const currency = normalizeCurrencyCode(value || 'IDR')
    if (/^[A-Z]{3}$/.test(currency)) portfolioCurrencies.add(currency)
  }
  const addQuoteCurrency = (kind: string, symbol: string | null | undefined) => {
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
  for (const asset of generalizedAssets) {
    addPortfolioCurrency(asset.currency)
    if (asset.asset_class === 'gold' && asset.valuation_mode === 'spot_auto') {
      addPortfolioCurrency('USD')
      addQuoteCurrency('commodity', 'XAU')
    }
  }

  let requiredFxCurrencies: string[] = []
  if (portfolioCurrencies.size > 0) {
    requiredFxCurrencies = getRequiredForexCurrencies(
      portfolioCurrencies,
      userSettings.preferredDisplayCurrency,
    )
  }
  const forexMeta = await getLatestForexRatesMeta(requiredFxCurrencies)

  return (
    <PortfolioInvestmentView
      stocks={holdings}
      stockTrades={[]}
      cryptos={cryptoHoldings}
      cryptoTrades={[]}
      etfs={etfHoldings}
      etfTrades={[]}
      accounts={accounts}
      generalizedAssets={generalizedAssets}
      transfers={[]}
      rates={forexMeta.rates}
      ratesAsOf={forexMeta.asOf}
      prices={Array.from(priceMap.values())}
    />
  )
}
