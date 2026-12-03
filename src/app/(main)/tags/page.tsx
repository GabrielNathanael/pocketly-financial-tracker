import { TagsView } from "@/components/tags/tags-view";
import { getAccounts } from "@/actions/accounts";
import { getCategories } from "@/actions/categories";
import { getAllUserTags } from "@/actions/transactions";
import { getTagAnalytics, getTagStats } from "@/actions/tag-analytics";
import { getTagRules } from "@/actions/tag-rules";
import { getLatestForexRatesMeta } from "@/actions/exchange-rate";

export const dynamic = "force-dynamic";

export default async function TagsPage({
  searchParams,
}: {
  searchParams: Promise<{ tag?: string }>;
}) {
  const { tag } = await searchParams;

  const [rules, stats, allTags, categories, accounts, fxMeta] = await Promise.all([
    getTagRules(),
    getTagStats(),
    getAllUserTags(),
    getCategories(),
    getAccounts(),
    getLatestForexRatesMeta(),
  ]);

  // Tanpa ?tag, langsung tampilkan tag paling sering dipakai.
  const initialTag = tag ?? stats[0]?.tag ?? "";
  const analytics = initialTag ? await getTagAnalytics(initialTag) : null;

  return (
    <TagsView
      key={initialTag || "all"}
      rules={rules}
      stats={stats}
      allTags={allTags}
      categories={categories}
      accounts={accounts}
      initialAnalytics={analytics}
      rates={fxMeta.rates}
      ratesAsOf={fxMeta.asOf}
    />
  );
}
