import { ToolLoadingSkeleton } from "@/components/utilities/tool-skeletons";

export default function DiscountBillLoading() {
  return (
    <div className="animate-in fade-in-50 duration-150" aria-busy="true" aria-live="polite">
      <ToolLoadingSkeleton fields={7} heroMetric metrics={0} postExtras={["list"]} />
    </div>
  );
}
