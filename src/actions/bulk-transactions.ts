"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { formatCurrency } from "@/lib/utils/currency";
import { transactionSchema } from "@/lib/validations/transaction";
import { createTransaction } from "./transactions";

const MAX_BULK_IDS = 200;
/** Batas item per sekali simpan massal dari antrean bulk add. */
const MAX_BULK_CREATE = 50;

const bulkCreateInputSchema = z
  .array(transactionSchema)
  .min(1)
  .max(MAX_BULK_CREATE);

export interface BulkCreateResultItem {
  index: number;
  success?: true;
  error?: string;
}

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

/**
 * Simpan massal draft antrean bulk add. Setiap item dieksekusi lewat
 * createTransaction yang sama (validasi kepemilikan, currency per akun,
 * tag rules khusus create, guard saldo, cap demo), berurutan sesuai
 * urutan daftar — jadi simulasi saldo per akun mengikuti urutan itu.
 * Hasil dilaporkan per item: yang gagal tetap di antrean client untuk
 * diperbaiki, yang berhasil sudah masuk ledger.
 */
export async function bulkCreateTransactions(inputs: unknown) {
  const parsed = bulkCreateInputSchema.safeParse(inputs);
  if (!parsed.success) {
    return {
      success: false as const,
      created: 0,
      results: [] as BulkCreateResultItem[],
      error: "invalid_input",
    };
  }

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return {
      success: false as const,
      created: 0,
      results: [] as BulkCreateResultItem[],
      error: "Unauthorized",
    };
  }

  const results: BulkCreateResultItem[] = [];
  let created = 0;
  for (let i = 0; i < parsed.data.length; i++) {
    const input = parsed.data[i];
    const res = await createTransaction({
      ...input,
      items: input.items?.map((it) => ({
        name: it.name,
        quantity: it.quantity ?? "1",
        price: it.price ?? "",
        ...(it.subtotal ? { subtotal: it.subtotal } : {}),
        ...(it.shareCount ? { shareCount: it.shareCount } : {}),
        ...(it.mySubtotal ? { mySubtotal: it.mySubtotal } : {}),
      })),
    });
    if (res.error) {
      results.push({ index: i, error: res.error });
    } else {
      created += 1;
      results.push({ index: i, success: true });
    }
  }

  if (created > 0) revalidateLedgerViews();
  return { success: true as const, created, results };
}
