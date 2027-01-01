import { notFound } from "next/navigation";
import { getAccountMutations, getAccounts } from "@/actions/accounts";
import { getLatestForexRatesMeta } from "@/actions/exchange-rate";
import { AccountDetailView } from "@/components/accounts/account-detail-view";

const PAGE_SIZE = 50;

interface AccountDetailContentProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ page?: string; start?: string; end?: string }>;
}

export async function AccountDetailContent({
  params,
  searchParams,
}: AccountDetailContentProps) {
  const { id } = await params;
  const { page: pageParam, start, end } = await searchParams;
  const page = Math.max(1, Number(pageParam) || 1);
  const [accounts, result, forexMeta] = await Promise.all([
    getAccounts(),
    getAccountMutations(id, {
      limit: PAGE_SIZE,
      offset: (page - 1) * PAGE_SIZE,
      start,
      end,
    }),
    getLatestForexRatesMeta(),
  ]);

  const account = accounts.find((item) => item.id === id);

  if (!account) notFound();

  const totalPages = Math.max(1, Math.ceil(result.total / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  let mutations = result.mutations;
  let total = result.total;

  if (safePage !== page) {
    const last = await getAccountMutations(id, {
      limit: PAGE_SIZE,
      offset: (safePage - 1) * PAGE_SIZE,
      start,
      end,
    });
    mutations = last.mutations;
    total = last.total;
  }

  return (
    <AccountDetailView
      account={account}
      mutations={mutations}
      totalMutations={total}
      page={safePage}
      totalPages={totalPages}
      startDate={start || ""}
      endDate={end || ""}
      accounts={accounts}
      rates={forexMeta.rates}
      ratesAsOf={forexMeta.asOf}
    />
  );
}
