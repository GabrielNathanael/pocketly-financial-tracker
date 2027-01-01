import { ToolLoadingSkeleton } from "@/components/utilities/tool-skeletons";

export default function InflationCalculatorLoading() {
  return (
    <div aria-busy="true" aria-live="polite">
      <ToolLoadingSkeleton fields={4} heroMetric metrics={0} />
    </div>
  );
}
