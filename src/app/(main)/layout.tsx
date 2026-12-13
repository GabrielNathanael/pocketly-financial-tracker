import React, { Suspense } from "react";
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
import { getUserSettings } from "@/actions/user-settings";
import { BottomNav } from "@/components/layout/bottom-nav";
import { PockyCompanionGate } from "@/components/layout/pocky-companion";
import { DemoNoticeBanner } from "@/components/dashboard/demo-notice-banner";
import { UnsavedChangesProvider } from "@/lib/context/unsaved-changes-context";

export const dynamic = "force-dynamic";

/**
 * Nav/search/quick-add data batch, rendered behind its own <Suspense>
 * in the layout below. It used to be awaited by the layout itself,
 * which blocked the whole segment: page-level loading.tsx files sit
 * INSIDE this layout, so no module skeleton could stream until this
 * batch (auth-scoped reads + category seeding) finished — that wait
 * was the long PWA splash on cold start. Behind Suspense the layout
 * returns immediately after the auth check, the destination page's
 * own loading.tsx streams right away, and the nav fills in when its
 * data is ready (fallback `null` — no invented chrome skeleton).
 */
async function BottomNavLoader() {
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
  );
}

export default async function MainLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Shared per-request identity: the batch below reuses this same cached
  // auth validation instead of repeating auth.getUser() per action.
  // This check stays in the layout (one cached call, also already done
  // by the proxy) so unauthenticated visits redirect before any page
  // content streams — only the heavy data batch moved behind Suspense.
  const { user } = await getCachedAuthClient();

  if (!user) {
    redirect("/login");
  }
  // Pocky's birthday greeting needs the stored birth date; the action is
  // React-cached per request, so pages that read settings reuse it.
  const userSettings = await getUserSettings();

  return (
    <UnsavedChangesProvider>
      <div className="min-h-dvh text-foreground flex flex-col pb-20 md:pb-10">
        <DemoNoticeBanner userEmail={user.email} />
        <main className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 md:px-8 pt-5 md:pt-7 pb-6 md:pl-72">
          {children}
        </main>

        <Suspense fallback={null}>
          <BottomNavLoader />
        </Suspense>

        <PockyCompanionGate birthDate={userSettings.birthDate} />
      </div>
    </UnsavedChangesProvider>
  );
}
