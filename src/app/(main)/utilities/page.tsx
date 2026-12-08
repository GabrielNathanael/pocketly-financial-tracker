import React from 'react'
import { listSpendingNeedsForHome } from '@/actions/utilities-needs'
import { UtilitiesHome } from '@/components/utilities/utilities-home'

export const dynamic = 'force-dynamic'

export default async function UtilitiesPage() {
  const { total, recent } = await listSpendingNeedsForHome()

  return <UtilitiesHome total={total} recent={recent} />
}
