"use client";

import React, { useState } from "react";
import { useLanguage } from "@/lib/i18n/language-context";
import { Check, Copy, Sparkles } from "lucide-react";

export function DemoCredentialsCard() {
  const { language } = useLanguage();
  const [copiedField, setCopiedField] = useState<"email" | "password" | null>(
    null,
  );

  const handleCopy = (text: string, field: "email" | "password") => {
    navigator.clipboard.writeText(text);
    setCopiedField(field);
    setTimeout(() => setCopiedField(null), 2000);
  };

  return (
    <div className="p-4 sm:p-5 rounded-2xl bg-warning-muted text-warning border border-warning/20 flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <Sparkles className="w-4 h-4 text-warning shrink-0" />
        <h2 className="text-xs font-bold text-warning">
          {language === "id"
            ? "Akun Demo Publik"
            : "Public Demo Account Access"}
        </h2>
      </div>
      <p className="text-[11px] text-warning/90 leading-relaxed">
        {language === "id"
          ? "Ingin mencoba langsung seluruh fitur Pocketly? Gunakan kredensial akun demo berikut untuk masuk:"
          : "Want to explore all Pocketly features? Use the public demo credentials below to sign in:"}
      </p>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs font-mono">
        {/* Email pill */}
        <div className="p-2.5 rounded-xl glass-soft flex items-center justify-between gap-2">
          <div className="flex flex-col min-w-0">
            <span className="text-[9px] font-sans font-bold uppercase tracking-wider text-foreground-secondary">
              Email
            </span>
            <span className="font-bold text-foreground truncate select-all">
              demo@pocketly.app
            </span>
          </div>
          <button
            type="button"
            onClick={() => handleCopy("demo@pocketly.app", "email")}
            className="p-1.5 rounded-lg hover:bg-foreground/5 text-foreground-secondary transition-colors cursor-pointer shrink-0"
            title="Copy Email"
          >
            {copiedField === "email" ? (
              <Check className="w-3.5 h-3.5 text-success" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
          </button>
        </div>

        {/* Password pill */}
        <div className="p-2.5 rounded-xl glass-soft flex items-center justify-between gap-2">
          <div className="flex flex-col min-w-0">
            <span className="text-[9px] font-sans font-bold uppercase tracking-wider text-foreground-secondary">
              Password
            </span>
            <span className="font-bold text-foreground select-all">
              pocketlydemo123
            </span>
          </div>
          <button
            type="button"
            onClick={() => handleCopy("pocketlydemo123", "password")}
            className="p-1.5 rounded-lg hover:bg-foreground/5 text-foreground-secondary transition-colors cursor-pointer shrink-0"
            title="Copy Password"
          >
            {copiedField === "password" ? (
              <Check className="w-3.5 h-3.5 text-success" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
