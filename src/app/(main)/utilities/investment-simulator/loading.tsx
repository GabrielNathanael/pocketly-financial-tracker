import { ToolLoadingSkeleton } from "@/components/utilities/tool-skeletons";

export default function InvestmentSimulatorLoading() {
  return (
    <div className="animate-in fade-in-50 duration-150" aria-busy="true" aria-live="polite">
      <ToolLoadingSkeleton fields={6} heroMetric metrics={2} metricsClass="grid grid-cols-1 sm:grid-cols-2 gap-3" extras={["chart"]} />
    </div>
  );
}
