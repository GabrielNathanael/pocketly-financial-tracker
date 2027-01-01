import { ToolLoadingSkeleton } from "@/components/utilities/tool-skeletons";

export default function TagCandidatesLoading() {
  return (
    <div aria-busy="true" aria-live="polite">
      <ToolLoadingSkeleton fields={0} heroMetric={false} metrics={0} extras={["list"]} />
    </div>
  );
}
