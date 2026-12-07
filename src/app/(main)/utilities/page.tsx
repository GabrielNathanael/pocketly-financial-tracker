import React from 'react'
import { listSpendingNeeds } from '@/actions/utilities-needs'
import { UtilitiesHome } from '@/components/utilities/utilities-home'

export const dynamic = 'force-dynamic'

export default async function UtilitiesPage() {
  const needs = await listSpendingNeeds()

  return <UtilitiesHome needs={needs} />
}
