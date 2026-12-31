import {
  ArrowLeftRight,
  Banknote,
  Briefcase,
  Building2,
  Calculator,
  CalendarClock,
  CalendarRange,
  Car,
  ChefHat,
  CreditCard,
  Gauge,
  Heart,
  HeartPulse,
  Home,
  Hourglass,
  Landmark,
  LifeBuoy,
  Percent,
  PieChart,
  PiggyBank,
  Repeat,
  Receipt,
  Replace,
  Scale,
  Scissors,
  ShieldCheck,
  ShoppingBasket,
  Tag,
  Tags,
  TrendingDown,
  TrendingUp,
  Wallet,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { utilities } from "@/lib/i18n/modules/utilities";

export type UtilityToolKey = keyof typeof utilities.id;

export type UtilityToolDef = {
  href: string;
  icon: LucideIcon;
  titleKey: UtilityToolKey;
  descKey: UtilityToolKey;
  /** Extra lowercase search synonyms (ID/EN) not present in title/description. */
  aliases?: string[];
};

export type UtilityToolGroup = {
  labelKey: UtilityToolKey;
  tools: UtilityToolDef[];
};

/**
 * Single source of truth for the 36 utility tools. The Utilities launcher and
 * the global command search both read this so a new tool is indexed everywhere
 * by adding one entry here.
 */
export const UTILITY_TOOL_GROUPS: UtilityToolGroup[] = [
  {
    labelKey: "toolsGroupAnalysis",
    tools: [
      { href: "/utilities/need-analysis", icon: ShoppingBasket, titleKey: "needTitle", descKey: "needCardDesc", aliases: ["butuh", "kebutuhan", "belanja kelompok", "need analysis"] },
      { href: "/utilities/purchase-interval", icon: Repeat, titleKey: "intervalTitle", descKey: "intervalCardDesc", aliases: ["siklus beli", "interval beli", "frekuensi beli", "purchase interval"] },
      { href: "/utilities/safe-to-spend", icon: ShieldCheck, titleKey: "safeToSpendTitle", descKey: "safeToSpendDesc", aliases: ["aman dipakai", "jatah aman", "safe to spend", "uang harian"] },
      { href: "/utilities/emergency-fund", icon: LifeBuoy, titleKey: "emergencyFundTitle", descKey: "emergencyFundDesc", aliases: ["dana darurat", "emergency fund", "dana talang"] },
      { href: "/utilities/price-tracker", icon: Tag, titleKey: "priceTrackerTitle", descKey: "priceTrackerDesc", aliases: ["pelacak harga", "harga barang", "price tracker"] },
      { href: "/utilities/micro-spending", icon: Receipt, titleKey: "microSpendingTitle", descKey: "microSpendingDesc", aliases: ["bocor kecil", "pengeluaran kecil", "micro spending", "jajan"] },
      { href: "/utilities/spending-patterns", icon: CalendarClock, titleKey: "spendingPatternsTitle", descKey: "spendingPatternsDesc", aliases: ["pola belanja", "waktu belanja", "hari jam belanja", "spending pattern"] },
      { href: "/utilities/cashflow-forecast", icon: TrendingUp, titleKey: "cashflowForecastTitle", descKey: "cashflowForecastDesc", aliases: ["arus kas", "prakiraan arus kas", "forecast", "cash flow", "proyeksi saldo"] },
      { href: "/utilities/payday-pattern", icon: Banknote, titleKey: "paydayTitle", descKey: "paydayDesc", aliases: ["pola gajian", "tanggal gajian", "payday", "gaji"] },
      { href: "/utilities/yearly-bills", icon: CalendarRange, titleKey: "yearlyBillsTitle", descKey: "yearlyBillsDesc", aliases: ["tagihan tahunan", "tagihan tahunan", "annual bills", "iuran tahunan"] },
      { href: "/utilities/fixed-cost-ratio", icon: Gauge, titleKey: "fixedCostRatioTitle", descKey: "fixedCostRatioDesc", aliases: ["rasio beban tetap", "fixed cost", "biaya tetap"] },
      { href: "/utilities/age-of-money", icon: Hourglass, titleKey: "ageOfMoneyTitle", descKey: "ageOfMoneyDesc", aliases: ["umur uang", "age of money", "lama uang mengendap"] },
      { href: "/utilities/budget-ratio", icon: PieChart, titleKey: "budgetRatioTitle", descKey: "budgetRatioDesc", aliases: ["50/30/20", "50 30 20", "anggaran", "budget ratio", "rasio anggaran"] },
      { href: "/utilities/spending-cut-simulator", icon: Scissors, titleKey: "spendingCutSimulatorTitle", descKey: "spendingCutSimulatorDesc", aliases: ["pangkas pengeluaran", "potong biaya", "hemat", "cut spending"] },
      { href: "/utilities/roundup-savings", icon: PiggyBank, titleKey: "roundupSavingsTitle", descKey: "roundupSavingsDesc", aliases: ["round up", "pembulatan", "menabung receh", "roundup"] },
    ],
  },
  {
    labelKey: "toolsGroupCalculators",
    tools: [
      { href: "/utilities/currency-converter", icon: ArrowLeftRight, titleKey: "currencyConverterTitle", descKey: "currencyConverterDesc", aliases: ["kurs", "konversi mata uang", "currency converter", "rupiah dollar"] },
      { href: "/utilities/discount-bill", icon: Receipt, titleKey: "discountBillTitle", descKey: "discountBillDesc", aliases: ["kalkulator diskon", "potongan harga", "discount", "patungan", "split bill"] },
      { href: "/utilities/percentage-calculator", icon: Percent, titleKey: "percentageCalculatorTitle", descKey: "percentageCalculatorDesc", aliases: ["persen", "percentage", "kalkulator persen"] },
      { href: "/utilities/unit-price-compare", icon: Scale, titleKey: "unitPriceCompareTitle", descKey: "unitPriceCompareDesc", aliases: ["harga satuan", "bandingkan harga", "unit price", "harga per unit"] },
      { href: "/utilities/salary-calculator", icon: Wallet, titleKey: "salaryCalculatorTitle", descKey: "salaryCalculatorDesc", aliases: ["gaji bersih", "take home pay", "pph21", "gaji", "salary"] },
      { href: "/utilities/freelance-rate", icon: Briefcase, titleKey: "freelanceRateTitle", descKey: "freelanceRateDesc", aliases: ["tarif freelance", "freelancer", "rate jasa", "tarif per jam"] },
      { href: "/utilities/umkm-tax", icon: Calculator, titleKey: "umkmTaxTitle", descKey: "umkmTaxDesc", aliases: ["pajak umkm", "pp 23", "0,5%", "pajak usaha", "umkm"] },
      { href: "/utilities/electricity-cost", icon: Zap, titleKey: "electricityCostTitle", descKey: "electricityCostDesc", aliases: ["listrik", "token listrik", "biaya listrik", "pln", "electricity"] },
      { href: "/utilities/hpp-calculator", icon: ChefHat, titleKey: "hppCalculatorTitle", descKey: "hppCalculatorDesc", aliases: ["hpp", "harga pokok penjualan", "margin", "harga jual", "kuliner"] },
    ],
  },
  {
    labelKey: "toolsGroupPlanners",
    tools: [
      { href: "/utilities/loan-simulator", icon: Landmark, titleKey: "loanSimulatorTitle", descKey: "loanSimulatorDesc", aliases: ["kpr", "kredit", "cicilan", "pinjaman", "loan", "amortisasi", "utang", "bunga"] },
      { href: "/utilities/investment-simulator", icon: TrendingUp, titleKey: "investmentSimulatorTitle", descKey: "investmentSimulatorDesc", aliases: ["simulasi investasi", "dca", "reksa dana", "saham", "return", "investasi"] },
      { href: "/utilities/inflation-calculator", icon: TrendingDown, titleKey: "inflationCalculatorTitle", descKey: "inflationCalculatorDesc", aliases: ["inflasi", "nilai uang", "inflation", "daya beli"] },
      { href: "/utilities/credit-card-minimum", icon: CreditCard, titleKey: "creditCardMinimumTitle", descKey: "creditCardMinimumDesc", aliases: ["kartu kredit", "minimum payment", "pembayaran minimum", "tagihan kartu", "bunga kartu"] },
      { href: "/utilities/rent-vs-buy", icon: Home, titleKey: "rentVsBuyTitle", descKey: "rentVsBuyDesc", aliases: ["sewa vs beli", "beli rumah", "kpr rumah", "rent vs buy"] },
      { href: "/utilities/rental-compare", icon: Building2, titleKey: "rentalCompareTitle", descKey: "rentalCompareDesc", aliases: ["banding sewa", "rental", "harga sewa"] },
      { href: "/utilities/vehicle-cost", icon: Car, titleKey: "vehicleCostTitle", descKey: "vehicleCostDesc", aliases: ["kendaraan", "mobil", "motor", "bensin", "biaya kendaraan", "vehicle"] },
      { href: "/utilities/retirement-calculator", icon: PiggyBank, titleKey: "retirementTitle", descKey: "retirementDesc", aliases: ["pensiun", "dana pensiun", "retirement", "hari tua"] },
      { href: "/utilities/wishlist", icon: Heart, titleKey: "wishlistTitle", descKey: "wishlistDesc", aliases: ["daftar keinginan", "wishlist", "barang impian", "target beli"] },
    ],
  },
  {
    labelKey: "toolsGroupDataHealth",
    tools: [
      { href: "/utilities/data-health", icon: HeartPulse, titleKey: "dataHealthTitle", descKey: "dataHealthDesc", aliases: ["kesehatan data", "rapikan data", "data hilang", "data health"] },
      { href: "/utilities/tag-candidates", icon: Tags, titleKey: "tagCandidatesTitle", descKey: "tagCandidatesDesc", aliases: ["kandidat tag", "tag otomatis", "auto tag", "saran tag"] },
      { href: "/utilities/text-merge", icon: Replace, titleKey: "textMergeTitle", descKey: "textMergeDesc", aliases: ["satukan nama item", "gabung teks", "merge teks", "nama dobel", "text merge"] },
    ],
  },
];

export const ALL_UTILITY_TOOLS: UtilityToolDef[] = UTILITY_TOOL_GROUPS.flatMap(
  (group) => group.tools,
);
