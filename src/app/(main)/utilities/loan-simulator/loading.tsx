import { ToolLoadingSkeleton } from "@/components/utilities/tool-skeletons";

export default function LoanSimulatorLoading() {
  return (
    <div className="animate-in fade-in-50 duration-150" aria-busy="true" aria-live="polite">
      <ToolLoadingSkeleton fields={6} heroMetric metrics={0} extras={["list", "list"]} postExtras={["list"]} />
    </div>
  );
}
