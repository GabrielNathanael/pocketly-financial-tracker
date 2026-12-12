import { ToolLoadingSkeleton } from "@/components/utilities/tool-skeletons";

export default function MicroSpendingLoading() {
  return (
    <div className="animate-in fade-in-50 duration-150" aria-busy="true" aria-live="polite">
      <ToolLoadingSkeleton fields={1} heroMetric={true} metrics={0} extras={["list"]} />
    </div>
  );
}
