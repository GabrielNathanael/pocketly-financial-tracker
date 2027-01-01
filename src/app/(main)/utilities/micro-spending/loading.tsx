import { ToolLoadingSkeleton } from "@/components/utilities/tool-skeletons";

export default function MicroSpendingLoading() {
  return (
    <div aria-busy="true" aria-live="polite">
      <ToolLoadingSkeleton fields={1} heroMetric={true} metrics={0} extras={["list"]} />
    </div>
  );
}
