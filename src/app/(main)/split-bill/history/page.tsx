import { getCachedAuthClient } from "@/lib/supabase/auth-cache";
import { redirect } from "next/navigation";
import { getSplitBillsPage, getSplitBillStatusCounts } from "@/actions/split-bills";
import { SplitBillClient } from "@/components/split-bill/split-bill-client";

export const dynamic = "force-dynamic";

export default async function SplitBillHistoryPage() {
  const { user } = await getCachedAuthClient();
  if (!user) redirect("/login");

  // First server page (50) + exact status counts; the client fetches
  // further pages / status filters on demand instead of downloading
  // every bill up front.
  const [firstPage, counts] = await Promise.all([
    getSplitBillsPage("all", 0, 50),
    getSplitBillStatusCounts(),
  ]);

  return (
    <SplitBillClient
      initialBills={firstPage.bills}
      initialTotal={firstPage.total}
      initialCounts={counts}
    />
  );
}
