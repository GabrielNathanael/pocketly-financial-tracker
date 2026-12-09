import { getLatestForexRatesMeta } from "@/actions/exchange-rate";
import { CurrencyConverterView } from "@/components/utilities/tools/currency-converter-view";

export const dynamic = "force-dynamic";

export default async function CurrencyConverterPage() {
  const meta = await getLatestForexRatesMeta(["IDR", "SGD"]);
  return <CurrencyConverterView rates={meta.rates} asOf={meta.asOf ?? meta.fetchedAt} />;
}
