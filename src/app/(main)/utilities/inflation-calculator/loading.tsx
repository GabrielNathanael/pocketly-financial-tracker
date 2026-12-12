import { ToolLoadingSkeleton } from "@/components/utilities/tool-skeletons";

export default function InflationCalculatorLoading() {
  return (
    <div className="animate-in fade-in-50 duration-150" aria-busy="true" aria-live="polite">
      <ToolLoadingSkeleton fields={4} heroMetric metrics={0} />
    </div>
  );
}
