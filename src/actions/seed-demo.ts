"use server";

/**
 * Demo account seeder/reset.
 *
 * This is intentionally restricted to the public demo account
 * (demo@pocketly.app). It wipes user-owned data and reseeds a realistic
 * multi-feature dataset so the demo can be restarted from settings.
 */

import { revalidatePath } from "next/cache";
import { seedUserDefaultCategories } from "@/actions/categories";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type { Database } from "@/types/database";

const DEMO_EMAIL = "demo@pocketly.app";

type ActionResult = { success: boolean; error?: string };

function isDemoEmail(email?: string | null) {
  return (email || "").toLowerCase() === DEMO_EMAIL;
}

function revalidateDemoPaths() {
  revalidatePath("/");
  revalidatePath("/dashboard");
  revalidatePath("/transactions");
  revalidatePath("/accounts");
  revalidatePath("/budget");
  revalidatePath("/debts");
  revalidatePath("/recurring");
  revalidatePath("/goals");
  revalidatePath("/investments");
  revalidatePath("/reports");
  revalidatePath("/audit-log");
  revalidatePath("/net-worth");
  revalidatePath("/settings");
  revalidatePath("/split-bill");
}

async function getDemoUser() {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return { supabase, user: null, error: "Unauthorized" as const };
  if (!isDemoEmail(user.email)) {
    return {
      supabase,
      user: null,
      error: "Demo reset is only available for the demo account." as const,
    };
  }

  return { supabase, user, error: null };
}

async function del(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  table: string,
  column: string,
  value: string | string[],
) {
  const query = supabase.from(table).delete();
  const { error } =
    Array.isArray(value) ? await query.in(column, value) : await query.eq(column, value);
  if (error) throw error;
}

async function wipeDemoData(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  userId: string,
) {
  // Remove split-bill storage objects before DB rows are removed.
  const { data: splitImages } = await supabase
    .from("split_bill_images")
    .select("storage_path")
    .eq("user_id", userId);

  const storagePaths = (splitImages || [])
    .map((row: { storage_path?: string | null }) => row.storage_path)
    .filter((p): p is string => typeof p === "string" && p.length > 0);
  if (storagePaths.length > 0) {
    await supabase.storage.from("split-bill-images").remove(storagePaths);
  }

  const { data: splitBills } = await supabase
    .from("split_bills")
    .select("id")
    .eq("user_id", userId);
  const splitBillIds = (splitBills || []).map((r: { id: string }) => r.id);
  if (splitBillIds.length > 0) {
    await del(supabase, "split_bill_item_assignments", "split_bill_id", splitBillIds);
    await del(supabase, "split_bill_item_share_participants", "split_bill_id", splitBillIds);
    await del(supabase, "split_bill_items", "split_bill_id", splitBillIds);
    await del(supabase, "split_bill_charges", "split_bill_id", splitBillIds);
    await del(supabase, "split_bill_images", "split_bill_id", splitBillIds);
    await del(supabase, "split_bill_participants", "split_bill_id", splitBillIds);
  }
  await del(supabase, "split_bills", "user_id", userId);
  await del(supabase, "split_bill_contacts", "user_id", userId);

  await del(supabase, "stock_trades", "user_id", userId);
  await del(supabase, "stock_holdings", "user_id", userId);
  await del(supabase, "crypto_trades", "user_id", userId);
  await del(supabase, "crypto_holdings", "user_id", userId);
  await del(supabase, "etf_trades", "user_id", userId);
  await del(supabase, "etf_holdings", "user_id", userId);

  await del(supabase, "savings_goal_deposits", "user_id", userId);
  await del(supabase, "savings_goals", "user_id", userId);
  await del(supabase, "recurring_transactions", "user_id", userId);
  await del(supabase, "pinned_templates", "user_id", userId);
  await del(supabase, "tag_rules", "user_id", userId);

  const { data: userDebts } = await supabase.from("debts").select("id").eq("user_id", userId);
  const debtIds = (userDebts || []).map((d: { id: string }) => d.id);
  if (debtIds.length > 0) await del(supabase, "debt_payment_allocations", "debt_id", debtIds);
  if (debtIds.length > 0) await del(supabase, "debt_installments", "debt_id", debtIds);
  if (debtIds.length > 0) await del(supabase, "debt_payments", "debt_id", debtIds);
  await del(supabase, "debts", "user_id", userId);

  await del(supabase, "transfers", "user_id", userId);
  await del(supabase, "transactions", "user_id", userId);
  await del(supabase, "budgets", "user_id", userId);

  await del(supabase, "account_balance_events", "user_id", userId); // cascades from accounts; explicit for clarity
  await del(supabase, "accounts", "user_id", userId);
  await del(supabase, "categories", "user_id", userId);

  await del(supabase, "net_worth_snapshots", "user_id", userId);
  // Pocky AI chat (migration 066): messages cascade from conversations, but
  // every table is anchored to auth.users (not accounts), so reset must wipe
  // them explicitly. Messages first, then the parents.
  await del(supabase, "pocky_messages", "user_id", userId);
  await del(supabase, "pocky_conversations", "user_id", userId);
  await del(supabase, "pocky_memories", "user_id", userId);
  await del(supabase, "pocky_usage", "user_id", userId);
  await del(supabase, "audit_logs", "user_id", userId);
}

