import React from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils/cn";

/**
 * Route-transition skeletons for the utilities tools.
 *
 * Each block mirrors the real layout classes from `tool-ui.tsx`
 * (ToolShell header card, ToolSection cards, MetricTile tiles) so the
 * skeleton a user sees while a tool route loads matches that tool's
 * actual structure instead of the utilities-home launcher. Per-tool
 * `loading.tsx` files compose these blocks with counts taken from the
 * matching view (form fields, result metrics, extra sections).
 */

function ShellSkeleton({
  action,
  badge = false,
  children,
}: {
  action?: React.ReactNode;
  badge?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="w-full max-w-5xl mx-auto flex flex-col gap-5">
      {/* ToolShell header card: back button + title/description */}
      <div className="rounded-2xl bg-surface border border-border flex items-center gap-3 px-4 py-4 min-w-0">
        <Skeleton className="w-9 h-9 rounded-full shrink-0" />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <Skeleton className="h-4 w-44 max-w-full rounded-md" />
            {badge ? (
              <Skeleton className="h-4 w-20 shrink-0 rounded-full" />
            ) : null}
          </div>
          <Skeleton className="mt-1.5 h-3 w-64 max-w-full rounded-md" />
        </div>
        {action}
      </div>
      {children}
    </div>
  );
}

function SectionSkeleton({
  titled = false,
  children,
}: {
  titled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <section className="p-5 bg-surface border border-border rounded-2xl flex flex-col gap-4 min-w-0">
      {titled ? (
        <div className="flex flex-col gap-1">
          <Skeleton className="h-4 w-36 max-w-full rounded-md" />
          <Skeleton className="h-3 w-52 max-w-full rounded-md" />
        </div>
      ) : null}
      {children}
    </section>
  );
}

function FieldSkeleton() {
  return (
    <div className="flex flex-col gap-1.5 min-w-0">
      <Skeleton className="h-2.5 w-20 max-w-full rounded-md" />
      <Skeleton className="h-10 w-full rounded-xl" />
    </div>
  );
}

function MetricTileSkeleton() {
  return (
    <div className="glass-soft rounded-xl p-3.5 min-w-0">
      <Skeleton className="h-2.5 w-20 max-w-full rounded-md glass-strong" />
      <Skeleton className="mt-1.5 h-5 w-24 max-w-full rounded-md glass-strong" />
      <Skeleton className="mt-1 h-3 w-16 max-w-full rounded-md glass-strong" />
    </div>
  );
}

function metricsGridClass(count: number) {
  if (count <= 2) return "grid grid-cols-1 sm:grid-cols-2 gap-3";
  if (count === 3) return "grid grid-cols-1 sm:grid-cols-3 gap-2";
  return "grid grid-cols-2 lg:grid-cols-4 gap-2";
}

function TableBlockSkeleton({ minWidthClass = "min-w-[540px]" }: { minWidthClass?: string }) {
  // Mirrors the real schedule/projection tables: they scroll horizontally
  // on narrow viewports (`overflow-auto` wrapper + `min-w-*` table), so
  // the skeleton keeps the same min-width inside an overflow-hidden box.
  return (
    <div className="overflow-hidden rounded-xl glass-soft">
      <div className={cn("p-3 flex flex-col gap-2.5", minWidthClass)}>
        <div className="flex items-center gap-3">
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-2.5 flex-1 rounded-md glass-strong" />
          ))}
        </div>
        {[0, 1, 2, 3].map((r) => (
          <div key={r} className="flex items-center gap-3">
            <Skeleton className="h-3.5 w-8 rounded-md glass-strong shrink-0" />
            <Skeleton className="h-3.5 flex-1 rounded-md glass-strong" />
            <Skeleton className="h-3.5 flex-1 rounded-md glass-strong" />
            <Skeleton className="h-3.5 flex-1 rounded-md glass-strong" />
          </div>
        ))}
      </div>
    </div>
  );
}

function ListBlockSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <ul className="flex flex-col gap-2.5">
      {[0, 1, 2].slice(0, rows).map((i) => (
        <li
          key={i}
          className="glass-soft rounded-xl px-3.5 py-3 flex items-start justify-between gap-3 min-w-0"
        >
          <div className="flex flex-col gap-1.5 min-w-0">
            <Skeleton className="h-3.5 w-28 max-w-full rounded-md glass-strong" />
            <Skeleton className="h-2.5 w-20 max-w-full rounded-md glass-strong" />
          </div>
          <Skeleton className="h-4 w-16 rounded-md glass-strong shrink-0" />
        </li>
      ))}
    </ul>
  );
}

function CardsBlockSkeleton({ count = 3 }: { count?: number }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
      {[0, 1, 2].slice(0, count).map((i) => (
        <div key={i} className="glass-soft rounded-xl p-3.5 flex flex-col gap-2 min-w-0">
          <Skeleton className="h-3.5 w-24 max-w-full rounded-md glass-strong" />
          <Skeleton className="h-2.5 w-full rounded-md glass-strong" />
          <Skeleton className="h-2.5 w-2/3 rounded-md glass-strong" />
        </div>
      ))}
    </div>
  );
}

const CHART_BAR_HEIGHTS = [42, 68, 54, 82, 60, 74, 48, 88, 66, 56, 78, 50];

function ChartBlockSkeleton() {
  return (
    <div className="glass-soft rounded-xl p-4 flex flex-col gap-2 min-w-0">
      <div className="flex items-end gap-2 h-32 w-full">
        {CHART_BAR_HEIGHTS.map((h, i) => (
          <Skeleton
            key={i}
            className="flex-1 rounded-md glass-strong"
            // Fixed heights keep the chart block stable before data arrives.
            style={{ height: `${h}%` }}
          />
        ))}
      </div>
      <div className="flex gap-2">
        {[0, 1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-2.5 flex-1 rounded-md glass-strong" />
        ))}
      </div>
    </div>
  );
}

export type ToolExtraBlock = "table" | "list" | "cards" | "chart";

function ExtraBlock({
  kind,
  tableMinWidthClass,
}: {
  kind: ToolExtraBlock;
  tableMinWidthClass?: string;
}) {
  switch (kind) {
    case "table":
      return <TableBlockSkeleton minWidthClass={tableMinWidthClass} />;
    case "list":
      return <ListBlockSkeleton />;
    case "cards":
      return <CardsBlockSkeleton />;
    case "chart":
      return <ChartBlockSkeleton />;
  }
}

function HeroMetricSkeleton() {
  return (
    <div className="glass-soft rounded-xl p-5 min-w-0">
      <Skeleton className="h-2.5 w-28 max-w-full rounded-md glass-strong" />
      <Skeleton className="mt-2 h-8 w-44 max-w-full rounded-md glass-strong" />
      <Skeleton className="mt-1.5 h-3 w-32 max-w-full rounded-md glass-strong" />
    </div>
  );
}

function SubheadSkeleton() {
  return <Skeleton className="h-4 w-36 max-w-full rounded-md" />;
}

/**
 * Generic per-tool skeleton: ToolShell header + ONE flowing card matching
 * the merged single-section layout every tool now renders — form/controls,
 * then (behind a divider) result metrics and extra blocks (schedule table,
 * chart, list, ...), with counts matched to the tool's own view.
 *
 * `fields={0}` renders the analysis-tools pattern (Analyze button row with
 * no inputs). `extrasFirst` puts extra blocks before the metrics (e.g. a
 * list preceding its ranked summary). `heroMetric` renders a full-width
 * hero tile above the metrics grid. `badge` mirrors the ToolShell badge
 * chip (Indonesia-only tools).
 */
