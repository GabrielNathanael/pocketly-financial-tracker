import { LegacyToolLoadingSkeleton } from "@/components/utilities/tool-skeletons";

export default function NeedAnalysisLoading() {
  return (
    <div className="animate-in fade-in-50 duration-150" aria-busy="true" aria-live="polite">
      <LegacyToolLoadingSkeleton variant="pockets" maxWidthClass="max-w-5xl" headerAction />
    </div>
  );
}
