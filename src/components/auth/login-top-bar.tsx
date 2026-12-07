"use client";

import React from "react";
import Link from "next/link";
import { ThemeToggle } from "@/components/layout/theme-toggle";
import { useLanguage } from "@/lib/i18n/language-context";
import { ArrowLeft } from "lucide-react";

export function LoginTopBar() {
  const { language, setLanguage } = useLanguage();

  return (
    <div className="w-full max-w-md mx-auto flex items-center justify-between">
      <Link
        href="/"
        className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground-secondary hover:text-foreground transition-colors"
      >
        <ArrowLeft className="w-4 h-4" />
        <span>
          {language === "id" ? "Kembali ke Beranda" : "Back to Home"}
        </span>
      </Link>

      <div className="flex items-center gap-2">
        {/* Language Switcher */}
        <button
          type="button"
          onClick={() => setLanguage(language === "id" ? "en" : "id")}
          className="px-2.5 py-1 text-xs font-mono font-bold rounded-lg glass-soft text-foreground-secondary hover:text-foreground transition-all cursor-pointer"
        >
          {language === "id" ? "ID" : "EN"}
        </button>
        <ThemeToggle />
      </div>
    </div>
  );
}