export function ToolLoadingSkeleton({
  fields = 4,
  metrics = 4,
  metricsClass,
  extras = [],
  extrasFirst = false,
  postExtras = [],
  headerAction = false,
  heroMetric = false,
  badge = false,
  tableMinWidthClass,
}: {
  fields?: number;
  metrics?: number;
  /** Exact metrics-grid class from the tool's view (breakpoint fidelity). */
  metricsClass?: string;
  extras?: ToolExtraBlock[];
  extrasFirst?: boolean;
  /** Extra blocks rendered after the metrics section (e.g. wishlist's
      ranked table follows its summary tiles). */
  postExtras?: ToolExtraBlock[];
  headerAction?: boolean;
  /** Render a full-width hero tile above the metrics grid. */
  heroMetric?: boolean;
  /** Render the ToolShell badge-chip skeleton next to the title. */
  badge?: boolean;
  /** Min-width of the skeleton table, matching the real table's. */
  tableMinWidthClass?: string;
}) {
  return (
    <ShellSkeleton
      badge={badge}
      action={
        headerAction ? <Skeleton className="h-9 w-9 rounded-xl shrink-0" /> : null
      }
    >
      <SectionSkeleton>
        {fields > 0 ? (
          <div className="grid sm:grid-cols-2 gap-3">
            {Array.from({ length: fields }, (_, i) => (
              <FieldSkeleton key={i} />
            ))}
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <Skeleton className="h-10 w-40 rounded-xl" />
            <Skeleton className="h-3 w-44 max-w-full rounded-md" />
          </div>
        )}

        {extrasFirst
          ? extras.map((kind, i) => (
              <div
                key={i}
                className="border-t border-border pt-4 flex flex-col gap-3 min-w-0"
              >
                <SubheadSkeleton />
                <ExtraBlock kind={kind} tableMinWidthClass={tableMinWidthClass} />
              </div>
            ))
          : null}

        {metrics > 0 || heroMetric ? (
          <div className="border-t border-border pt-4 flex flex-col gap-3 min-w-0">
            <SubheadSkeleton />
            {heroMetric ? <HeroMetricSkeleton /> : null}
            {metrics > 0 ? (
              <div className={metricsClass ?? metricsGridClass(metrics)}>
                {Array.from({ length: metrics }, (_, i) => (
                  <MetricTileSkeleton key={i} />
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        {!extrasFirst
          ? extras.map((kind, i) => (
              <div
                key={i}
                className="border-t border-border pt-4 flex flex-col gap-3 min-w-0"
              >
                <SubheadSkeleton />
                <ExtraBlock kind={kind} tableMinWidthClass={tableMinWidthClass} />
              </div>
            ))
          : null}

        {postExtras.map((kind, i) => (
          <div
            key={`post-${i}`}
            className="border-t border-border pt-4 flex flex-col gap-3 min-w-0"
          >
            <SubheadSkeleton />
            <ExtraBlock kind={kind} tableMinWidthClass={tableMinWidthClass} />
          </div>
        ))}

      </SectionSkeleton>
    </ShellSkeleton>
  );
}

/**
 * Skeleton for the legacy single-card tools (need-analysis,
 * purchase-interval, text-merge), whose views render one card instead
 * of stacked ToolSections. `variant` picks the first screen each view
 * shows on route entry:
 * - "pockets": need-analysis group list (default entry, no ?group=)
 * - "stats": need-analysis detail analyzing state
 * - "items": purchase-interval item picker (default entry)
 * - "form-list": text-merge phrase form + candidate preview area
 */
export function LegacyToolLoadingSkeleton({
  variant,
  maxWidthClass,
  headerAction = false,
}: {
  variant: "stats" | "items" | "pockets" | "form-list";
  maxWidthClass: string;
  headerAction?: boolean;
}) {
  return (
    <div className={cn("w-full mx-auto flex flex-col", maxWidthClass)}>
      <div className="rounded-2xl bg-surface border border-border flex flex-col overflow-hidden">
        {/* Header row: back button + title/description (+ action pill) */}
        <div className="px-4 py-4 flex items-center gap-3 min-w-0">
          <Skeleton className="w-9 h-9 rounded-full shrink-0" />
          <div className="flex-1 min-w-0">
            <Skeleton className="h-4 w-44 max-w-full rounded-md" />
            <Skeleton className="mt-1.5 h-3 w-56 max-w-full rounded-md" />
          </div>
          {headerAction ? (
            <Skeleton
              className={
                variant === "pockets"
                  ? // Pockets "new group" pill is icon-only on mobile
                    // (label `hidden sm:inline` in the view).
                    "h-8 w-9 sm:w-28 rounded-full shrink-0"
                  : "h-8 w-24 rounded-full shrink-0"
              }
            />
          ) : null}
        </div>

        {variant === "stats" ? (
          <>
            {/* Total + stat grid — same order/shapes as the view's own
                analyzing skeleton (need-analysis-view) so route skeleton
                hands off to the in-view one without a visible jump. */}
            <div className="px-4 py-4 flex flex-col gap-3">
              <div className="flex flex-col gap-2">
                <Skeleton className="h-3 w-24 rounded-full" />
                <Skeleton className="h-8 w-56 max-w-full rounded-lg" />
              </div>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-x-2 gap-y-2.5">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="flex flex-col gap-1.5 px-1 min-w-0">
                    <Skeleton className="h-2.5 w-20 max-w-full rounded-full" />
                    <Skeleton className="h-3.5 w-16 rounded-full" />
                  </div>
                ))}
              </div>
            </div>
            {/* Tab pills row */}
            <div className="px-4 py-4 flex gap-1.5">
              <Skeleton className="h-7 w-36 rounded-full shrink-0" />
              <Skeleton className="h-7 w-32 rounded-full shrink-0" />
            </div>
            {/* Category rows */}
            <div className="px-4 py-3 flex flex-col gap-5">
              {[0, 1, 2].map((i) => (
                <div key={i} className="flex items-center justify-between gap-3">
                  <div className="flex flex-col gap-2 min-w-0 flex-1">
                    <Skeleton className="h-3 w-44 max-w-full rounded-full" />
                    <Skeleton className="h-2.5 w-28 max-w-full rounded-full" />
                  </div>
                  <span className="flex items-center gap-2 shrink-0">
                    <Skeleton className="h-3.5 w-20 rounded-full" />
                    <Skeleton className="w-8 h-8 rounded-full" />
                  </span>
                </div>
              ))}
            </div>
          </>
        ) : variant === "pockets" ? (
          <>
            {/* Group rows: title + menu button, count chips, date/action line */}
            <div className="px-4 py-3 flex flex-col">
              {[0, 1, 2].map((i) => (
                <div key={i} className="py-3.5 flex flex-col gap-2 min-w-0">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex flex-col gap-1.5 min-w-0 flex-1">
                      <Skeleton className="h-4 w-40 max-w-full rounded-md" />
                      <Skeleton className="h-4 w-28 max-w-full rounded-md" />
                    </div>
                    <Skeleton className="w-8 h-8 rounded-full shrink-0" />
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <Skeleton className="h-4 w-16 rounded-full" />
                    <Skeleton className="h-4 w-20 rounded-full" />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <Skeleton className="h-2.5 w-20 rounded-md" />
                    <Skeleton className="h-2.5 w-16 rounded-md" />
                  </div>
                </div>
              ))}
            </div>
          </>
        ) : variant === "form-list" ? (
          <>
            {/* Phrase form: two inputs (1 col mobile, 2 col sm+) + matching
                mode segmented switch + preview button. Candidate rows and
                the fuzzy threshold slider appear only after interaction, so
                they are not part of the first-screen skeleton. */}
            <div className="px-4 py-4 flex flex-col gap-3">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <FieldSkeleton />
                <FieldSkeleton />
              </div>
              <div className="flex flex-col gap-1.5 min-w-0 sm:max-w-xs">
                <Skeleton className="h-4 w-28 max-w-full rounded-md" />
                <div className="glass-soft rounded-xl w-full p-1 grid grid-cols-2 gap-1">
                  <Skeleton className="h-11 w-full rounded-lg glass-strong" />
                  <Skeleton className="h-11 w-full rounded-lg glass-strong" />
                </div>
              </div>
              <Skeleton className="h-10 w-full sm:w-44 rounded-xl" />
            </div>
          </>
        ) : (
          <>
            {/* Search bar */}
            <div className="px-3 py-3 border-t border-border">
              <Skeleton className="h-10 w-full rounded-xl" />
            </div>
            {/* Recent item rows */}
            <div className="px-2 py-2 flex flex-col">
              {[0, 1, 2].map((i) => (
                <div
                  key={i}
                  className="flex items-center justify-between gap-3 px-3 py-2.5"
                >
                  <Skeleton className="h-4 flex-1 max-w-full rounded-full" />
                  <Skeleton className="w-4 h-4 rounded-full shrink-0" />
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
