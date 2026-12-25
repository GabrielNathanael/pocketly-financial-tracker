"use client";

import React from "react";
import Link from "next/link";
import { ArrowRight, FileSpreadsheet } from "lucide-react";
import { useLanguage } from "@/lib/i18n/language-context";

export function MutationImportCard() {
  const { t } = useLanguage();
  const s = t.settings;

  return (
    <div className="p-4 sm:p-5 rounded-xl glass flex items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-2.5">
        <div className="w-8 h-8 shrink-0 rounded-lg bg-surface-subtle border border-border text-foreground flex items-center justify-center">
          <FileSpreadsheet className="w-4 h-4" />
        </div>
        <div className="flex flex-col min-w-0">
          <h3 className="text-sm font-semibold text-foreground">{s.mutationTitle}</h3>
          <p className="text-xs text-foreground-secondary">{s.mutationDesc}</p>
        </div>
      </div>
      <Link
        href="/settings/import-mutation"
        className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl gloss-strong text-xs font-bold transition-colors hover:brightness-105 shrink-0 whitespace-nowrap cursor-pointer"
      >
        <span>{s.mutationOpenBtn}</span>
        <ArrowRight className="w-3.5 h-3.5" />
      </Link>
    </div>
  );
}
