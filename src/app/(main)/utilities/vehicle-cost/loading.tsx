import { ToolLoadingSkeleton } from "@/components/utilities/tool-skeletons";

export default function VehicleCostLoading() {
  return (
    <div className="animate-in fade-in-50 duration-150" aria-busy="true" aria-live="polite">
      <ToolLoadingSkeleton fields={9} heroMetric={true} metrics={1} metricsClass="grid grid-cols-1 gap-3" />
    </div>
  );
}
