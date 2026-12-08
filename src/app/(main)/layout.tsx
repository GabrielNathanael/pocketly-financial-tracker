import React from "react";
import { redirect } from "next/navigation";
import { getCachedAuthClient } from "@/lib/supabase/auth-cache";
import { getAccounts } from "@/actions/accounts";
import { getCategories } from "@/actions/categories";
import {
  getRecentTransactionsForSearch,
  getMostUsedCategoriesByAccount,
  getAllUserTags,
} from "@/actions/transactions";
import { getDebtsForSearch } from "@/actions/debts";
import { getLatestForexRatesMeta } from "@/actions/exchange-rate";
import { BottomNav } from "@/components/layout/bottom-nav";
import { DemoNoticeBanner } from "@/components/dashboard/demo-notice-banner";

export const dynamic = "force-dynamic";

export default async function MainLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Shared per-request identity: the batch below reuses this same cached
  // auth validation instead of repeating auth.getUser() per action.
  const { user } = await getCachedAuthClient();

  if (!user) {
    redirect("/login");
  }

  // NOTE: no separate seed call here — getCategories() already seeds the
  // user's default categories internally (and is itself cached per
  // request), so the previous pre-batch seedUserDefaultCategories() await
  // only duplicated that whole seed+dedupe cycle serially on every load.
  //
  // Search/quick-add payloads are slim projections (only the fields those
  // UIs render), not the full enriched reads: pages fetch their own full
  // data. Forex meta (rates + asOf) is fetched once here and passed to
  // QuickAddSheet; the action itself is React-cached per request, so a
  // page requesting the same target set reuses this execution.
  const [accounts, categories, transactions, debts, mostUsedCategoryByAccount, allTags, forexMeta] =
    await Promise.all([
      getAccounts(),
      getCategories(),
      getRecentTransactionsForSearch(50),
      getDebtsForSearch(),
      getMostUsedCategoriesByAccount(),
      getAllUserTags(),
      getLatestForexRatesMeta().catch(() => undefined),
    ]);

  return (
    <div className="min-h-dvh text-foreground flex flex-col pb-20 md:pb-10">
      <DemoNoticeBanner userEmail={user.email} />
      <main className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 md:px-8 pt-5 md:pt-7 pb-6 md:pl-72">
        {children}
      </main>

      <BottomNav
        accounts={accounts}
        categories={categories}
        transactions={transactions}
        debts={debts}
        mostUsedCategoryByAccount={mostUsedCategoryByAccount}
        allTags={allTags}
        rates={forexMeta?.rates ?? null}
        ratesAsOf={forexMeta?.asOf ?? null}
      />
    </div>
  );
}
