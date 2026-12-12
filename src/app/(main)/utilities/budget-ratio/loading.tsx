import { ToolLoadingSkeleton } from "@/components/utilities/tool-skeletons";

export default function BudgetRatioLoading() {
  return (
    <div className="animate-in fade-in-50 duration-150" aria-busy="true" aria-live="polite">
      <ToolLoadingSkeleton fields={0} metrics={3} metricsClass="flex flex-col gap-3" extras={["chart"]} extrasFirst heroMetric={false} />
    </div>
  );
}
