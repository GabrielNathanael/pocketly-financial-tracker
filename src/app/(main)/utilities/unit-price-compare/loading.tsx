import { ToolLoadingSkeleton } from "@/components/utilities/tool-skeletons";

export default function UnitPriceCompareLoading() {
  return (
    <div aria-busy="true" aria-live="polite">
      <ToolLoadingSkeleton fields={7} heroMetric={false} metrics={0} />
    </div>
  );
}
