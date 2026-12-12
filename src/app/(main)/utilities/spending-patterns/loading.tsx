import { ToolLoadingSkeleton } from "@/components/utilities/tool-skeletons";

export default function SpendingPatternsLoading() {
  return (
    <div className="animate-in fade-in-50 duration-150" aria-busy="true" aria-live="polite">
      <ToolLoadingSkeleton fields={1} heroMetric={false} metrics={3} metricsClass="grid grid-cols-1 sm:grid-cols-3 gap-3" extras={["chart"]} postExtras={["chart"]} />
    </div>
  );
}
