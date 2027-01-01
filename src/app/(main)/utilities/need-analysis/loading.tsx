import { LegacyToolLoadingSkeleton } from "@/components/utilities/tool-skeletons";

export default function NeedAnalysisLoading() {
  return (
    <div aria-busy="true" aria-live="polite">
      <LegacyToolLoadingSkeleton variant="pockets" maxWidthClass="max-w-5xl" headerAction />
    </div>
  );
}
