import { ToolLoadingSkeleton } from "@/components/utilities/tool-skeletons";

export default function CurrencyConverterLoading() {
  return (
    <div aria-busy="true" aria-live="polite">
      <ToolLoadingSkeleton fields={3} heroMetric metrics={0} headerAction />
    </div>
  );
}
