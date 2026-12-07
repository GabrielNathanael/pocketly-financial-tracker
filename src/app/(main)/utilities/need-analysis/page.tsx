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
  const [categories, needs] = await Promise.all([
    getCategories('expense'),
    listSpendingNeeds(),
  ])
  const groupParam = params.group
  const newParam = params.new

  return (
    <NeedAnalysisView
      categories={categories}
      initialNeeds={needs}
      initialGroupId={typeof groupParam === 'string' ? groupParam : undefined}
      initialNew={newParam === '1'}
    />
  )
}
