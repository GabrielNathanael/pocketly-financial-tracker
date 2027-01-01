import React, { Suspense } from "react";
import { TransactionDetailContent } from "@/app/(main)/transactions/transaction-detail-content";
import { TransactionDetailSkeleton } from "@/components/transactions/transaction-detail-skeleton";
import { PageTransition } from "@/components/ui/page-transition";

export const dynamic = "force-dynamic";

interface TransactionDetailPageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ edit?: string | string[] }>;
}

export default function TransactionDetailPage({
  params,
  searchParams,
}: TransactionDetailPageProps) {
  return (
    <PageTransition>
      <Suspense fallback={<TransactionDetailSkeleton />}>
        <TransactionDetailContent params={params} searchParams={searchParams} />
      </Suspense>
    </PageTransition>
  );
}
