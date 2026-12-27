"use client";

import { useLanguage } from "@/lib/i18n/language-context";
import { SegmentedSwitch } from "@/components/ui/segmented-switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { EnrichedInvestmentAsset } from "@/types/investments";

export type TradeIntent = "topup" | "new";

export function TradeIntentToggle({
  intent,
  onIntentChange,
  positions,
  selectedPositionId,
  onSelectedPositionChange,
  locked = false,
}: {
  intent: TradeIntent;
  onIntentChange: (value: TradeIntent) => void;
  positions: EnrichedInvestmentAsset[];
  selectedPositionId: string;
  onSelectedPositionChange: (value: string) => void;
  locked?: boolean;
}) {
  const { t, language } = useLanguage();
  const g = t.investments.generalized;
  const isEn = language === "en";

  if (locked) {
    const lockedPosition = positions.find((p) => p.id === selectedPositionId);
    return (
      <div className="glass-soft flex flex-col gap-1.5 rounded-xl px-3 py-2.5">
        <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
          {g.existingPosition}
        </span>
        <span className="truncate text-xs font-black text-foreground">
          {lockedPosition?.name ?? "—"}
        </span>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2.5">
      <SegmentedSwitch
        ariaLabel={g.topUpExisting}
        layout="grid"
        gridColumnsClassName="grid-cols-2"
              containerClassName="glass-soft rounded-xl"
              buttonClassName="min-h-9 px-2 py-2 text-xs"
        value={intent}
        onChange={(value) => onIntentChange(value as TradeIntent)}
        options={[
          { value: "topup", label: g.topUpExisting, ariaLabel: g.topUpExisting },
          { value: "new", label: g.createNew, ariaLabel: g.createNew },
        ]}
      />
      {intent === "topup" && (
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-bold text-foreground-secondary">
            {g.existingPosition}
          </span>
          {positions.length > 0 ? (
            <Select value={selectedPositionId || undefined} onValueChange={onSelectedPositionChange}>
              <SelectTrigger>
                <SelectValue placeholder={isEn ? "Select position" : "Pilih posisi"} />
              </SelectTrigger>
              <SelectContent>
                {positions.map((position) => (
                  <SelectItem key={position.id} value={position.id}>
                    <span className="max-w-full truncate">{position.name}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <p className="glass-soft rounded-xl px-3 py-2.5 text-[11px] text-foreground-secondary">
              {g.noActivePosition}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
