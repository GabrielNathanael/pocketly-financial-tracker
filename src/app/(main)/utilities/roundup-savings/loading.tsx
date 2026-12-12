import { ToolLoadingSkeleton } from "@/components/utilities/tool-skeletons";

export default function RoundupSavingsLoading() {
  return (
    <div className="animate-in fade-in-50 duration-150" aria-busy="true" aria-live="polite">
      <ToolLoadingSkeleton fields={2} heroMetric={true} metrics={4} metricsClass="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2" />
    </div>
  );
}
