"use client";

import React from "react";
import Link from "next/link";
import { useLanguage } from "@/lib/i18n/language-context";
import { ChevronRight } from "lucide-react";

export function FinalCtaSection() {
  const { language } = useLanguage();

  return (
    <section className="py-16 sm:py-24 px-4 sm:px-6 max-w-4xl mx-auto w-full text-center">
      <div className="p-8 sm:p-14 rounded-3xl glass-strong text-foreground flex flex-col items-center gap-6 relative overflow-hidden">
        <div className="flex flex-col gap-2.5 max-w-md mx-auto">
          <h2 className="text-2xl sm:text-4xl font-extrabold tracking-tight">
            {language === "id"
              ? "Jelajahi Pocketly Sekarang"
              : "Experience Pocketly Today"}
          </h2>
          <p className="text-xs sm:text-sm text-foreground-secondary leading-relaxed">
            {language === "id"
              ? "Gunakan akun demo publik untuk mencoba seluruh fitur secara langsung tanpa perlu mendaftar."
              : "Explore all modules instantly with the public pre-seeded demo account."}
          </p>
        </div>

        <Link
          href="/login"
          className="inline-flex items-center justify-center gap-2 px-8 py-3.5 rounded-xl text-sm font-bold bg-surface-inverse text-foreground-inverse hover:opacity-90 transition-all active:scale-95"
        >
          <span>{language === "id" ? "Coba Demo" : "Try Live Demo"}</span>
          <ChevronRight className="w-4 h-4" />
        </Link>
      </div>
    </section>
  );
}
