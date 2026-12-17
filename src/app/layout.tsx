import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import { Plus_Jakarta_Sans, Geist_Mono } from "next/font/google";
import { ThemeProvider } from "@/components/layout/theme-provider";
import { TimezoneProvider } from "@/lib/timezone/timezone-context";
import { getUserTimeZone } from "@/lib/utils/timezone-server";
import { LanguageProvider } from "@/lib/i18n/language-context";
import { UndoProvider } from "@/lib/context/undo-context";
import { UndoSnackbar } from "@/components/ui/undo-snackbar";
import { Toaster } from "sonner";
import { Analytics } from "@vercel/analytics/next";
import { PwaRegister } from "@/components/pwa/pwa-register";
import { TimezoneCookieSync } from "@/components/layout/timezone-cookie-sync";
import { PinnedTemplatesAuthSync } from "@/lib/storage/pinned-templates-auth-sync";
import { AppLockGate } from "@/components/app-lock/app-lock-gate";
import { IOS_SPLASH_IMAGES } from "@/lib/pwa/ios-splash";
import "./globals.css";

const jakartaSans = Plus_Jakarta_Sans({
  subsets: ["latin"],
  variable: "--font-jakarta",
  display: "swap",
  weight: ["400", "500", "600", "700", "800"],
});

const geistMono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-geist-mono",
  display: "swap",
  weight: ["400", "500", "600", "700"],
});

// Runs before the rest of the body paints so the celestial tokens (and the
// app-lock cover) are already in the user's theme: no light flash for dark
// mode users, no dark flash for light mode users.
const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem('pocketly_theme');var d=t==='dark'||((!t||t==='system')&&window.matchMedia('(prefers-color-scheme: dark)').matches);if(d)document.documentElement.classList.add('dark');}catch(e){}})();`;

const BASE_URL = "https://pocketly.gabrielnathanael.com";
const SITE_TITLE = "Pocketly — Personal Financial Ledger by Gabriel Nathanael";
const SITE_DESCRIPTION =
  "Precision personal finance and multi-currency liquidity management platform built by Gabriel Nathanael.";
// Bump the ?v= suffix on every /favicon/* URL when the artwork in
// public/favicon/ changes: browsers (tab favicon) and PWA install caches
// key off the URL, so a same-path file swap alone can stay stale.
const OG_IMAGE_URL = `${BASE_URL}/favicon/android-chrome-512x512.png?v=2`;

export const metadata: Metadata = {
  metadataBase: new URL(BASE_URL),
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
  alternates: { canonical: BASE_URL },
  robots: { index: true, follow: true },
  icons: {
    icon: [
      { url: "/favicon/favicon.ico?v=2" },
      { url: "/favicon/favicon-16x16.png?v=2", sizes: "16x16", type: "image/png" },
      { url: "/favicon/favicon-32x32.png?v=2", sizes: "32x32", type: "image/png" },
    ],
    shortcut: "/favicon/favicon.ico?v=2",
    apple: [
      {
        url: "/favicon/apple-touch-icon.png?v=2",
        sizes: "180x180",
        type: "image/png",
      },
    ],
  },
  manifest: "/manifest.webmanifest",
  openGraph: {
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    url: BASE_URL,
    siteName: "Pocketly",
    images: [
      {
        url: OG_IMAGE_URL,
        width: 512,
        height: 512,
        alt: "Pocketly logo",
        type: "image/png",
      },
    ],
    type: "website",
  },
  twitter: {
    card: "summary",
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    images: [OG_IMAGE_URL],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Pocketly",
    startupImage: IOS_SPLASH_IMAGES,
  },
  // Next emits the standard `mobile-web-app-capable`; iOS launch images are
  // historically keyed off the Apple-prefixed meta, so emit that one too.
  other: {
    "apple-mobile-web-app-capable": "yes",
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#F8F4FD" },
    { media: "(prefers-color-scheme: dark)", color: "#1A1426" },
  ],
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  interactiveWidget: "resizes-content",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const cookieStore = await cookies();
  const appLockHint = cookieStore.get("pocketly_app_lock")?.value === "1";
  // Language cookie (written by LanguageProvider.setLanguage) so SSR and
  // the first client render use the same translations — see
  // language-context.tsx. Absent for first-time / pre-cookie users; the
  // provider migrates their localStorage value and writes the cookie.
  const langHint = cookieStore.get("pocketly_lang")?.value;
  const initialLanguage =
    langHint === "id" || langHint === "en" ? langHint : undefined;
  const initialTimeZone = await getUserTimeZone();

  return (
    <html
      lang={initialLanguage ?? "id"}
      className={`${jakartaSans.variable} ${geistMono.variable}`}
      suppressHydrationWarning
    >
      <body className="min-h-dvh bg-canvas text-foreground font-sans antialiased selection:bg-primary selection:text-primary-foreground">
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        <ThemeProvider>
          <TimezoneProvider timeZone={initialTimeZone}>
          <LanguageProvider initialLanguage={initialLanguage}>
            <UndoProvider>
              <AppLockGate initialLocked={appLockHint}>
                {children}
                <UndoSnackbar />
                <Toaster
                  position="top-center"
                  closeButton
                  toastOptions={{
                    className: "!font-sans !text-xs !rounded-xl !shadow-xl",
                    classNames: {
                      success:
                        "!bg-success-muted !text-foreground !border-success/40",
                      warning:
                        "!bg-warning-muted !text-foreground !border-warning/40",
                      error:
                        "!bg-destructive-muted !text-foreground !border-destructive/40",
                      info: "!bg-info-muted !text-foreground !border-info/40",
                      actionButton:
                        "!bg-foreground !text-canvas !border-foreground",
                    },
                  }}
                />
              </AppLockGate>
            </UndoProvider>
          </LanguageProvider>
          </TimezoneProvider>
        </ThemeProvider>
        <PinnedTemplatesAuthSync />
        <TimezoneCookieSync />
        <Analytics />
        <PwaRegister />
      </body>
    </html>
  );
}
