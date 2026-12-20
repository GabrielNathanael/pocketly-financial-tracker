import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import Image from "next/image";
import { ArrowLeft, Languages, Scale } from "lucide-react";
import { LandingFooter } from "@/components/landing/landing-footer";
import {
  POLICY_LAST_UPDATED,
  resolvePolicyLanguage,
  termsOfService,
} from "@/lib/legal/policy-content";

export const metadata: Metadata = {
  title: "Terms of Service — Pocketly",
  description:
    "The ground rules for using Pocketly: personal record-keeping only, no financial advice, AI output can be wrong, and your data stays yours.",
};

export default async function TermsPage() {
  // Public server page: read the language cookie directly (await cookies()
  // in Next 16) instead of using the client LanguageProvider.
  const cookieStore = await cookies();
  const lang = resolvePolicyLanguage(cookieStore.get("pocketly_lang")?.value);
  const copy = termsOfService[lang];

  return (
    <div className="min-h-screen bg-canvas text-foreground flex flex-col selection:bg-primary selection:text-primary-foreground">
      <header className="sticky top-0 z-50 w-full glass border-b px-4 sm:px-8 h-16 flex items-center justify-between">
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

        <div className="flex items-center gap-2.5">
          <nav
            aria-label={lang === "id" ? "Halaman legal" : "Legal pages"}
            className="hidden sm:flex items-center gap-1 glass-soft rounded-xl p-1 text-[11px] font-bold"
          >
            <Link
              href="/privacy"
              className="px-2.5 py-1.5 rounded-lg text-foreground-secondary hover:text-foreground transition-colors"
            >
              {copy.navPrivacyLabel}
            </Link>
            <Link
              href="/terms"
              aria-current="page"
              className="px-2.5 py-1.5 rounded-lg glass text-foreground"
            >
              {copy.navTermsLabel}
            </Link>
          </nav>
          <Link
            href="/terms"
            title={copy.languageHintTitle}
            className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-xl text-[11px] font-bold glass-soft text-foreground-secondary hover:text-foreground transition-colors"
          >
            <Languages className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{copy.languageName}</span>
            <span className="sm:hidden">{lang === "id" ? "ID" : "EN"}</span>
          </Link>
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold glass-soft text-foreground-secondary hover:text-foreground transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>{copy.backLabel}</span>
          </Link>
        </div>
      </header>

      <main className="flex-1 w-full max-w-3xl mx-auto px-4 sm:px-6 py-8 sm:py-12">
        <article className="rounded-2xl glass-strong p-5 sm:p-9 flex flex-col gap-7">
          <div className="flex flex-col gap-2.5 border-b border-border pb-6">
            <div className="inline-flex items-center gap-1.5 self-start px-2.5 py-1 rounded-full glass-soft text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
              <Scale className="w-3 h-3" />
              <span>{copy.badge}</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-foreground">
              {copy.title}
            </h1>
            <p className="text-[11px] font-mono text-foreground-muted">
              {copy.lastUpdatedLabel} {POLICY_LAST_UPDATED}
            </p>
            <p className="text-sm text-foreground-secondary leading-relaxed">
              {copy.subtitle}
            </p>
            <div className="rounded-xl glass-soft p-3.5 text-xs text-foreground-secondary leading-relaxed">
              <span className="font-bold text-foreground">
                {copy.summaryLabel}{" "}
              </span>
              {copy.summary}
            </div>
          </div>

          {copy.sections.map((section) => (
            <section key={section.title} className="flex flex-col gap-2.5">
              <h2 className="text-sm sm:text-[15px] font-bold text-foreground">
                {section.title}
              </h2>
              {section.blocks.map((block, index) => {
                if (block.kind === "list") {
                  return (
                    <ul
                      key={index}
                      className="list-disc pl-5 flex flex-col gap-1.5 text-sm text-foreground-secondary leading-relaxed marker:text-primary"
                    >
                      {block.items.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  );
                }
                if (block.kind === "note") {
                  return (
                    <p
                      key={index}
                      className="rounded-xl glass-soft px-3.5 py-3 text-xs text-foreground-secondary leading-relaxed"
                    >
                      {block.text}
                    </p>
                  );
                }
                return (
                  <p
                    key={index}
                    className="text-sm text-foreground-secondary leading-relaxed"
                  >
                    {block.text}
                  </p>
                );
              })}
            </section>
          ))}

          <div className="border-t border-border pt-5 flex flex-wrap items-center gap-2 text-[11px] text-foreground-secondary">
            <span>{copy.alsoReadLabel}</span>
            <Link
              href={copy.relatedHref}
              className="font-bold text-foreground underline underline-offset-2 hover:text-primary transition-colors"
            >
              {copy.relatedLabel}
            </Link>
          </div>
        </article>
      </main>

      <LandingFooter />
    </div>
  );
}
