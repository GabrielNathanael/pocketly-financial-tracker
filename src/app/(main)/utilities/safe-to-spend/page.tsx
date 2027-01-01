import { getUserSettings } from "@/actions/user-settings";
import { SafeToSpendView } from "@/components/utilities/tools/safe-to-spend-view";

export const dynamic = "force-dynamic";

export default async function SafeToSpendPage() {
  const settings = await getUserSettings();
  return (
    <SafeToSpendView
      initialHorizonMode={settings.safeSpendHorizon}
      initialPaydayDay={settings.safeSpendPayday}
    />
  );
}
