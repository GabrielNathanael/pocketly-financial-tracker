import { ToolLoadingSkeleton } from "@/components/utilities/tool-skeletons";

export default function CashflowForecastLoading() {
  return (
    <div aria-busy="true" aria-live="polite">
      <ToolLoadingSkeleton
        fields={2}
        heroMetric
        metrics={3}
        metricsClass="grid grid-cols-1 sm:grid-cols-3 gap-3"
        extras={["chart"]}
        postExtras={["list"]}
      />
    </div>
  );
}
