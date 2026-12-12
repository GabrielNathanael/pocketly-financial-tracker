import { ToolLoadingSkeleton } from "@/components/utilities/tool-skeletons";

export default function AgeOfMoneyLoading() {
  return (
    <div className="animate-in fade-in-50 duration-150" aria-busy="true" aria-live="polite">
      <ToolLoadingSkeleton fields={0} heroMetric metrics={2} metricsClass="grid grid-cols-1 gap-3 sm:grid-cols-2" />
    </div>
  );
}
