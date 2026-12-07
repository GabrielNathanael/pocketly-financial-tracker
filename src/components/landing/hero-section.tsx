"use client";

import React from "react";
import Link from "next/link";
import { useLanguage } from "@/lib/i18n/language-context";
import { ArrowRight } from "lucide-react";
import { DemoPreview } from "@/components/landing/demo-preview";

export function HeroSection() {
  const { language } = useLanguage();

  return (
    <section className="relative pt-12 pb-12 sm:pt-20 sm:pb-20 px-4 sm:px-6 max-w-5xl mx-auto flex flex-col items-center text-center w-full">
      {/* Ambient Subtle Glow */}
      <div className="absolute top-1/3 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[320px] sm:w-[650px] h-[300px] bg-linear-to-tr from-aurora-lavender via-aurora-pink to-aurora-azure rounded-full blur-3xl -z-10 pointer-events-none" />

      {/* Headline */}
      <h1 className="text-3xl sm:text-5xl md:text-6xl font-extrabold tracking-tight text-foreground max-w-4xl leading-[1.15]">
        {language === "id"
          ? "Kendali Penuh Atas Seluruh Akun Bank, Valuta Asing & Investasi Anda"
          : "Take Complete Control of Your Multi-Currency Cash Flow & Wealth"}
      </h1>

      {/* Subtitle */}
      <p className="mt-4 sm:mt-6 text-sm sm:text-base md:text-lg text-foreground-secondary max-w-2xl leading-relaxed">
        {language === "id"
          ? "Buku kas personal cerdas dengan agregasi saldo otomatis, live kurs valas, pelacak portofolio saham, cicilan hutang/piutang, dan scan struk pintar."
          : "Precision personal finance ledger with automated balance calculation, multi-currency live conversions, stock holdings, debt schedules, and receipt scanning."}
      </p>

      {/* Proportional CTA Buttons (Side by Side on Desktop, Compact on Mobile) */}
      <div className="mt-8 flex flex-col sm:flex-row items-center justify-center gap-3 w-full sm:w-auto">
        <Link
          href="/login"
          className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl text-sm font-bold gloss-strong hover:scale-[1.02] active:scale-[0.98] transition-all shadow-md"
        >
          <span>{language === "id" ? "Coba Demo" : "Try Live Demo"}</span>
          <ArrowRight className="w-4 h-4" />
        </Link>

        <Link
          href="/login"
          className="w-full sm:w-auto inline-flex items-center justify-center px-6 py-3 rounded-xl text-sm font-semibold glass text-foreground hover:glass-strong transition-all"
        >
          {language === "id" ? "Masuk" : "Sign In"}
        </Link>
      </div>

      {/* 3. Sleek Interactive App Preview Frame (Authentic Dashboard Layout) */}
      <DemoPreview />
    </section>
  );
}
