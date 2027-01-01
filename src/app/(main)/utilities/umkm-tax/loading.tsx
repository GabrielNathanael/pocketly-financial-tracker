import { ToolLoadingSkeleton } from "@/components/utilities/tool-skeletons";

export default function UmkmTaxLoading() {
  return (
    <div aria-busy="true" aria-live="polite">
      <ToolLoadingSkeleton fields={4} heroMetric badge metrics={4} metricsClass="grid grid-cols-2 lg:grid-cols-4 gap-3" />
    </div>
  );
}
