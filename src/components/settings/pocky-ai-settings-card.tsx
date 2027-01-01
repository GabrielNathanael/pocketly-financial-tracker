"use client";

import React, { useEffect, useState } from "react";
import { toast } from "sonner";
import { Bot, ShieldCheck, ShieldOff } from "lucide-react";
import { useLanguage } from "@/lib/i18n/language-context";
import { Button } from "@/components/ui/button";
import { SegmentedSwitch } from "@/components/ui/segmented-switch";
import { cn } from "@/lib/utils/cn";
import {
  getPockyAccessMode,
  getPockyConsent,
  grantPockyConsent,
  revokePockyConsent,
  updatePockyAccessMode,
} from "@/actions/pocky-chat";

type AccessMode = "ask" | "full";

export function PockyAiSettingsCard() {
  const { language } = useLanguage();
  const [mode, setMode] = useState<AccessMode>("ask");
  const [consented, setConsented] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [savingMode, setSavingMode] = useState(false);
  const [savingConsent, setSavingConsent] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [m, c] = await Promise.all([getPockyAccessMode(), getPockyConsent()]);
        if (!alive) return;
        setMode(m === "full" ? "full" : "ask");
        setConsented(!!c.consented);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const handleMode = async (next: AccessMode) => {
    if (next === mode || savingMode) return;
    setSavingMode(true);
    try {
      const res = await updatePockyAccessMode(next);
      if (res.error) {
        toast.error(res.error);
        return;
      }
      setMode(next);
      toast.success(language === "id" ? "Mode Pocky diperbarui." : "Pocky mode updated.");
    } finally {
      setSavingMode(false);
    }
  };

  const handleRevoke = async () => {
    if (savingConsent) return;
    setSavingConsent(true);
    try {
      const res = await revokePockyConsent();
      if (res.error) {
        toast.error(res.error);
        return;
      }
      setConsented(false);
      toast.success(language === "id" ? "Persetujuan AI dicabut." : "AI consent revoked.");
    } finally {
      setSavingConsent(false);
    }
  };

  const handleGrant = async () => {
    if (savingConsent) return;
    setSavingConsent(true);
    try {
      const res = await grantPockyConsent();
      if (res.error) {
        toast.error(res.error);
        return;
      }
      setConsented(true);
      toast.success(language === "id" ? "Persetujuan AI disimpan." : "AI consent saved.");
    } finally {
      setSavingConsent(false);
    }
  };

  return (
    <div className="p-4 sm:p-5 rounded-xl glass flex flex-col gap-4">
      <div className="flex items-center gap-3 min-w-0">
        <div className="w-10 h-10 rounded-xl bg-surface-subtle border border-border text-foreground flex items-center justify-center shrink-0">
          <Bot className="w-4 h-4" />
        </div>
        <div className="flex flex-col min-w-0">
          <h3 className="text-sm font-semibold text-foreground">
            {language === "id" ? "Mode & persetujuan Pocky AI" : "Pocky AI mode & consent"}
          </h3>
          <p className="text-xs text-foreground-secondary">
            {language === "id"
              ? "Atur bagaimana Pocky menjalankan aksi, dan kelola persetujuan AI akun ini."
              : "Control how Pocky runs actions, and manage this account's AI consent."}
          </p>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
            {language === "id" ? "Mode akses" : "Access mode"}
          </p>
          <div
            className={cn(
              "shrink-0",
              (loading || savingMode) && "pointer-events-none opacity-50",
            )}
          >
            <SegmentedSwitch
              ariaLabel={language === "id" ? "Mode akses Pocky" : "Pocky access mode"}
              layout="grid"
              containerClassName="w-full shrink-0 glass rounded-lg sm:w-auto"
              indicatorClassName="glass-soft"
              buttonClassName="px-3.5 py-2 text-xs whitespace-nowrap"
              options={[
                { value: "ask", label: language === "id" ? "Tanya" : "Ask" },
                { value: "full", label: language === "id" ? "Otomatis" : "Auto" },
              ]}
              value={mode}
              onChange={(value) => void handleMode(value as AccessMode)}
            />
          </div>
        </div>
        <p className="text-[11px] text-foreground-secondary">
          {mode === "full"
            ? (language === "id" ? "Otomatis: Pocky boleh menjalankan aksi aman/destruktif yang didukung sesuai aturan server." : "Auto: Pocky may run supported safe/destructive actions under server rules.")
            : (language === "id" ? "Tanya: Pocky menyiapkan draft dan menunggu konfirmasi sebelum menulis data." : "Ask: Pocky drafts actions and waits for confirmation before writing data.")}
        </p>
      </div>

      <div className="flex flex-col gap-2 pt-2 border-t border-border/60">
        <p className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
          {language === "id" ? "Persetujuan AI" : "AI consent"}
        </p>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0 text-sm">
            {consented ? (
              <ShieldCheck className="w-4 h-4 text-success shrink-0" />
            ) : (
              <ShieldOff className="w-4 h-4 text-foreground-secondary shrink-0" />
            )}
            <span className="text-foreground-secondary text-xs">
              {loading
                ? (language === "id" ? "Memuat..." : "Loading...")
                : consented
                  ? (language === "id" ? "Persetujuan sudah diberikan." : "Consent has been granted.")
                  : (language === "id" ? "Belum ada persetujuan." : "No consent yet.")}
            </span>
          </div>
          {!loading && (
            consented ? (
              <Button type="button" variant="outline" size="sm" onClick={() => void handleRevoke()} disabled={savingConsent}>
                {language === "id" ? "Cabut persetujuan" : "Revoke consent"}
              </Button>
            ) : (
              <Button type="button" variant="outline" size="sm" onClick={() => void handleGrant()} disabled={savingConsent}>
                {language === "id" ? "Berikan persetujuan" : "Grant consent"}
              </Button>
            )
          )}
        </div>
      </div>
    </div>
  );
}
