import React from "react";
import { getAccounts } from "@/actions/accounts";
import { getCategories } from "@/actions/categories";
import { MutationImportView } from "@/components/settings/mutation-import-view";

export const dynamic = "force-dynamic";

export default async function MutationImportPage() {
  const [accounts, categories] = await Promise.all([getAccounts(), getCategories()]);
  const activeAccounts = accounts.filter((a) => a.is_active !== false);

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <MutationImportView accounts={activeAccounts} categories={categories} />
    </div>
  );
}
