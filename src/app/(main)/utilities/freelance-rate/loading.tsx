import { ToolLoadingSkeleton } from "@/components/utilities/tool-skeletons";

export default function FreelanceRateLoading() {
  return (
    <div aria-busy="true" aria-live="polite">
      <ToolLoadingSkeleton fields={7} heroMetric metrics={2} metricsClass="grid sm:grid-cols-2 gap-3" />
    </div>
  );
}
