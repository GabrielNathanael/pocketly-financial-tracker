"use client";

import React from "react";
import Link from "next/link";
import { Mascot } from "@/components/ui/mascot";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/lib/i18n/language-context";

export default function NotFound() {
  const { language } = useLanguage();
  const isId = language === "id";

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-canvas p-6 text-center text-foreground">
      <p className="text-sm font-bold tracking-widest text-foreground-secondary">
        404
      </p>

      <div className="mt-14">
        <Mascot
          mood="search"
          interactive
          showTip
          tip={
            isId
              ? "Nyasar ya? Saku Pocky juga kosong di sini."
              : "Lost? Pocky's pocket is empty here too."
          }
          className="w-28 sm:w-32"
        />
      </div>

      <div className="flex flex-col items-center gap-2">
        <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">
          {isId ? "Halaman tidak ditemukan" : "Page not found"}
        </h1>
        <p className="max-w-sm text-sm leading-relaxed text-foreground-secondary">
          {isId
            ? "Alamatnya mungkin sudah pindah atau salah ketik. Balik ke dashboard yuk."
            : "This page may have moved or the address is mistyped. Head back to your dashboard."}
        </p>
      </div>

      <Link href="/dashboard">
        <Button type="button">
          {isId ? "Ke Dashboard" : "Go to Dashboard"}
        </Button>
      </Link>
    </main>
  );
}
