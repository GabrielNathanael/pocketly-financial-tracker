import React from "react";
import Image from "next/image";
import Link from "next/link";

export function LandingFooter() {
  return (
    <footer className="mt-auto glass border-t py-8 px-4 sm:px-8">
      <div className="max-w-5xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-4 text-center sm:text-left">
        <div className="flex items-center gap-2.5">
          <Image
            src="/favicon/android-chrome-512x512.png?v=2"
            alt="Pocketly Logo"
            width={24}
            height={24}
            className="w-6 h-6 object-contain"
          />
          <span className="font-bold text-sm text-foreground">Pocketly</span>
        </div>

        <div className="flex flex-col sm:flex-row items-center gap-2 sm:gap-5">
          <nav
            aria-label="Legal"
            className="flex items-center gap-4 text-[11px] font-semibold"
          >
            <Link
              href="/privacy"
              className="text-foreground-secondary hover:text-foreground transition-colors"
            >
              Privacy
            </Link>
            <Link
              href="/terms"
              className="text-foreground-secondary hover:text-foreground transition-colors"
            >
              Terms
            </Link>
          </nav>
          <div className="text-[11px] text-foreground-secondary">
            Pocketly &copy; {new Date().getFullYear()} — Multi-Currency
            Financial Ledger
          </div>
        </div>
      </div>
    </footer>
  );
}
