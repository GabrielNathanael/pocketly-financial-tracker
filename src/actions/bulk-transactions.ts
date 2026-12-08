"use server";

import { revalidatePath } from "next/cache";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { formatCurrency } from "@/lib/utils/currency";

const MAX_BULK_IDS = 200;

function revalidateLedgerViews() {
  revalidatePath("/transactions");
  revalidatePath("/dashboard");
  revalidatePath("/");
  revalidatePath("/budget");
  revalidatePath("/accounts");
  revalidatePath("/reports");
  revalidatePath("/audit-log");
  revalidatePath("/tags");
}

interface SelectedTransaction {
  id: string;
  type: string;
  amount: number;
  account_id: string;
  account: { id: string; name: string; currency: string; current_balance: number } | null;
}

/** Ubah kategori banyak transaksi sekaligus. Hanya yang tipenya cocok yang diubah. */
export async function bulkUpdateCategory(ids: string[], categoryId: string) {
  if (!ids.length || ids.length > MAX_BULK_IDS) {
    return { error: `Pilih 1–${MAX_BULK_IDS} transaksi.` };
  }

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };

  const { data: category, error: categoryError } = await supabase
    .from("categories")
    .select("id, type")
    .eq("id", categoryId)
    .eq("user_id", user.id)
    .single();

  if (categoryError || !category) return { error: "Kategori tidak ditemukan." };

  const { data, error } = await supabase
    .from("transactions")
    .select("id, type")
    .eq("user_id", user.id)
    .in("id", ids);

  if (error || !data) return { error: error?.message ?? "Gagal membaca transaksi." };

  const compatibleIds = data
    .filter((tx) => tx.type === category.type)
    .map((tx) => tx.id);

  if (compatibleIds.length === 0) {
    return {
      success: true,
      updated: 0,
      skipped: data.length,
    };
  }

  // One grouped UPDATE for all compatible rows (previously one
  // round-trip per transaction). Type compatibility was already
  // resolved against the freshly selected rows above.
  const { error: updateError } = await supabase
    .from("transactions")
    .update({ category_id: categoryId, updated_at: new Date().toISOString() })
    .eq("user_id", user.id)
    .in("id", compatibleIds);

  if (updateError) return { error: updateError.message };

  const updated = compatibleIds.length;

  revalidateLedgerViews();
  return { success: true, updated, skipped: data.length - updated };
}

/**
 * Hapus banyak transaksi sekaligus dengan guard saldo non-negatif yang sama
 * seperti deleteTransaction (rule DB trigger sudah menyesuaikan saldo).
 */
export async function bulkDeleteTransactions(ids: string[]) {
  if (!ids.length || ids.length > MAX_BULK_IDS) {
    return { error: `Pilih 1–${MAX_BULK_IDS} transaksi.` };
  }

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };

  const { data, error } = await supabase
    .from("transactions")
    .select(
      "id, type, amount, account_id, account:accounts(id, name, currency, current_balance)",
    )
    .eq("user_id", user.id)
    .in("id", ids);

  if (error || !data) return { error: error?.message ?? "Gagal membaca transaksi." };

  const rows = data as unknown as SelectedTransaction[];

  // Simulasikan penghapusan per akun. expense dihapus => saldo naik,
  // income dihapus => saldo turun. Tolak kalau ada yang jadi minus.
  const balances = new Map<string, number>();
  const accountInfo = new Map<string, SelectedTransaction["account"]>();
  for (const tx of rows) {
    const account = tx.account;
    if (!account) continue;
    if (!balances.has(account.id)) {
      balances.set(account.id, Number(account.current_balance) || 0);
      accountInfo.set(account.id, account);
    }
    const delta = tx.type === "expense" ? Number(tx.amount) || 0 : -(Number(tx.amount) || 0);
    balances.set(account.id, (balances.get(account.id) ?? 0) + delta);
  }

  for (const [accountId, balance] of balances.entries()) {
    if (balance < 0) {
      const account = accountInfo.get(accountId);
      return {
        error: `Penghapusan gagal: saldo ${account?.name ?? "akun"} akan menjadi minus (${formatCurrency(balance, account?.currency ?? "IDR")}).`,
      };
    }
  }

  const { error: deleteError } = await supabase
    .from("transactions")
    .delete()
    .eq("user_id", user.id)
    .in("id", rows.map((tx) => tx.id));

  if (deleteError) return { error: deleteError.message };

  revalidateLedgerViews();
  return { success: true, updated: rows.length };
}
