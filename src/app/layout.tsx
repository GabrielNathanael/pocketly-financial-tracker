import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import { Plus_Jakarta_Sans, Geist_Mono } from "next/font/google";
import { ThemeProvider } from "@/components/layout/theme-provider";
import { LanguageProvider } from "@/lib/i18n/language-context";
import { UndoProvider } from "@/lib/context/undo-context";
import { UndoSnackbar } from "@/components/ui/undo-snackbar";
import { Toaster } from "sonner";
import { Analytics } from "@vercel/analytics/next";
import { PwaRegister } from "@/components/pwa/pwa-register";
import { PrivacyScreen } from "@/components/pwa/privacy-screen";
import { TimezoneCookieSync } from "@/components/layout/timezone-cookie-sync";
import { PinnedTemplatesAuthSync } from "@/lib/storage/pinned-templates-auth-sync";
import { AppLockGate } from "@/components/app-lock/app-lock-gate";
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

const BASE_URL = "https://pocketly.gabrielnathanael.com";

export const metadata: Metadata = {
  metadataBase: new URL(BASE_URL),
  title: "Pocketly — Personal Financial Ledger by Gabriel Nathanael",
  description:
    "Precision personal finance and multi-currency liquidity management platform built by Gabriel Nathanael.",
  alternates: { canonical: BASE_URL },
  robots: { index: true, follow: true },
  icons: {
    icon: [
      { url: "/favicon/favicon.ico" },
      { url: "/favicon/favicon-16x16.png", sizes: "16x16", type: "image/png" },
      { url: "/favicon/favicon-32x32.png", sizes: "32x32", type: "image/png" },
    ],
    shortcut: "/favicon/favicon.ico",
    apple: [
      {
        url: "/favicon/apple-touch-icon.png",
        sizes: "180x180",
        type: "image/png",
      },
    ],
  },
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Pocketly",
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

  return (
    <html
      lang="id"
      className={`${jakartaSans.variable} ${geistMono.variable}`}
      suppressHydrationWarning
    >
      <body className="min-h-dvh bg-canvas text-foreground font-sans antialiased selection:bg-primary selection:text-primary-foreground">
        <ThemeProvider>
          <LanguageProvider>
            <PrivacyScreen />
            <UndoProvider>
              <AppLockGate initialLocked={appLockHint}>
                {children}
                <UndoSnackbar />
                <Toaster
                  position="top-center"
                  richColors
                  closeButton
                  toastOptions={{
                    className: "!font-sans !text-xs !rounded-xl !shadow-xl",
                  }}
                />
              </AppLockGate>
            </UndoProvider>
          </LanguageProvider>
        </ThemeProvider>
        <PinnedTemplatesAuthSync />
        <TimezoneCookieSync />
        <Analytics />
        <PwaRegister />
      </body>
    </html>
  );
}
