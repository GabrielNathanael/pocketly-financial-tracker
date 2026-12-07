import {
  Coins,
  DollarSign,
  Landmark,
  TrendingUp,
  type LucideIcon,
} from "lucide-react";
import type { Language } from "@/lib/i18n/translations";
import { formatCurrency } from "@/lib/utils/currency";

export const DEMO_CURRENCIES = ["IDR", "USD", "SGD"] as const;

export type DemoCurrency = (typeof DEMO_CURRENCIES)[number];

export interface DemoWallet {
  name: string;
  type: string;
  balance: string;
  icon: LucideIcon;
}

export interface DemoTransaction {
  title: string;
  category: string;
  account: string;
  amount: string;
  isIncome: boolean;
}

// Real native balances (NO messy converted parentheses)
export function getNativeWallets(language: Language): DemoWallet[] {
  return [
    {
      name: "BCA Utama",
      type: language === "id" ? "Rekening Bank" : "Bank Account",
      balance: formatCurrency(22500000, "IDR"),
      icon: Landmark,
    },
    {
      name: "Wise USD Vault",
      type: language === "id" ? "Valas USD" : "USD Vault",
      balance: formatCurrency(1250, "USD"),
      icon: DollarSign,
    },
    {
      name: "DBS Singapore",
      type: language === "id" ? "Valas SGD" : "SGD Account",
      balance: formatCurrency(1450, "SGD"),
      icon: Coins,
    },
    {
      name: "RDN Mandiri",
      type: language === "id" ? "Investasi Saham" : "Stock Brokerage",
      balance: formatCurrency(15600000, "IDR"),
      icon: TrendingUp,
    },
  ];
}

// Totals dynamically converted by selected base currency
export const MOCK_TOTALS: Record<
  DemoCurrency,
  { total: number; income: number; expense: number; approx: string | null }
> = {
  IDR: { total: 54300000, income: 15000000, expense: 6200000, approx: null },
  USD: {
    total: 3351.85,
    income: 925.92,
    expense: 382.71,
    approx: `≈ ${formatCurrency(54300000, "IDR")}`,
  },
  SGD: {
    total: 4583.42,
    income: 1266.12,
    expense: 523.33,
    approx: `≈ ${formatCurrency(54300000, "IDR")}`,
  },
};

export const DEMO_TRANSACTIONS: DemoTransaction[] = [
  {
    title: "Gaji Bulanan & Bonus",
    category: "Gaji Pokok",
    account: "BCA Utama",
    amount: `+${formatCurrency(15000000, "IDR")}`,
    isIncome: true,
  },
  {
    title: "Developer SaaS Tools",
    category: "Langganan & Digital",
    account: "Wise USD Vault",
    amount: `-${formatCurrency(40, "USD")}`,
    isIncome: false,
  },
  {
    title: "Belanja Supermarket",
    category: "Belanja & Kebutuhan",
    account: "BCA Utama",
    amount: `-${formatCurrency(322000, "IDR")}`,
    isIncome: false,
  },
];
