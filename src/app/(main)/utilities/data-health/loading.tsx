import { ToolLoadingSkeleton } from "@/components/utilities/tool-skeletons";

export default function DataHealthLoading() {
  return (
    <div aria-busy="true" aria-live="polite">
      <ToolLoadingSkeleton fields={0} heroMetric metrics={0} extras={["list", "list", "list"]} />
    </div>
  );
}