export async function clearUserData(): Promise<ActionResult> {
  const { supabase, user, error } = await getDemoUser();
  if (error || !user) return { success: false, error: error || "Unauthorized" };

  try {
    await wipeDemoData(supabase, user.id);
    revalidateDemoPaths();
    return { success: true };
  } catch (err) {
    return { success: false, error: (err as Error).message };
  }
}

export async function seedDemoData(): Promise<ActionResult> {
  const { supabase, user, error } = await getDemoUser();
  if (error || !user) return { success: false, error: error || "Unauthorized" };

  try {
    await wipeDemoData(supabase, user.id);

    // Ensure default categories exist after wipe.
    await seedUserDefaultCategories();

    const { data: categories } = await supabase
      .from("categories")
      .select("*")
      .eq("user_id", user.id);

    const categoryLookup: Record<string, string> = {
      Salary: "Salary",
      Gaji: "Salary",
      "Gaji Pokok": "Salary",
      "Freelance & Side Gig": "Freelance & Side Gig",
      "Freelance & Proyek": "Freelance & Side Gig",
      Freelance: "Freelance & Side Gig",
      "Business & Sales": "Business & Sales",
      Bisnis: "Business & Sales",
      "Investments & Dividends": "Investments & Dividends",
      "Investasi & Dividen": "Investments & Dividends",
      "Bunga Bank": "Bunga Bank",
      Reimbursement: "Reimbursement",
      "Gifts & Grants": "Gifts & Grants",
      Hadiah: "Gifts & Grants",
      "Other Income": "Other Income",
      "Pemasukan Lainnya": "Other Income",
      "Food & Drinks": "Food & Drinks",
      "Makanan & Minuman": "Food & Drinks",
      Makanan: "Food & Drinks",
      Groceries: "Groceries",
      "Belanja & Kebutuhan": "Groceries",
      "Belanja Bulanan": "Groceries",
      Transportation: "Transportation",
      "Transportasi & Bensin": "Transportation",
      Transportasi: "Transportation",
      Shopping: "Shopping",
      Belanja: "Shopping",
      "Bills & Utilities": "Bills & Utilities",
      "Tagihan & Utilitas": "Bills & Utilities",
      Tagihan: "Bills & Utilities",
      Housing: "Housing",
      "Tempat Tinggal": "Housing",
      Entertainment: "Entertainment",
      "Hiburan & Rekreasi": "Entertainment",
      Hiburan: "Entertainment",
      "Langganan & Digital": "Entertainment",
      Game: "Game",
      Travel: "Travel",
      Liburan: "Travel",
      "Health & Medical": "Health & Medical",
      "Kesehatan & Medis": "Health & Medical",
      Education: "Education",
      Pendidikan: "Education",
      "Personal Care": "Personal Care",
      "Perawatan Diri": "Personal Care",
      Giving: "Giving",
      "Donasi & Amal": "Giving",
      "Transfer Fee": "Transfer Fee",
      Investment: "Investment",
      Investasi: "Investment",
      "Loan & Debt": "Loan & Debt",
      "Pinjaman & Utang": "Loan & Debt",
      Savings: "Savings",
      Tabungan: "Savings",
      "Family & Kids": "Family & Kids",
      "Other Expense": "Other Expense",
      "Pengeluaran Lainnya": "Other Expense",
    };

    const getCat = (name: string, type: "income" | "expense" = "expense") => {
      const canonical = categoryLookup[name] || name;
      const found =
        (categories || []).find(
          (c: { name?: string; type?: string }) =>
            (c.name || "").toLowerCase() === canonical.toLowerCase() &&
            c.type === type,
        ) ||
        (categories || []).find(
          (c: { name?: string; type?: string }) =>
            (c.name || "").toLowerCase() === canonical.toLowerCase(),
        ) ||
        (categories || []).find(
          (c: { name?: string; type?: string }) =>
            c.type === type && c.name !== "Discrepancy",
        ) ||
        categories?.[0];
      return found?.id || "";
    };

    const demoAccounts: Database["public"]["Tables"]["accounts"]["Insert"][] = [
      {
        name: "BCA Utama",
        type: "bank",
        currency: "IDR",
        initial_balance: 52000000,
        current_balance: 52000000,
        icon: "Landmark",
        is_active: true,
        user_id: user.id,
      },
      {
        name: "Mandiri Bisnis",
        type: "bank",
        currency: "IDR",
        initial_balance: 35000000,
        current_balance: 35000000,
        icon: "Building",
        is_active: true,
        user_id: user.id,
      },
      {
        name: "Dompet Fisik Tunai",
        type: "cash",
        currency: "IDR",
        initial_balance: 1250000,
        current_balance: 1250000,
        icon: "Wallet",
        is_active: true,
        user_id: user.id,
      },
      {
        name: "Gopay / E-Wallet",
        type: "ewallet",
        currency: "IDR",
        initial_balance: 950000,
        current_balance: 950000,
        icon: "Smartphone",
        is_active: true,
        user_id: user.id,
      },
      {
        name: "DBS Singapore (SGD)",
        type: "bank",
        currency: "SGD",
        initial_balance: 1200,
        current_balance: 1200,
        icon: "Coins",
        is_active: true,
        user_id: user.id,
      },
      {
        name: "Wise USD Vault",
        type: "bank",
        currency: "USD",
        initial_balance: 1250,
        current_balance: 1250,
        icon: "DollarSign",
        is_active: true,
        user_id: user.id,
      },
      {
        name: "RDN Mandiri Sekuritas",
        type: "investment",
        currency: "IDR",
        initial_balance: 25000000,
        current_balance: 25000000,
        icon: "TrendingUp",
        is_active: true,
        user_id: user.id,
      },
      {
        name: "Binance Crypto",
        type: "investment",
        currency: "USD",
        initial_balance: 2000,
        current_balance: 2000,
        icon: "Bitcoin",
        is_active: true,
        user_id: user.id,
      },
    ];

    const { data: createdAccounts, error: accErr } = await supabase
      .from("accounts")
      .insert(demoAccounts)
      .select();

    if (accErr || !createdAccounts) {
      return { success: false, error: accErr?.message || "Gagal membuat akun demo" };
    }

    const bcaAcc = createdAccounts.find((a: { name: string }) => a.name === "BCA Utama") || createdAccounts[0];
    const mandiriAcc = createdAccounts.find((a: { name: string }) => a.name === "Mandiri Bisnis") || createdAccounts[1];
    const cashAcc = createdAccounts.find((a: { name: string }) => a.name === "Dompet Fisik Tunai") || createdAccounts[2];
    const gopayAcc = createdAccounts.find((a: { name: string }) => a.name === "Gopay / E-Wallet") || createdAccounts[3];
    const dbsAcc = createdAccounts.find((a: { name: string }) => a.name === "DBS Singapore (SGD)") || createdAccounts[4];
    const wiseAcc = createdAccounts.find((a: { name: string }) => a.name === "Wise USD Vault") || createdAccounts[5];
    const rdnAcc = createdAccounts.find((a: { name: string }) => a.name === "RDN Mandiri Sekuritas") || createdAccounts[6];
    const binanceAcc = createdAccounts.find((a: { name: string }) => a.name === "Binance Crypto") || createdAccounts[7] || rdnAcc;

    const now = new Date();
    const yyyy = now.getFullYear();
    const mm = String(now.getMonth() + 1).padStart(2, "0");
    const d = (dayOffset: number) => new Date(now.getTime() - dayOffset * 86400000).toISOString();
    const dDate = (dayOffset: number) => new Date(now.getTime() - dayOffset * 86400000).toISOString().split("T")[0];
    const futureDate = (dayOffset: number) => new Date(now.getTime() + dayOffset * 86400000).toISOString().split("T")[0];

    const demoTransactions: Database["public"]["Tables"]["transactions"]["Insert"][] = [
      {
        user_id: user.id,
        account_id: bcaAcc.id,
        category_id: getCat("Gaji Pokok", "income"),
        type: "income",
        amount: 22500000,
        currency: "IDR",
        description: "Gaji Bulanan & Tunjangan [Memo: Transfer payroll dari PT Teknologi Nusantara]",
        tags: ["payroll", "gajian"],
        transaction_date: d(1),
      },
      {
        user_id: user.id,
        account_id: mandiriAcc.id,
        category_id: getCat("Freelance & Proyek", "income"),
        type: "income",
        amount: 7500000,
        currency: "IDR",
        description: "Pelunasan Project UI/UX Redesign [Memo: Klien Startup E-Commerce]",
        tags: ["freelance", "client-sg", "proyek-a"],
        transaction_date: d(3),
      },
      {
        user_id: user.id,
        account_id: wiseAcc.id,
        category_id: getCat("Freelance & Proyek", "income"),
        type: "income",
        amount: 600,
        currency: "USD",
        description: "Monthly Retainer Overseas Client [Memo: Remote consulting retainer]",
        tags: ["freelance", "usd-income"],
        transaction_date: d(5),
      },
      {
        user_id: user.id,
        account_id: bcaAcc.id,
        category_id: getCat("Belanja & Kebutuhan"),
        type: "expense",
        amount: 322000,
        currency: "IDR",
        description:
          "Belanja Bulanan Supermarket [Memo: Stok bahan dapur & cemilan] [Items: Beras Premium 5kg (Rp 75.000), Daging Sapi Slice (Rp 120.000), Minyak Goreng 2L (Rp 35.000), Susu UHT 1L (Rp 22.000), Buah Apel Fuji (Rp 45.000), Telur Ayam 1kg (Rp 25.000)]",
        tags: ["kebutuhan-rumah", "groceries"],
        transaction_date: d(0),
      },
      {
        user_id: user.id,
        account_id: cashAcc.id,
        category_id: getCat("Makanan & Minuman"),
        type: "expense",
        amount: 85000,
        currency: "IDR",
        description:
          "Makan Siang Bareng Tim Kantor [Memo: Makan siang di Resto Padang] [Items: Nasi Ayam Pop (Rp 28.000), Rendang Daging (Rp 30.000), Jus Alpukat (Rp 15.000), Es Teh Manis (Rp 12.000)]",
        tags: ["kuliner", "lunch"],
        transaction_date: d(0),
      },
      {
        user_id: user.id,
        account_id: gopayAcc.id,
        category_id: getCat("Makanan & Minuman"),
        type: "expense",
        amount: 48000,
        currency: "IDR",
        description: "Kopi Pagi & Snack [Items: Iced Latte Oatmilk (Rp 32.000), Butter Croissant (Rp 16.000)]",
        tags: ["kuliner", "coffee"],
        transaction_date: d(1),
      },
      {
        user_id: user.id,
        account_id: bcaAcc.id,
        category_id: getCat("Transportasi & Bensin"),
        type: "expense",
        amount: 250000,
        currency: "IDR",
        description: "Isi Bensin Pertamax Full Tank [Memo: SPBU Pertamina Dago]",
        tags: ["transport", "bensin"],
        transaction_date: d(2),
      },
      {
        user_id: user.id,
        account_id: bcaAcc.id,
        category_id: getCat("Tagihan & Utilitas"),
        type: "expense",
        amount: 485000,
        currency: "IDR",
        description:
          "Tagihan Listrik PLN & Internet [Items: Token Listrik Rumah (Rp 250.000), Tagihan Indihome 50Mbps (Rp 235.000)]",
        tags: ["tagihan", "utilitas"],
        transaction_date: d(4),
      },
      {
        user_id: user.id,
        account_id: gopayAcc.id,
        category_id: getCat("Langganan & Digital"),
        type: "expense",
        amount: 186000,
        currency: "IDR",
        description: "Langganan Hiburan Digital [Items: Netflix Premium 4K (Rp 186.000)]",
        tags: ["langganan", "streaming"],
        transaction_date: d(6),
      },
      {
        user_id: user.id,
        account_id: bcaAcc.id,
        category_id: getCat("Investasi & Dividen"),
        type: "expense",
        amount: 2500000,
        currency: "IDR",
        description: "Autodebit Reksadana Saham & SBN [Memo: Alokasi investasi bulanan rutin]",
        tags: ["investasi-rutin", "dana-darurat"],
        transaction_date: d(7),
      },
      {
        user_id: user.id,
        account_id: cashAcc.id,
        category_id: getCat("Kesehatan & Medis"),
        type: "expense",
        amount: 145000,
        currency: "IDR",
        description: "Apotek & Vitamin [Items: Multivitamin Komplit (Rp 95.000), Masker Medis Box (Rp 50.000)]",
        tags: ["health-wellness"],
        transaction_date: d(9),
      },
      {
        user_id: user.id,
        account_id: bcaAcc.id,
        category_id: getCat("Hiburan & Rekreasi"),
        type: "expense",
        amount: 1250000,
        currency: "IDR",
        description:
          "Tiket Pesawat & Penginapan Liburan [Memo: Liburan akhir pekan di Bali] [Items: Tiket Pesawat Return (Rp 850.000), Hotel 2 Malam (Rp 400.000)]",
        tags: ["liburan", "bali", "weekend"],
        transaction_date: d(12),
      },
      {
        user_id: user.id,
        account_id: mandiriAcc.id,
        category_id: getCat("Belanja & Kebutuhan"),
        type: "expense",
        amount: 1850000,
        currency: "IDR",
        description:
          "Upgrade Setup Meja Kerja [Items: Monitor Arm Dual (Rp 650.000), Mechanical Keyboard Wireless (Rp 1.200.000)]",
        tags: ["gadget", "setup-desk", "proyek-a"],
        transaction_date: d(14),
      },
      {
        user_id: user.id,
        account_id: dbsAcc.id,
        category_id: getCat("Transportasi & Bensin"),
        type: "expense",
        amount: 45,
        currency: "SGD",
        description: "MRT & Bus Transit Singapore [Memo: EZ-Link Card Monthly Reload]",
        tags: ["transit-sg"],
        transaction_date: d(2),
      },
      {
        user_id: user.id,
        account_id: dbsAcc.id,
        category_id: getCat("Makanan & Minuman"),
        type: "expense",
        amount: 32.5,
        currency: "SGD",
        description:
          "Dinner at Hawker Center [Items: Hainanese Chicken Rice (S$ 8.50), Chili Crab Pau (S$ 18.00), Sugarcane Juice (S$ 6.00)]",
        tags: ["kuliner", "singapore"],
        transaction_date: d(4),
      },
      {
        user_id: user.id,
        account_id: wiseAcc.id,
        category_id: getCat("Langganan & Digital"),
        type: "expense",
        amount: 40,
        currency: "USD",
        description:
          "Developer SaaS Tools [Items: GitHub Copilot Subscription ($10.00), ChatGPT Plus ($20.00), Figma Pro ($10.00)]",
        tags: ["saas", "developer-tools"],
        transaction_date: d(3),
      },
    ];

    const { error: txErr } = await supabase.from("transactions").insert(demoTransactions);
    if (txErr) return { success: false, error: txErr.message };

    const demoTransfers: Database["public"]["Tables"]["transfers"]["Insert"][] = [
      {
        user_id: user.id,
        from_account_id: bcaAcc.id,
        to_account_id: dbsAcc.id,
        amount: 5925000,
        from_currency: "IDR",
        to_currency: "SGD",
        exchange_rate_used: 0.000084388,
        description: "[Tukar Valas: 1 IDR = 0.00008439 SGD | Terima: S$ 500.00]",
        transfer_date: d(6),
      },
      {
        user_id: user.id,
        from_account_id: wiseAcc.id,
        to_account_id: bcaAcc.id,
        amount: 250,
        from_currency: "USD",
        to_currency: "IDR",
        exchange_rate_used: 16200,
        description: "[Tukar Valas: 1 USD = 16.200 IDR | Terima: Rp 4.050.000]",
        transfer_date: d(8),
      },
      {
        user_id: user.id,
        from_account_id: bcaAcc.id,
        to_account_id: gopayAcc.id,
        amount: 500000,
        from_currency: "IDR",
        to_currency: "IDR",
        exchange_rate_used: 1,
        description: "Top Up Saldo E-Wallet via BCA Mobile",
        transfer_date: d(2),
      },
    ];

    const { error: trErr } = await supabase.from("transfers").insert(demoTransfers);
    if (trErr) return { success: false, error: trErr.message };

    const currentPeriodStr = `${yyyy}-${mm}-01`;
    const demoBudgets: Database["public"]["Tables"]["budgets"]["Insert"][] = [
      { user_id: user.id, category_id: getCat("Makanan & Minuman"), amount: 2500000, period_start_date: currentPeriodStr },
      { user_id: user.id, category_id: getCat("Belanja & Kebutuhan"), amount: 2000000, period_start_date: currentPeriodStr },
      { user_id: user.id, category_id: getCat("Transportasi & Bensin"), amount: 1200000, period_start_date: currentPeriodStr },
      { user_id: user.id, category_id: getCat("Tagihan & Utilitas"), amount: 1000000, period_start_date: currentPeriodStr },
      { user_id: user.id, category_id: getCat("Langganan & Digital"), amount: 500000, period_start_date: currentPeriodStr },
    ];
    await supabase.from("budgets").upsert(demoBudgets, {
      onConflict: "user_id,category_id,currency,period_start_date",
    });

    const demoDebts: Database["public"]["Tables"]["debts"]["Insert"][] = [
      {
        user_id: user.id,
        counterparty_name: "Koperasi Kantor (Cicilan Laptop MacBook)",
        type: "debt",
        initial_amount: 12000000,
        remaining_amount: 6000000,
        currency: "IDR",
        status: "active",
        due_date: futureDate(12),
        notes: "Cicilan 6x @ Rp 2.000.000 per bulan",
      },
      {
        user_id: user.id,
        counterparty_name: "Dimas (Talangan Tiket Konser & Hotel)",
        type: "receivable",
        initial_amount: 2500000,
        remaining_amount: 1000000,
        currency: "IDR",
        status: "active",
        due_date: futureDate(5),
        notes: "Janji cicil 2x saat tanggal gajian",
      },
      {
        user_id: user.id,
        counterparty_name: "Alex Tan (SG Project Downpayment)",
        type: "receivable",
        initial_amount: 800,
        remaining_amount: 400,
        currency: "SGD",
        status: "active",
        due_date: futureDate(18),
        notes: "Remaining 50% milestone payment for web app design",
      },
    ];
    const { data: createdDebts } = await supabase.from("debts").insert(demoDebts).select();
    if (createdDebts && createdDebts.length > 0) {
      const demoPayments: Database["public"]["Tables"]["debt_payments"]["Insert"][] = [
        { debt_id: createdDebts[0].id, amount: 3000000, payment_date: d(20) },
        { debt_id: createdDebts[0].id, amount: 3000000, payment_date: d(5) },
        { debt_id: createdDebts[1].id, amount: 1500000, payment_date: d(10) },
        { debt_id: createdDebts[2].id, amount: 400, payment_date: d(12) },
      ];
      const { data: createdPayments } = await supabase.from("debt_payments").insert(demoPayments).select();

      // One schedule row per demo debt + principal allocations for its payments
      // (remaining_amount above already reflects these payments).
      const installmentRows = createdDebts.map((debtRow) => ({
        debt_id: debtRow.id,
        user_id: user.id,
        sequence: 1,
        due_date: debtRow.due_date ?? d(30),
        principal_amount: Number(debtRow.initial_amount),
        paid_principal_amount: Math.max(0, Number(debtRow.initial_amount) - Number(debtRow.remaining_amount)),
        currency: debtRow.currency,
      }));
      const { data: createdInstallments } = await supabase
        .from("debt_installments")
        .insert(installmentRows)
        .select();
      if (createdInstallments && createdPayments) {
        const instByDebt = new Map(createdInstallments.map((i) => [i.debt_id, i]));
        const allocRows = createdPayments.flatMap((p) => {
          const inst = instByDebt.get(p.debt_id);
          if (!inst) return [];
          const paidBefore = createdPayments
            .filter((x) => x.debt_id === p.debt_id && x.id !== p.id)
            .reduce((s, x) => s + Number(x.amount), 0);
          const principal = Math.max(0, Math.min(Number(p.amount), Number(inst.principal_amount) - paidBefore));
          return principal > 0
            ? [{ payment_id: p.id, installment_id: inst.id, debt_id: p.debt_id, user_id: user.id, principal_amount: principal }]
            : [];
        });
        if (allocRows.length > 0) await supabase.from("debt_payment_allocations").insert(allocRows);
      }
    }

    const demoRecurring: Database["public"]["Tables"]["recurring_transactions"]["Insert"][] = [
      {
        user_id: user.id, name: "Indihome Fiber 100Mbps", type: "expense", amount: 375000, currency: "IDR",
        account_id: bcaAcc.id, category_id: getCat("Tagihan & Utilitas"), frequency: "monthly", interval_count: 1,
        start_date: dDate(60), next_due_date: futureDate(3), is_active: true, auto_process: false,
        notes: "Paket Internet Rumah Kecepatan Tinggi",
      },
      {
        user_id: user.id, name: "Netflix Premium 4K UHD", type: "expense", amount: 186000, currency: "IDR",
        account_id: gopayAcc.id, category_id: getCat("Langganan & Digital"), frequency: "monthly", interval_count: 1,
        start_date: dDate(90), next_due_date: futureDate(5), is_active: true, auto_process: true,
        notes: "Langganan Streaming Keluarga",
      },
      {
        user_id: user.id, name: "Spotify Family Plan", type: "expense", amount: 86900, currency: "IDR",
        account_id: bcaAcc.id, category_id: getCat("Langganan & Digital"), frequency: "monthly", interval_count: 1,
        start_date: dDate(120), next_due_date: futureDate(11), is_active: true, auto_process: true,
        notes: "Streaming Musik Tanpa Iklan",
      },
      {
        user_id: user.id, name: "Fitness First Gym Membership", type: "expense", amount: 750000, currency: "IDR",
        account_id: bcaAcc.id, category_id: getCat("Kesehatan & Medis"), frequency: "monthly", interval_count: 1,
        start_date: dDate(45), next_due_date: futureDate(16), is_active: true, auto_process: false,
        notes: "Keanggotaan Gym Bulanan",
      },
      {
        user_id: user.id, name: "GitHub Copilot & Figma Pro", type: "expense", amount: 30, currency: "USD",
        account_id: wiseAcc.id, category_id: getCat("Langganan & Digital"), frequency: "monthly", interval_count: 1,
        start_date: dDate(30), next_due_date: futureDate(7), is_active: true, auto_process: true,
        notes: "Langganan Tool Developer",
      },
    ];
    await supabase.from("recurring_transactions").insert(demoRecurring);

    const demoGoals: Database["public"]["Tables"]["savings_goals"]["Insert"][] = [
      {
        user_id: user.id, name: "Dana Darurat 6 Bulan", target_amount: 30000000, current_amount: 18500000, currency: "IDR",
        target_date: futureDate(120), category_id: null, icon: "ShieldCheck", status: "in_progress",
        notes: "Target cadangan biaya hidup 6 bulan ke depan",
      },
      {
        user_id: user.id, name: "MacBook Pro M3 Max Workstation", target_amount: 36000000, current_amount: 24000000, currency: "IDR",
        target_date: futureDate(45), category_id: null, icon: "Laptop", status: "in_progress",
        notes: "Upgrade perangkat kerja untuk editing video & software development",
      },
      {
        user_id: user.id, name: "Liburan Musim Semi Jepang", target_amount: 22000000, current_amount: 22000000, currency: "IDR",
        target_date: futureDate(15), category_id: null, icon: "Plane", status: "completed",
        notes: "Tabungan tiket & akomodasi liburan Tokyo-Kyoto",
      },
      {
        user_id: user.id, name: "Upgrade Kamera Sony A7 IV", target_amount: 28000000, current_amount: 7000000, currency: "IDR",
        target_date: futureDate(210), category_id: null, icon: "Camera", status: "paused",
        notes: "Ditunda sementara menunggu proyek baru",
      },
    ];
    const { data: createdGoals } = await supabase.from("savings_goals").insert(demoGoals).select();

    let demoDeposits: Database["public"]["Tables"]["savings_goal_deposits"]["Insert"][] = [];
    if (createdGoals && createdGoals.length > 0) {
      const emergencyGoal = createdGoals.find((g: { name: string }) => g.name === "Dana Darurat 6 Bulan") || createdGoals[0];
      const macbookGoal = createdGoals.find((g: { name: string }) => g.name === "MacBook Pro M3 Max Workstation") || createdGoals[1];
      const japanGoal = createdGoals.find((g: { name: string }) => g.name === "Liburan Musim Semi Jepang") || createdGoals[2];
      const cameraGoal = createdGoals.find((g: { name: string }) => g.name === "Upgrade Kamera Sony A7 IV") || createdGoals[3];

      demoDeposits = [
        { user_id: user.id, goal_id: emergencyGoal.id, account_id: bcaAcc.id, type: "deposit", amount: 10000000, currency: "IDR", deposit_date: dDate(25), notes: "Alokasi awal dana darurat dari bonus" },
        { user_id: user.id, goal_id: emergencyGoal.id, account_id: mandiriAcc.id, type: "deposit", amount: 5000000, currency: "IDR", deposit_date: dDate(15), notes: "Hasil freelance website" },
        { user_id: user.id, goal_id: emergencyGoal.id, account_id: bcaAcc.id, type: "deposit", amount: 3500000, currency: "IDR", deposit_date: dDate(5), notes: "Setoran rutin bulanan" },
        { user_id: user.id, goal_id: macbookGoal.id, account_id: mandiriAcc.id, type: "deposit", amount: 15000000, currency: "IDR", deposit_date: dDate(20), notes: "DP dari project overseas client" },
        { user_id: user.id, goal_id: macbookGoal.id, account_id: bcaAcc.id, type: "deposit", amount: 9000000, currency: "IDR", deposit_date: dDate(8), notes: "Alokasi tabungan bulanan" },
        { user_id: user.id, goal_id: japanGoal.id, account_id: bcaAcc.id, type: "deposit", amount: 10000000, currency: "IDR", deposit_date: dDate(35), notes: "Tabungan awal tiket pesawat" },
        { user_id: user.id, goal_id: japanGoal.id, account_id: bcaAcc.id, type: "deposit", amount: 7000000, currency: "IDR", deposit_date: dDate(22), notes: "Tabungan hotel & akomodasi" },
        { user_id: user.id, goal_id: japanGoal.id, account_id: mandiriAcc.id, type: "deposit", amount: 5000000, currency: "IDR", deposit_date: dDate(4), notes: "Pelunasan target liburan (100%)" },
        { user_id: user.id, goal_id: cameraGoal.id, account_id: bcaAcc.id, type: "deposit", amount: 7000000, currency: "IDR", deposit_date: dDate(18), notes: "Hasil penjualan lensa lama" },
      ];
      await supabase.from("savings_goal_deposits").insert(demoDeposits);
    }

    const demoHoldings: Database["public"]["Tables"]["stock_holdings"]["Insert"][] = [
      { user_id: user.id, account_id: rdnAcc.id, ticker: "BBCA", lots: 7, total_shares: 700, total_cost: 6500000, avg_buy_price: 9285, notes: "DCA Core Bluechip Banking" },
      { user_id: user.id, account_id: rdnAcc.id, ticker: "BBRI", lots: 8, total_shares: 800, total_cost: 3750000, avg_buy_price: 4687, notes: "Dividen Play 2026" },
    ];
    await supabase.from("stock_holdings").insert(demoHoldings);

    const demoTrades: Database["public"]["Tables"]["stock_trades"]["Insert"][] = [
      { user_id: user.id, account_id: rdnAcc.id, ticker: "BBCA", type: "buy", lots: 7, shares: 700, price_per_share: 9285, net_amount: 6500000, notes: "Beli BBCA 6.500.000 (bersih + fee broker)", trade_date: dDate(12) },
      { user_id: user.id, account_id: rdnAcc.id, ticker: "BBRI", type: "buy", lots: 8, shares: 800, price_per_share: 4687, net_amount: 3750000, notes: "Beli BBRI 3.750.000 (bersih + fee broker)", trade_date: dDate(8) },
      { user_id: user.id, account_id: rdnAcc.id, ticker: "TLKM", type: "buy", lots: 8, shares: 800, price_per_share: 3125, net_amount: 2500000, notes: "Beli swing entry (bersih + fee broker)", trade_date: dDate(20) },
      { user_id: user.id, account_id: rdnAcc.id, ticker: "TLKM", type: "sell", lots: 8, shares: 800, price_per_share: 3562, net_amount: 2850000, realized_pnl: 350000, notes: "Take profit +14.0% Cuan (bersih setelah fee broker)", trade_date: dDate(3) },
    ];
    await supabase.from("stock_trades").insert(demoTrades);

    // Reconcile final balances to a deterministic state, accounting for DB triggers
    // and stock trade cash flows (stock trades are not balance-triggered).
    for (const acc of createdAccounts) {
      let balance = Number(acc.initial_balance) || 0;

      for (const tx of demoTransactions) {
        if (tx.account_id !== acc.id) continue;
        balance += tx.type === "income" ? Number(tx.amount) : -Number(tx.amount);
      }

      for (const tr of demoTransfers) {
        if (tr.from_account_id === acc.id) balance -= Number(tr.amount);
        if (tr.to_account_id === acc.id) {
          if (tr.from_currency !== tr.to_currency && tr.exchange_rate_used) {
            balance += Number(tr.amount) * Number(tr.exchange_rate_used);
          } else {
            balance += Number(tr.amount);
          }
        }
      }

      for (const dep of demoDeposits) {
        if (dep.account_id !== acc.id) continue;
        balance += dep.type === "deposit" ? -Number(dep.amount) : Number(dep.amount);
      }

      for (const trade of demoTrades) {
        if (trade.account_id !== acc.id) continue;
        balance += trade.type === "sell" ? Number(trade.net_amount) : -Number(trade.net_amount);
      }

      await supabase.from("accounts").update({ current_balance: balance }).eq("id", acc.id).eq("user_id", user.id);
    }

    revalidateDemoPaths();
    return { success: true };
  } catch (err) {
    return { success: false, error: (err as Error).message };
  }
}
