"use client";

import React, { useEffect } from "react";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/lib/i18n/language-context";

/**
 * Route-level error boundary (root layout stays mounted, so providers and the
 * Celestial theme are available here). Next 16 passes `retry`, which re-fetches
 * and re-renders the failed segment; `reset` only clears the error state.
 */
export default function AppError({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  const { language } = useLanguage();
  const isId = language === "id";

  useEffect(() => {
    console.error(error);
  }, [error]);

  const digest =
    error instanceof Error
      ? String((error as Error & { digest?: string }).digest ?? "")
      : "";

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-canvas p-6 text-center text-foreground">
      <div className="glass-soft flex h-16 w-16 items-center justify-center rounded-2xl text-destructive">
        <AlertTriangle className="h-7 w-7" />
      </div>

      <div className="flex flex-col items-center gap-2">
        <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">
          {isId ? "Ada yang error" : "Something went wrong"}
        </h1>
        <p className="max-w-sm text-sm leading-relaxed text-foreground-secondary">
          {isId
            ? "Bagian ini gagal dimuat. Coba lagi; kalau tetap gagal, kembali ke dashboard."
            : "This part failed to load. Try again, or head back to the dashboard if it keeps failing."}
        </p>
        {digest && (
          <p className="max-w-full break-all font-mono text-[10px] text-foreground-secondary/70">
            Ref: {digest}
          </p>
        )}
      </div>

      <div className="flex w-full max-w-xs flex-col gap-2 sm:flex-row sm:justify-center">
        <Button type="button" onClick={() => retry()} className="flex-1">
          {isId ? "Coba Lagi" : "Try Again"}
        </Button>
        <Link href="/dashboard" className="flex-1">
          <Button type="button" variant="outline" className="w-full">
            {isId ? "Ke Dashboard" : "Go to Dashboard"}
          </Button>
        </Link>
      </div>
    </main>
  );
}
