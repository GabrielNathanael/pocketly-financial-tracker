import { ToolLoadingSkeleton } from "@/components/utilities/tool-skeletons";

export default function ElectricityCostLoading() {
  return (
    <div aria-busy="true" aria-live="polite">
      <ToolLoadingSkeleton fields={2} metrics={0} heroMetric={false} postExtras={["list"]} />
    </div>
  );
}
