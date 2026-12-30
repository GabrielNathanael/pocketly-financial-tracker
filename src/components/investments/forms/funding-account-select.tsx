"use client";

import { useRouter } from "next/navigation";
import type { Account } from "@/types/database";
import { Button } from "@/components/ui/button";
import { MoneyValue } from "@/components/ui/money-display";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useLanguage } from "@/lib/i18n/language-context";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { FieldInfo } from "../field-info";
import { ISO_CURRENCY_OPTIONS } from "@/lib/constants/currencies";

export function SkipCashToggle({
  checked,
  onChange,
  label,
  hint,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
  hint?: string;
}) {
  return (
    <div className="glass-soft flex flex-col gap-1 rounded-xl px-3 py-2.5">
      <div className="flex items-start gap-2">
        <label className="flex min-w-0 cursor-pointer items-start gap-2 text-xs font-bold text-foreground">
          <span className="relative mt-0.5 inline-flex h-4 w-4 shrink-0">
            <input
              type="checkbox"
              checked={checked}
              onChange={(event) => onChange(event.target.checked)}
              className="peer sr-only"
            />
            <span
              aria-hidden="true"
              className={cn(
                "flex h-4 w-4 items-center justify-center rounded-[5px] border transition-colors",
                "border-border-strong bg-surface text-transparent",
                "peer-focus-visible:outline-none peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-1",
                "peer-checked:celestial-primary-chip"
              )}
            >
              <Check className="h-3 w-3" strokeWidth={3} />
            </span>
          </span>
          <span>{label}</span>
        </label>
        {hint ? <FieldInfo text={hint} className="mt-0.5" /> : null}
      </div>
    </div>
  );
}

export function FundingAccountSelect({
  accounts,
  accountId,
  onAccountChange,
  skipCash,
  onSkipCashChange,
  showCurrency = false,
  currency,
  onCurrencyChange,
  allowedTypes,
  accountLabel,
  skipLabel,
  skipHint,
  showSkipCash = true,
  alwaysShowAccount = false,
}: {
  accounts: Account[];
  accountId: string;
  onAccountChange: (value: string) => void;
  skipCash: boolean;
  onSkipCashChange: (value: boolean) => void;
  showCurrency?: boolean;
  currency?: string;
  onCurrencyChange?: (value: string) => void;
  /** Restrict the picker to these account types (default: investment only). */
  allowedTypes?: string[];
  accountLabel?: string;
  skipLabel?: string;
  skipHint?: string;
  /** Hide the "no cash impact" toggle when cash impact is mandatory/expected. */
  showSkipCash?: boolean;
  /** Keep the account selector visible even when skipCash is checked (legacy-consistent model). */
  alwaysShowAccount?: boolean;
}) {
  const { t, language } = useLanguage();
  const g = t.investments.generalized;
  const isEn = language === "en";
  const router = useRouter();
  const types = allowedTypes ?? ["investment"];
  const eligible = accounts.filter(
    (account) => account.is_active && types.includes(account.type),
  );

  return (
    <div className="flex flex-col gap-3">
      {(!skipCash || alwaysShowAccount) && (
        <>
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-bold text-foreground-secondary">
                {accountLabel ?? g.fundingAccount}
              </span>
              <FieldInfo text={g.fieldHints.account} />
            </div>
            {eligible.length > 0 ? (
              <Select
                value={accountId || undefined}
                onValueChange={onAccountChange}
              >
                <SelectTrigger>
                  <SelectValue
                    placeholder={
                      accountLabel
                        ? (isEn ? `Select ${accountLabel.toLowerCase()}` : `Pilih ${accountLabel.toLowerCase()}`)
                        : types.length === 1 && types[0] === "investment"
                          ? (isEn ? "Select investment account" : "Pilih akun investasi")
                          : (isEn ? "Select account" : "Pilih akun")
                    }
                  />
                </SelectTrigger>
                <SelectContent>
                  {eligible.map((account) => (
                    <SelectItem key={account.id} value={account.id}>
                      <span className="flex min-w-0 flex-col items-start gap-0.5">
                        <span className="max-w-full truncate">
                          {account.name}{" "}
                          <span className="text-foreground-secondary">
                            ({account.currency})
                          </span>
                        </span>
                        <MoneyValue
                          amount={Number(account.current_balance)}
                          currency={account.currency}
                          className="block max-w-full truncate text-[10px] text-foreground-secondary"
                        />
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <div className="glass-soft flex flex-col gap-2 rounded-xl px-3 py-2.5">
                <p className="text-[11px] font-bold text-warning">
                  {types.length === 1 && types[0] === "investment"
                    ? g.noInvestmentAccount
                    : (isEn ? "No eligible account found." : "Belum ada akun yang cocok.")}
                </p>
                <p className="text-[11px] text-foreground-secondary">
                  {types.length === 1 && types[0] === "investment"
                    ? g.createAccountHint
                    : (isEn ? "Create or activate a compatible account first." : "Buat atau aktifkan akun yang cocok terlebih dahulu.")}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="min-h-9 self-start"
                  onClick={() => router.push("/accounts")}
                >
                  {g.goToAccounts}
                </Button>
              </div>
            )}
          </div>
        </>
      )}

      {skipCash && !alwaysShowAccount && showCurrency && onCurrencyChange && (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-bold text-foreground-secondary">
              {g.currency}
            </span>
            <FieldInfo text={g.fieldHints.currency} />
          </div>
          <Select value={currency} onValueChange={onCurrencyChange}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(currency && !ISO_CURRENCY_OPTIONS.some((o) => o.code === currency) ? [{ code: currency, name: currency } as const, ...ISO_CURRENCY_OPTIONS] : ISO_CURRENCY_OPTIONS).map((opt) => (
                <SelectItem key={opt.code} value={opt.code}>
                  {opt.code}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      {showSkipCash ? (
        <SkipCashToggle
          checked={skipCash}
          onChange={onSkipCashChange}
          label={skipLabel ?? g.skipCashImpact}
          hint={skipHint ?? (skipLabel ? undefined : g.skipCashHint)}
        />
      ) : null}
    </div>
  );
}
