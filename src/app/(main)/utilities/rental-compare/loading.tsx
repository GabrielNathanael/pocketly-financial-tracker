import { ToolLoadingSkeleton } from "@/components/utilities/tool-skeletons";

export default function RentalCompareLoading() {
  return (
    <div aria-busy="true" aria-live="polite">
      <ToolLoadingSkeleton fields={8} metrics={0} heroMetric extras={["table"]} tableMinWidthClass="min-w-[420px]" />
    </div>
  );
}
