import { ToolLoadingSkeleton } from "@/components/utilities/tool-skeletons";

export default function LoanSimulatorLoading() {
  return (
    <div aria-busy="true" aria-live="polite">
      <ToolLoadingSkeleton fields={6} heroMetric metrics={0} extras={["list", "list"]} postExtras={["list"]} />
    </div>
  );
}
