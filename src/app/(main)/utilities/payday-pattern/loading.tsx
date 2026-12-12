import { ToolLoadingSkeleton } from "@/components/utilities/tool-skeletons";

export default function PaydayPatternLoading() {
  return (
    <div className="animate-in fade-in-50 duration-150" aria-busy="true" aria-live="polite">
      <ToolLoadingSkeleton
        fields={1}
        heroMetric
        metrics={3}
        metricsClass="grid grid-cols-1 sm:grid-cols-3 gap-2"
        extras={["chart"]}
        postExtras={["list", "list"]}
      />
    </div>
  );
}
