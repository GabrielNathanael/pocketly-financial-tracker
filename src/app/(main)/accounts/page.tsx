import React, { Suspense } from 'react'
import { getAccounts } from '@/actions/accounts'
import { getLatestForexRatesMeta } from '@/actions/exchange-rate'
import { AccountsManager } from '@/components/accounts/accounts-manager'
import { AccountsSkeleton } from '@/components/accounts/accounts-skeleton'
import { PageTransition } from '@/components/ui/page-transition'

export const dynamic = 'force-dynamic'

async function AccountsContent() {
  const [accounts, forexMeta] = await Promise.all([
    getAccounts(),
    getLatestForexRatesMeta(),
  ])

  return (
    <div className="flex flex-col gap-4">
      <AccountsManager
        accounts={accounts}
        exchangeRate={forexMeta.rates.IDR ?? 0}
        rates={forexMeta.rates}
        ratesAsOf={forexMeta.asOf}
      />
    </div>
  )
}

export default function AccountsPage() {
  return (
    <PageTransition>
      <Suspense fallback={<AccountsSkeleton />}>
        <AccountsContent />
      </Suspense>
    </PageTransition>
  )
}
