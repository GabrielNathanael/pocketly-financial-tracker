"use client";

import React, { useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { useLanguage } from "@/lib/i18n/language-context";
import { ThemeToggle } from "@/components/layout/theme-toggle";
import { useTheme } from "@/components/layout/theme-provider";
import {
  ArrowRight,
  Monitor,
  Moon,
  SlidersHorizontal,
  Sun,
  X,
} from "lucide-react";

export function LandingHeader() {
  const { language, setLanguage } = useLanguage();
  const { theme, setTheme } = useTheme();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);

  return (
    <header className="sticky top-0 z-50 w-full glass border-b px-4 sm:px-8 h-16 flex items-center justify-between transition-colors">
      <div className="flex items-center gap-2.5">
        <Link href="/" className="flex items-center gap-2.5 group">
          <Image
            src="/favicon/android-chrome-512x512.png?v=2"
            alt="Pocketly Logo"
            width={32}
            height={32}
            className="w-8 h-8 object-contain group-hover:scale-105 transition-transform"
            priority
          />
          <span className="font-extrabold text-lg tracking-tight text-foreground">
            Pocketly
          </span>
        </Link>
      </div>

      {/* Action Controls */}
      <div className="flex items-center gap-2.5">
        {/* Desktop Controls (Hidden on Mobile) */}
        <div className="hidden sm:flex items-center gap-2">
          <button
            type="button"
            onClick={() => setLanguage(language === "id" ? "en" : "id")}
            className="px-2.5 py-1.5 text-xs font-mono font-bold rounded-lg glass-soft text-foreground-secondary hover:text-foreground transition-colors cursor-pointer"
            title="Ganti Bahasa / Switch Language"
            suppressHydrationWarning
          >
            {language === "id" ? "ID" : "EN"}
          </button>
          <ThemeToggle />
        </div>

        {/* Mobile Single Settings Toggle Button */}
        <div className="relative sm:hidden">
          <button
            type="button"
            onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
            className="p-2 rounded-lg glass-soft text-foreground-secondary hover:text-foreground transition-colors cursor-pointer flex items-center gap-1.5 text-xs font-bold"
            aria-label="Pengaturan Tampilan & Bahasa"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span className="font-mono text-[11px]" suppressHydrationWarning>
              {language.toUpperCase()}
            </span>
          </button>

          {/* Mobile Dropdown Menu */}
          {isMobileMenuOpen && (
            <>
              <div
                className="fixed inset-0 z-40"
                onClick={() => setIsMobileMenuOpen(false)}
              />
              <div className="absolute right-0 mt-2 w-56 p-3 rounded-2xl glass-strong z-50 flex flex-col gap-3 animate-in fade-in zoom-in-95 duration-150">
                <div className="flex items-center justify-between pb-2 border-b border-border">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-foreground-secondary">
                    {language === "id" ? "Preferensi" : "Preferences"}
                  </span>
                  <button
                    type="button"
                    onClick={() => setIsMobileMenuOpen(false)}
                    className="p-1 rounded-md text-foreground-secondary hover:text-foreground"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Language Section */}
                <div className="flex flex-col gap-1.5">
                  <span className="text-[10px] font-semibold text-foreground-secondary">
                    {language === "id" ? "Bahasa" : "Language"}
                  </span>
                  <div className="grid grid-cols-2 gap-1 p-1 glass-soft rounded-xl">
                    <button
                      type="button"
                      onClick={() => {
                        setLanguage("id");
                        setIsMobileMenuOpen(false);
                      }}
                      className={`py-1 rounded-lg text-xs font-bold transition-all ${
                        language === "id"
                          ? "glass text-foreground"
                          : "text-foreground-secondary hover:text-foreground"
                      }`}
                    >
                      Bahasa (ID)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setLanguage("en");
                        setIsMobileMenuOpen(false);
                      }}
                      className={`py-1 rounded-lg text-xs font-bold transition-all ${
                        language === "en"
                          ? "glass text-foreground"
                          : "text-foreground-secondary hover:text-foreground"
                      }`}
                    >
                      English (EN)
                    </button>
                  </div>
                </div>

                {/* Theme Section */}
                <div className="flex flex-col gap-1.5">
                  <span className="text-[10px] font-semibold text-foreground-secondary">
                    {language === "id" ? "Tema Tampilan" : "Appearance"}
                  </span>
                  <div className="grid grid-cols-3 gap-1 p-1 glass-soft rounded-xl">
                    <button
                      type="button"
                      onClick={() => {
                        setTheme("light");
                        setIsMobileMenuOpen(false);
                      }}
                      className={`py-1 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1 transition-all ${
                        theme === "light"
                          ? "glass text-foreground"
                          : "text-foreground-secondary"
                      }`}
                    >
                      <Sun className="w-3 h-3" />
                      <span>Light</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTheme("dark");
                        setIsMobileMenuOpen(false);
                      }}
                      className={`py-1 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1 transition-all ${
                        theme === "dark"
                          ? "glass text-foreground"
                          : "text-foreground-secondary"
                      }`}
                    >
                      <Moon className="w-3 h-3" />
                      <span>Dark</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTheme("system");
                        setIsMobileMenuOpen(false);
                      }}
                      className={`py-1 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1 transition-all ${
                        theme === "system"
                          ? "glass text-foreground"
                          : "text-foreground-secondary"
                      }`}
                    >
                      <Monitor className="w-3 h-3" />
                      <span>Auto</span>
                    </button>
                  </div>
                </div>
              </div>
            </>
          )}
        </div>

        <Link
          href="/login"
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold gloss-strong hover:opacity-90 active:scale-95 transition-all shadow-xs shrink-0"
        >
          <span>{language === "id" ? "Coba Demo" : "Try Demo"}</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </Link>
      </div>
    </header>
  );
}
