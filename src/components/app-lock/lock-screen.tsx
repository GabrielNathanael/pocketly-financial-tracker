"use client";

import React, { useState } from "react";
import { Fingerprint, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Mascot } from "@/components/ui/mascot";
import { authenticatePlatformCredential } from "@/lib/app-lock/webauthn";
import { useLanguage } from "@/lib/i18n/language-context";

interface AppLockScreenProps {
  credentialId: string;
  onUnlocked: () => void;
}

export function AppLockScreen({ credentialId, onUnlocked }: AppLockScreenProps) {
  const { t } = useLanguage();
  const [isUnlocking, setIsUnlocking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failCount, setFailCount] = useState(0);

  const handleUnlock = async () => {
    if (isUnlocking) return;
    setIsUnlocking(true);
    setError(null);

    const res = await authenticatePlatformCredential({ credentialId });
    if (res.ok) {
      onUnlocked();
      return;
    }

    if (res.code === "cancelled") {
      setError(t.settings.appLockCancelled);
    } else if (res.code === "not_supported") {
      setError(t.settings.appLockUnsupported);
    } else {
      setError(t.settings.appLockFailed);
      setFailCount((c) => c + 1);
    }
    setIsUnlocking(false);
  };

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-canvas/95 backdrop-blur-sm p-4">
      <div className="w-full max-w-sm rounded-2xl glass-strong p-6 flex flex-col items-center text-center gap-4">
        <Mascot mood={error ? (failCount >= 3 ? "alarm" : "worried") : "sleepy"} interactive={false} showTip={false} className="w-20 h-20 object-contain" />

        <div className="flex flex-col gap-1.5">
          <h1 className="text-lg font-bold text-foreground">{t.settings.appLockScreenTitle}</h1>
          <p className="text-xs text-foreground-secondary leading-relaxed">
            {t.settings.appLockScreenDesc}
          </p>
        </div>

        {error && (
          <div className="w-full rounded-lg bg-destructive-muted text-destructive border border-destructive/20 px-3 py-2 text-xs font-medium">
            {error}
          </div>
        )}

        <Button
          type="button"
          onClick={handleUnlock}
          disabled={isUnlocking}
          className="w-full gap-2"
        >
          {isUnlocking ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Fingerprint className="w-4 h-4" />
          )}
          {t.settings.appLockUnlockBtn}
        </Button>
      </div>
    </div>
  );
}
