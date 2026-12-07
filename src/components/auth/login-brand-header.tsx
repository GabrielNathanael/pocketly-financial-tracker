"use client";

import React from "react";
import Image from "next/image";
import { useLanguage } from "@/lib/i18n/language-context";

export function LoginBrandHeader() {
  const { language } = useLanguage();

  return (
    <div className="flex flex-col items-center text-center gap-2.5">
      <div className="relative">
        <Image
          src="/favicon/android-chrome-512x512.png?v=2"
          alt="Pocketly Logo"
          width={56}
          height={56}
          className="w-14 h-14 object-contain drop-shadow-md"
          priority
        />
      </div>
      <div className="flex flex-col gap-1">
        <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-foreground">
          {language === "id" ? "Masuk ke Pocketly" : "Sign in to Pocketly"}
        </h1>
        <p className="text-xs text-foreground-secondary">
          {language === "id"
            ? "Masukkan kredensial akun untuk mengakses dashboard."
            : "Enter your credentials to access the dashboard."}
        </p>
      </div>
    </div>
  );
}
