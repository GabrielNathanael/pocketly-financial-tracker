import { ToolLoadingSkeleton } from "@/components/utilities/tool-skeletons";

export default function UnitPriceCompareLoading() {
  return (
    <div className="animate-in fade-in-50 duration-150" aria-busy="true" aria-live="polite">
      <ToolLoadingSkeleton fields={7} heroMetric={false} metrics={0} />
    </div>
  );
}
