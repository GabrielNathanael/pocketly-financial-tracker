import { ToolLoadingSkeleton } from "@/components/utilities/tool-skeletons";

export default function CreditCardMinimumLoading() {
  return (
    <div className="animate-in fade-in-50 duration-150" aria-busy="true" aria-live="polite">
      <ToolLoadingSkeleton fields={7} heroMetric metrics={2} metricsClass="grid sm:grid-cols-2 gap-3 min-w-0" />
    </div>
  );
}
