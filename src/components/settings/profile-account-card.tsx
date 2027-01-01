"use client";

import React, { useId, useState } from "react";
import { toast } from "sonner";
import {
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  LogOut,
  Pencil,
  RotateCcw,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { DiceAvatar } from "@/components/ui/dice-avatar";
import { AvatarPicker } from "@/components/split-bill/avatar-picker";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { useLanguage } from "@/lib/i18n/language-context";
import {
  changePassword,
  logout,
  updateProfileAvatar,
} from "@/actions/auth";
import type { AvatarRef } from "@/lib/utils/avatar";

interface ProfileAccountCardProps {
  email: string;
  avatarStyle?: string | null;
  avatarSeed?: string | null;
}

export function ProfileAccountCard({
  email,
  avatarStyle,
  avatarSeed,
}: ProfileAccountCardProps) {
  const { t } = useLanguage();
  const s = t.settings;

  const [style, setStyle] = useState<string | null>(avatarStyle ?? null);
  const [seed, setSeed] = useState<string | null>(avatarSeed ?? null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [avatarSaving, setAvatarSaving] = useState(false);

  const hasCustomAvatar = Boolean(style && seed);

  // Optimistic swap: the picker closes itself immediately, so the avatar
  // must update before the server round-trip; revert on failure.
  const persistAvatar = async (next: AvatarRef | null) => {
    const previous = { style, seed };
    const nextStyle = next?.style ?? null;
    const nextSeed = next?.seed ?? null;
    setStyle(nextStyle);
    setSeed(nextSeed);
    setAvatarSaving(true);
    try {
      const result = await updateProfileAvatar({
        style: nextStyle,
        seed: nextSeed,
      });
      if (!result?.success) {
        setStyle(previous.style);
        setSeed(previous.seed);
        toast.error(s.accountAvatarSaveFailed);
        return;
      }
      toast.success(next ? s.accountAvatarSaved : s.accountAvatarResetDone);
    } catch {
      setStyle(previous.style);
      setSeed(previous.seed);
      toast.error(s.accountAvatarSaveFailed);
    } finally {
      setAvatarSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-4 rounded-xl glass p-4 sm:p-5">
      <div className="flex min-w-0 items-center gap-3.5">
        <button
          type="button"
          onClick={() => setPickerOpen(true)}
          disabled={avatarSaving}
          aria-label={s.accountAvatarChange}
          title={s.accountAvatarChange}
          className="relative shrink-0 cursor-pointer rounded-full transition-transform active:scale-95 disabled:opacity-60"
        >
          <DiceAvatar style={style} seed={seed} name={email} size="xl" ring />
          <span className="absolute -bottom-0.5 -right-0.5 flex h-6 w-6 items-center justify-center rounded-full border border-border bg-surface text-foreground shadow-sm">
            <Pencil className="h-3 w-3" />
          </span>
        </button>

        <div className="min-w-0 flex-1">
          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-foreground-secondary">
            {s.sessionTitle}
          </p>
          <p className="mt-0.5 truncate text-sm font-semibold text-foreground sm:text-base">
            {email || s.authenticatedUser}
          </p>
          <div className="mt-1 flex items-center gap-3">
            <button
              type="button"
              onClick={() => setPickerOpen(true)}
              className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-bold text-foreground-secondary transition-colors hover:text-foreground"
            >
              <Pencil className="h-3 w-3" />
              {s.accountAvatarChange}
            </button>
            {hasCustomAvatar && (
              <button
                type="button"
                onClick={() => void persistAvatar(null)}
                disabled={avatarSaving}
                className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-bold text-foreground-secondary transition-colors hover:text-destructive disabled:opacity-50"
              >
                <RotateCcw className="h-3 w-3" />
                {s.accountAvatarReset}
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-2 border-t border-border/60 pt-4 sm:flex-row sm:items-center sm:justify-end">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setPasswordOpen(true)}
          className="w-full gap-1.5 sm:w-auto"
        >
          <KeyRound className="h-3.5 w-3.5" />
          {s.accountPasswordBtn}
        </Button>
        <form action={logout} className="w-full sm:w-auto">
          <Button
            type="submit"
            variant="outline"
            size="sm"
            className="w-full gap-1.5 border-destructive/30 text-destructive hover:bg-destructive/12 hover:text-destructive sm:w-auto"
          >
            <LogOut className="h-3.5 w-3.5" />
            {s.signOutBtn}
          </Button>
        </form>
      </div>

      <AvatarPicker
        isOpen={pickerOpen}
        onClose={() => setPickerOpen(false)}
        value={{ style, seed }}
        onSelect={(ref) => void persistAvatar(ref)}
      />
      <PasswordChangeSheet
        isOpen={passwordOpen}
        onClose={() => setPasswordOpen(false)}
      />
    </div>
  );
}

function PasswordField({
  id,
  label,
  value,
  onChange,
  autoComplete,
  showLabel,
  hideLabel,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
  showLabel: string;
  hideLabel: string;
}) {
  const [visible, setVisible] = useState(false);

  return (
    <div className="flex flex-col gap-1.5">
      <label
        htmlFor={id}
        className="text-[11px] font-bold uppercase tracking-wider text-foreground-secondary"
      >
        {label}
      </label>
      <div className="relative">
        <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-foreground-secondary" />
        <input
          id={id}
          type={visible ? "text" : "password"}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          autoComplete={autoComplete}
          className="w-full rounded-xl border border-border bg-surface py-2.5 pl-9 pr-10 text-xs text-foreground transition-colors placeholder:text-foreground-secondary focus:border-border-strong focus:outline-none focus:ring-2 focus:ring-ring/30"
        />
        <button
          type="button"
          onClick={() => setVisible((current) => !current)}
          aria-label={visible ? hideLabel : showLabel}
          title={visible ? hideLabel : showLabel}
          className="absolute right-2.5 top-1/2 flex h-7 w-7 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-foreground-secondary transition-colors hover:text-foreground"
        >
          {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </button>
      </div>
    </div>
  );
}

function PasswordChangeSheet({
  isOpen,
  onClose,
}: {
  isOpen: boolean;
  onClose: () => void;
}) {
  const { t } = useLanguage();
  const s = t.settings;
  const fieldIds = useId();

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const resetForm = () => {
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setError(null);
    setSaving(false);
  };

  // Every close path (X, backdrop, swipe, successful submit) funnels through
  // the sheet's onClose, so resetting here keeps a reopened sheet clean
  // without an effect that syncs state from the isOpen prop.
  const handleClose = () => {
    resetForm();
    onClose();
  };

  const handleSubmit = async () => {
    if (saving) return;
    setError(null);

    if (!currentPassword) {
      setError(s.accountPasswordErrCurrent);
      return;
    }
    if (newPassword.length < 6) {
      setError(s.accountPasswordErrNewMin);
      return;
    }
    if (newPassword !== confirmPassword) {
      setError(s.accountPasswordErrConfirm);
      return;
    }
    if (newPassword === currentPassword) {
      setError(s.accountPasswordErrSame);
      return;
    }

    setSaving(true);
    try {
      const result = await changePassword({ currentPassword, newPassword });
      if (result?.success) {
        toast.success(s.accountPasswordSuccess);
        handleClose();
      } else {
        setError(result?.error || s.accountPasswordErrGeneric);
      }
    } catch {
      setError(s.accountPasswordErrGeneric);
    } finally {
      setSaving(false);
    }
  };

  return (
    <BottomSheet isOpen={isOpen} onClose={handleClose} title={s.accountPasswordTitle}>
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void handleSubmit();
        }}
      >
        <p className="text-[11px] leading-relaxed text-foreground-secondary">
          {s.accountPasswordDesc}
        </p>

        <PasswordField
          id={`${fieldIds}-current`}
          label={s.accountPasswordCurrent}
          value={currentPassword}
          onChange={setCurrentPassword}
          autoComplete="current-password"
          showLabel={s.accountPasswordShow}
          hideLabel={s.accountPasswordHide}
        />
        <PasswordField
          id={`${fieldIds}-new`}
          label={s.accountPasswordNew}
          value={newPassword}
          onChange={setNewPassword}
          autoComplete="new-password"
          showLabel={s.accountPasswordShow}
          hideLabel={s.accountPasswordHide}
        />
        <PasswordField
          id={`${fieldIds}-confirm`}
          label={s.accountPasswordConfirm}
          value={confirmPassword}
          onChange={setConfirmPassword}
          autoComplete="new-password"
          showLabel={s.accountPasswordShow}
          hideLabel={s.accountPasswordHide}
        />

        {error && (
          <div
            role="alert"
            className="rounded-lg border border-destructive/25 bg-destructive/10 px-3 py-2 text-[11px] font-semibold leading-snug text-destructive"
          >
            {error}
          </div>
        )}

        <Button
          type="submit"
          isLoading={saving}
          className="mt-1 w-full justify-center"
        >
          {saving ? s.accountPasswordSaving : s.accountPasswordSubmit}
        </Button>
      </form>
    </BottomSheet>
  );
}
