import React from 'react'
import { getCategories } from '@/actions/categories'
import { listSpendingNeeds } from '@/actions/utilities-needs'
import { NeedAnalysisView } from '@/components/utilities/need-analysis-view'

export const dynamic = 'force-dynamic'

export default async function NeedAnalysisPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const params = await searchParams
  const categories = await getCategories('expense')
  let needs: Awaited<ReturnType<typeof listSpendingNeeds>> = []
  let needsLoadFailed = false
  try {
    needs = await listSpendingNeeds()
  } catch {
    needsLoadFailed = true
  }
  const groupParam = params.group
  const newParam = params.new

  return (
    <NeedAnalysisView
      categories={categories}
      initialNeeds={needs}
      initialLoadFailed={needsLoadFailed}
      initialGroupId={typeof groupParam === 'string' ? groupParam : undefined}
      initialNew={newParam === '1'}
    />
  )
}
