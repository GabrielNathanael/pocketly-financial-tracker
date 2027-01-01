import { ToolLoadingSkeleton } from "@/components/utilities/tool-skeletons";

export default function SalaryCalculatorLoading() {
  return (
    <div aria-busy="true" aria-live="polite">
      <ToolLoadingSkeleton fields={3} heroMetric metrics={0} extras={["list"]} badge />
    </div>
  );
}
