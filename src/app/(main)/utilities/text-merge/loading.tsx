import { LegacyToolLoadingSkeleton } from "@/components/utilities/tool-skeletons";

export default function TextMergeLoading() {
  return (
    <div className="animate-in fade-in-50 duration-150" aria-busy="true" aria-live="polite">
      <LegacyToolLoadingSkeleton variant="form-list" maxWidthClass="max-w-3xl" />
    </div>
  );
}
