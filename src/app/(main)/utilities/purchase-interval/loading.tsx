import { LegacyToolLoadingSkeleton } from "@/components/utilities/tool-skeletons";

export default function PurchaseIntervalLoading() {
  return (
    <div className="animate-in fade-in-50 duration-150" aria-busy="true" aria-live="polite">
      <LegacyToolLoadingSkeleton variant="items" maxWidthClass="max-w-5xl" />
    </div>
  );
}
