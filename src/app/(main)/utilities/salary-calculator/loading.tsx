import { ToolLoadingSkeleton } from "@/components/utilities/tool-skeletons";

export default function SalaryCalculatorLoading() {
  return (
    <div className="animate-in fade-in-50 duration-150" aria-busy="true" aria-live="polite">
      <ToolLoadingSkeleton fields={3} heroMetric metrics={0} extras={["list"]} badge />
    </div>
  );
}
