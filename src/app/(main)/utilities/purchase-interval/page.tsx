import React from 'react'
import { PurchaseIntervalView } from '@/components/utilities/purchase-interval-view'

export const dynamic = 'force-dynamic'

export default async function PurchaseIntervalPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const params = await searchParams
  const itemParam = params.item
  const searchParam = params.search

  return (
    <PurchaseIntervalView
      initialItem={typeof itemParam === 'string' ? itemParam : undefined}
      initialSearchOpen={searchParam === '1'}
    />
  )
}
