import { Skeleton } from "@/components/ui/skeleton";

/**
 * App-shell fallback for the initial document load (e.g. PWA cold start,
 * where start_url is /dashboard).
 *
 * This boundary sits in the root layout's children — ABOVE the async
 * (main) layout — so on a hard load React can stream this skeleton
 * immediately while the (main) layout resolves its data (auth check,
 * accounts/categories/transactions/debts for the bottom nav, ...).
 * Without it, the first paint waits for that whole data batch and the
 * PWA launcher splash (near-white background) hangs on screen.
 *
 * Page-level loading.tsx files (dashboard, budget, ...) still take over
 * once the (main) layout is ready, and when the WebAuthn app lock is
 * enabled this skeleton renders inert behind the lock cover — it holds
 * no data, so nothing is exposed before unlock.
 */
export default function RootLoading() {
  return (
    <div
      className="min-h-dvh bg-canvas text-foreground flex flex-col pb-20 md:pb-10"
      aria-busy="true"
      aria-live="polite"
    >
      {/* Desktop sidebar skeleton (mirrors BottomNav's aside) */}
      <aside
        aria-hidden="true"
        className="hidden md:flex flex-col fixed left-0 top-0 bottom-0 w-64 glass-strong z-40 select-none print:hidden p-4 gap-3"
      >
        <Skeleton className="h-10 w-32 rounded-lg" />
        <div className="flex flex-col gap-2 mt-4">
          {[1, 2, 3, 4, 5].map((i) => (
            <Skeleton key={i} className="h-10 w-full rounded-xl" />
          ))}
        </div>
      </aside>

      <main className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 md:px-8 pt-5 md:pt-7 pb-6 md:pl-72">
        <div className="flex flex-col gap-6 animate-in fade-in-50 duration-150">
          {/* Page title + subtitle */}
          <div className="flex flex-col gap-2">
            <Skeleton className="h-8 w-44 rounded-lg" />
            <Skeleton className="h-4 w-64 max-w-full rounded-md" />
          </div>

          {/* Primary card */}
          <div className="p-5 sm:p-6 rounded-xl glass flex flex-col gap-4">
            <Skeleton className="h-3 w-28 rounded-md" />
            <Skeleton className="h-9 w-52 rounded-lg" />
            <div className="grid grid-cols-2 gap-3 pt-3 border-t border-border">
              {[1, 2].map((i) => (
                <div key={i} className="flex flex-col gap-1.5">
                  <Skeleton className="h-3 w-20 rounded-md" />
                  <Skeleton className="h-5 w-24 rounded-md" />
                </div>
              ))}
            </div>
          </div>

          {/* List rows */}
          <div className="flex flex-col gap-2.5">
            {[1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className="flex min-w-0 items-center gap-3 p-3 sm:p-3.5 rounded-xl glass"
              >
                <Skeleton className="w-8 h-8 rounded-lg shrink-0" />
                <div className="flex min-w-0 flex-col gap-1.5">
                  <Skeleton className="h-3.5 w-28 rounded-md" />
                  <Skeleton className="h-2.5 w-40 rounded-md" />
                </div>
              </div>
            ))}
          </div>
        </div>
      </main>

      {/* Mobile bottom-nav skeleton (mirrors BottomNav's nav) */}
      <nav
        aria-hidden="true"
        className="fixed bottom-0 left-0 right-0 z-40 glass-strong pb-safe md:hidden print:hidden"
      >
        <div className="flex items-center justify-around px-2 py-2">
          {[1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="flex flex-col items-center gap-1.5 px-3 py-1">
              <Skeleton className="w-6 h-6 rounded-full" />
              <Skeleton className="h-2 w-8 rounded-full" />
            </div>
          ))}
        </div>
      </nav>
    </div>
  );
}
