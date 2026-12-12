import { TagsView } from "@/components/tags/tags-view";
import { getAccounts } from "@/actions/accounts";
import { getCategories } from "@/actions/categories";
import { getAllUserTags } from "@/actions/transactions";
import { getTagAnalytics, getTagStats } from "@/actions/tag-analytics";
import { getTagRules } from "@/actions/tag-rules";
import { getLatestForexRatesMeta } from "@/actions/exchange-rate";

export const dynamic = "force-dynamic";

type TagsTab = "analytics" | "rules" | "manage";

export default async function TagsPage({
  searchParams,
}: {
  searchParams: Promise<{ tag?: string; tab?: string; keyword?: string }>;
}) {
  const { tag, tab: tabParam, keyword } = await searchParams;
  const tab: TagsTab =
    tabParam === "rules" || tabParam === "manage" ? tabParam : "analytics";

  // Deep-link prefill for a new rule (rules tab only). The analytics
  // branch below keeps using the raw ?tag= value, unchanged.
  const trimmedKeyword = keyword?.trim() ?? "";
  const initialRuleKeyword =
    trimmedKeyword.length >= 3 && trimmedKeyword.length <= 120
      ? trimmedKeyword
      : undefined;
  const initialRuleTag =
    tag && /^[a-z0-9][a-z0-9_-]{0,39}$/.test(tag) ? tag : undefined;

  // Tab-scoped data: previously every cold load fetched rules + stats +
  // allTags + categories + accounts + forex + analytics for all three
  // tabs while the user only ever sees one. Now only the active tab's
  // data is queried; switching tabs is a URL navigation (see TagsView).
  if (tab === "rules") {
    const [rules, categories, accounts, allTags] = await Promise.all([
      getTagRules(),
      getCategories(),
      getAccounts(),
      getAllUserTags(),
    ]);
    return (
      <TagsView
        tab={tab}
        initialRuleKeyword={initialRuleKeyword}
        initialRuleTag={initialRuleTag}
        initialRules={rules}
        allTags={allTags}
        categories={categories.map((c) => ({ id: c.id, name: c.name, type: c.type }))}
        accounts={accounts.map((a) => ({ id: a.id, name: a.name }))}
      />
    );
  }

  if (tab === "manage") {
    const [stats, allTags] = await Promise.all([
      getTagStats(),
      // Keep the original source here (not derived from stats): stats are
      // built with the per-transaction 10-tag cap, which could omit a tag
      // that only ever appears beyond that cap. The distinct-tags RPC is
      // cheap and parallel.
      getAllUserTags(),
    ]);
    return <TagsView tab={tab} stats={stats} allTags={allTags} />;
  }

  // analytics (default)
  const [stats, fxMeta] = await Promise.all([
    getTagStats(),
    getLatestForexRatesMeta(),
  ]);

  // Tanpa ?tag, langsung tampilkan tag paling sering dipakai.
  const initialTag = tag ?? stats[0]?.tag ?? "";
  const analytics = initialTag ? await getTagAnalytics(initialTag) : null;

  return (
    <TagsView
      key={initialTag || "all"}
      tab={tab}
      stats={stats}
      allTags={stats.map((s) => s.tag).sort()}
      initialAnalytics={analytics}
      rates={fxMeta.rates}
      ratesAsOf={fxMeta.asOf}
    />
  );
}
