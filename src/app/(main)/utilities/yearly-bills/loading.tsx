import { ToolLoadingSkeleton } from "@/components/utilities/tool-skeletons";

export default function YearlyBillsLoading() {
  return (
    <div aria-busy="true" aria-live="polite">
      <ToolLoadingSkeleton fields={0} heroMetric metrics={1} metricsClass="grid grid-cols-1 sm:grid-cols-2 gap-2" extras={["list"]} />
    </div>
  );
}
