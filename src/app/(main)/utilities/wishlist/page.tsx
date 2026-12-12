import React from 'react'
import { getWishlistState } from '@/actions/wishlist'
import { WishlistView } from '@/components/utilities/tools/wishlist-view'

export const dynamic = 'force-dynamic'

export default async function WishlistPage() {
  let initialItems: Awaited<ReturnType<typeof getWishlistState>>['items'] = []
  let initialMonthlySaving = 1000000
  let initialCurrency = 'IDR'
  let initialLoadFailed = false
  try {
    const state = await getWishlistState()
    initialItems = state.items
    initialMonthlySaving = state.monthlySaving
    initialCurrency = state.currency
  } catch {
    initialLoadFailed = true
  }

  return (
    <WishlistView
      initialItems={initialItems}
      initialMonthlySaving={initialMonthlySaving}
      initialCurrency={initialCurrency}
      initialLoadFailed={initialLoadFailed}
    />
  )
}
