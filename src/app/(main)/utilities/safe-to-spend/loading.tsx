import { ToolLoadingSkeleton } from "@/components/utilities/tool-skeletons";

export default function SafeToSpendLoading() {
  return (
    <div aria-busy="true" aria-live="polite">
      <ToolLoadingSkeleton fields={1} heroMetric metrics={3} metricsClass="grid grid-cols-1 sm:grid-cols-2 gap-2" postExtras={["list"]} />
    </div>
  );
}
