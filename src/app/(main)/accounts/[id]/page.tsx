import React, { Suspense } from "react";
import { AccountDetailContent } from "@/app/(main)/accounts/account-detail-content";
import { AccountDetailSkeleton } from "@/components/accounts/account-detail-skeleton";
import { PageTransition } from "@/components/ui/page-transition";

export const dynamic = "force-dynamic";

interface AccountDetailPageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ page?: string; start?: string; end?: string }>;
}

export default function AccountDetailPage({
  params,
  searchParams,
}: AccountDetailPageProps) {
  return (
    <PageTransition>
      <Suspense fallback={<AccountDetailSkeleton />}>
        <AccountDetailContent params={params} searchParams={searchParams} />
      </Suspense>
    </PageTransition>
  );
}
