import { ToolLoadingSkeleton } from "@/components/utilities/tool-skeletons";

export default function DiscountBillLoading() {
  return (
    <div aria-busy="true" aria-live="polite">
      <ToolLoadingSkeleton fields={7} heroMetric metrics={0} postExtras={["list"]} />
    </div>
  );
}
