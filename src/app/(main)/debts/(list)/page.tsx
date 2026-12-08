import React from 'react'
import { getDebtsForList } from '@/actions/debts'
import { getAccounts } from '@/actions/accounts'
import { getLatestForexRatesWithMeta } from '@/actions/exchange-rate'
import { DebtsManager } from '@/components/debts/debts-manager'

export const dynamic = 'force-dynamic'

export default async function DebtsPage() {
  const [debts, accounts, forex] = await Promise.all([
    getDebtsForList(),
    getAccounts(),
    getLatestForexRatesWithMeta(),
  ])

  return (
    <div className="flex flex-col gap-4">
      <DebtsManager
        debts={debts}
        accounts={accounts}
        rates={forex.rates}
        ratesAsOf={forex.asOf}
      />
    </div>
  )
}
