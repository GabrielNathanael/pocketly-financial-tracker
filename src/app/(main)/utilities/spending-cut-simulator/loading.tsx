import { ToolLoadingSkeleton } from "@/components/utilities/tool-skeletons";

export default function SpendingCutSimulatorLoading() {
  return (
    <div aria-busy="true" aria-live="polite">
      <ToolLoadingSkeleton fields={0} heroMetric={true} metrics={3} metricsClass="grid grid-cols-2 gap-2 lg:grid-cols-3" extras={["list"]} />
    </div>
  );
}
