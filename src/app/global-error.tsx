"use client";

import React, { useEffect, useSyncExternalStore } from "react";

// global-error has no providers, so read the device language as an external
// value: server snapshot = app default (Indonesian), client snapshot = device.
const subscribeLanguage = () => () => {};
const getLanguageSnapshot = () =>
  typeof navigator === "undefined"
    ? true
    : navigator.language.toLowerCase().startsWith("id");
const getLanguageServerSnapshot = () => true;

/**
 * Last-resort boundary: it replaces the root layout, so global CSS, fonts and
 * providers are NOT available here. Every style is inline on purpose.
 */
export default function GlobalError({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  const isId = useSyncExternalStore(
    subscribeLanguage,
    getLanguageSnapshot,
    getLanguageServerSnapshot,
  );

  return (
    <html lang={isId ? "id" : "en"}>
      <body
        style={{
          margin: 0,
          minHeight: "100dvh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: 24,
          boxSizing: "border-box",
          backgroundColor: "#F8F4FD",
          backgroundImage:
            "radial-gradient(40rem 28rem at 5% -10%, rgba(196,164,235,0.35), transparent 70%), radial-gradient(36rem 26rem at 100% 0%, rgba(160,205,240,0.30), transparent 70%), radial-gradient(34rem 26rem at 50% 100%, rgba(244,190,220,0.28), transparent 72%)",
          color: "#2B2140",
          fontFamily:
            "system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
        }}
      >
        <main
          style={{
            width: "100%",
            maxWidth: 380,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 16,
            textAlign: "center",
            padding: "32px 24px",
            borderRadius: 24,
            border: "1px solid rgba(123,82,168,0.18)",
            background:
              "linear-gradient(180deg, rgba(255,255,255,0.88), rgba(255,255,255,0.66))",
            boxShadow: "0 18px 50px rgba(70,45,110,0.14)",
          }}
        >
          <div
            aria-hidden="true"
            style={{
              width: 56,
              height: 56,
              borderRadius: 18,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              background: "linear-gradient(135deg, #9B6FD0, #7B52A8)",
              color: "#fff",
              fontSize: 26,
              fontWeight: 900,
              letterSpacing: "-0.04em",
              boxShadow: "0 8px 22px rgba(123,82,168,0.32)",
            }}
          >
            P
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, letterSpacing: "-0.02em" }}>
              {isId ? "Ada yang error" : "Something went wrong"}
            </h1>
            <p style={{ margin: 0, fontSize: 13, lineHeight: 1.6, color: "#6B5C84" }}>
              {isId
                ? "Aplikasi gagal memuat bagian ini. Coba lagi atau buka ulang dari dashboard."
                : "The app failed to load this part. Try again or reopen it from the dashboard."}
            </p>
          </div>

          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 8,
              width: "100%",
              marginTop: 4,
            }}
          >
            <button
              type="button"
              onClick={() => retry()}
              style={{
                width: "100%",
                height: 42,
                border: "none",
                borderRadius: 12,
                cursor: "pointer",
                background: "linear-gradient(135deg, #9B6FD0, #7B52A8)",
                color: "#fff",
                fontSize: 13,
                fontWeight: 700,
                boxShadow: "0 8px 20px rgba(123,82,168,0.28)",
              }}
            >
              {isId ? "Coba Lagi" : "Try Again"}
            </button>
            <a
              href="/dashboard"
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                width: "100%",
                height: 42,
                boxSizing: "border-box",
                borderRadius: 12,
                border: "1px solid rgba(123,82,168,0.25)",
                color: "#4B3A66",
                fontSize: 13,
                fontWeight: 700,
                textDecoration: "none",
                background: "rgba(255,255,255,0.6)",
              }}
            >
              {isId ? "Ke Dashboard" : "Go to Dashboard"}
            </a>
          </div>
        </main>
      </body>
    </html>
  );
}
