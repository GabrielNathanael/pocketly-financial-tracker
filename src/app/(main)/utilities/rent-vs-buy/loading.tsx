import { ToolLoadingSkeleton } from "@/components/utilities/tool-skeletons";

export default function RentVsBuyLoading() {
  return (
    <div className="animate-in fade-in-50 duration-150" aria-busy="true" aria-live="polite">
      <ToolLoadingSkeleton fields={10} heroMetric metrics={1} metricsClass="grid sm:grid-cols-2 gap-3" extras={["chart"]} />
    </div>
  );
}
