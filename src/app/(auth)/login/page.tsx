"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { login } from "@/actions/auth";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/lib/i18n/language-context";
import { Lock, Mail } from "lucide-react";
import { DemoCredentialsCard } from "@/components/auth/demo-credentials-card";
import { LoginTopBar } from "@/components/auth/login-top-bar";
import { LoginBrandHeader } from "@/components/auth/login-brand-header";

export default function LoginPage() {
  const router = useRouter();
  const { language } = useLanguage();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setError(null);

    try {
      const res = await login({ email, password });
      if (res?.error) {
        setError(res.error);
        setIsLoading(false);
      } else {
        router.push("/dashboard");
      }
    } catch (err) {
      const msg = (err as Error).message;
      if (msg && !msg.includes("NEXT_REDIRECT")) {
        setError(msg);
      }
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col justify-between p-4 sm:p-8 bg-canvas text-foreground">
      {/* Top Bar */}
      <LoginTopBar />

      {/* Login Card */}
      <div className="w-full max-w-md mx-auto my-auto py-6 flex flex-col gap-4">
        {/* Demo Account Credentials Card */}
        <DemoCredentialsCard />

        {/* Main Sign In Form Card */}
        <div className="p-6 sm:p-8 rounded-2xl glass-strong flex flex-col gap-6 relative overflow-hidden">
          {/* Logo & Header */}
          <LoginBrandHeader />

          {/* Form */}
          <form onSubmit={handleSubmit} className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <label className="text-[11px] font-bold uppercase tracking-wider text-foreground-secondary">
                {language === "id" ? "Alamat Email" : "Email Address"}
              </label>
              <div className="relative">
                <Mail className="z-10 w-4 h-4 text-foreground-secondary absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="email"
                  placeholder="demo@pocketly.app"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  autoFocus
                  className="w-full pl-9 pr-3 py-2.5 rounded-xl glass-soft text-xs text-foreground focus:outline-none focus:glass-strong transition-all"
                />
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-[11px] font-bold uppercase tracking-wider text-foreground-secondary">
                {language === "id" ? "Kata Sandi" : "Password"}
              </label>
              <div className="relative">
                <Lock className="z-10 w-4 h-4 text-foreground-secondary absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="password"
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  className="w-full pl-9 pr-3 py-2.5 rounded-xl glass-soft text-xs text-foreground focus:outline-none focus:glass-strong transition-all"
                />
              </div>
            </div>

            {error && (
              <div className="p-2.5 rounded-lg bg-destructive-muted text-destructive border border-destructive/20 text-xs font-semibold text-center">
                {error}
              </div>
            )}

            <Button
              type="submit"
              isLoading={isLoading}
              className="w-full py-2.5 h-auto font-bold text-xs rounded-xl mt-1"
            >
              {language === "id" ? "Masuk Sekarang" : "Sign In"}
            </Button>
          </form>
        </div>
      </div>

      {/* Footer */}
      <div className="w-full max-w-md mx-auto flex items-center justify-center text-[11px] text-foreground-secondary">
        Pocketly &copy; {new Date().getFullYear()} — Multi-Currency Financial
        Ledger
      </div>
    </div>
  );
}
