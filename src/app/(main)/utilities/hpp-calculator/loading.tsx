import { ToolLoadingSkeleton } from "@/components/utilities/tool-skeletons";

export default function HppCalculatorLoading() {
  return (
    <div aria-busy="true" aria-live="polite">
      <ToolLoadingSkeleton fields={6} metrics={2} metricsClass="grid grid-cols-1 sm:grid-cols-2 gap-3" />
    </div>
  );
}
