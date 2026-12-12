import { ToolLoadingSkeleton } from "@/components/utilities/tool-skeletons";

export default function FixedCostRatioLoading() {
  return (
    <div className="animate-in fade-in-50 duration-150" aria-busy="true" aria-live="polite">
      <ToolLoadingSkeleton fields={2} heroMetric metrics={4} metricsClass="grid grid-cols-2 gap-2" postExtras={["list"]} />
    </div>
  );
}
