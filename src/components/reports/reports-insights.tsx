"use client";

import { useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { TrendingUp } from "lucide-react";
import { useLanguage } from "@/lib/i18n/language-context";
import { cn } from "@/lib/utils/cn";
import type { ReportPrintInsight } from "@/components/reports/reports-helpers";

const INSIGHTS_PER_SLIDE = 4;

export interface ReportsInsightItem extends ReportPrintInsight {
  icon: ReactNode;
  containerClassName: string;
  iconBoxClassName: string;
  badgeClassName: string;
}

interface ReportsInsightsProps {
  smartInsights: ReportsInsightItem[];
  insightSlideIdx: number;
  onInsightSlideChange: Dispatch<SetStateAction<number>>;
  /** Currency lens switcher rendered where the section subtitle used to be. */
  currencySwitcher?: ReactNode;
}

export function ReportsInsights({
  smartInsights,
  insightSlideIdx,
  onInsightSlideChange,
  currencySwitcher,
}: ReportsInsightsProps) {
  const { t } = useLanguage();
  const [dragStartX, setDragStartX] = useState<number | null>(null);
  const [dragOffset, setDragOffset] = useState(0);

  const totalSlides = Math.ceil(smartInsights.length / INSIGHTS_PER_SLIDE);
  const safeIdx =
    totalSlides > 0 ? Math.min(insightSlideIdx, totalSlides - 1) : 0;
  const isDragging = dragStartX !== null;

  const endDrag = (clientX: number) => {
    if (dragStartX === null) return;
    const dx = clientX - dragStartX;
    if (dx < -40) {
      onInsightSlideChange((i) => Math.min(totalSlides - 1, i + 1));
    } else if (dx > 40) {
      onInsightSlideChange((i) => Math.max(0, i - 1));
    }
    setDragStartX(null);
    setDragOffset(0);
  };

  return (
    <>
        {/* Smart Financial Insights & Highlights Section */}
        <div className="p-5 glass rounded-xl flex flex-col gap-3.5 min-w-0">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
            <div className="flex items-center gap-2">
              <div className="glass-soft w-6 h-6 rounded-md flex items-center justify-center text-foreground shrink-0">
                <TrendingUp className="w-3.5 h-3.5" />
              </div>
              <h2 className="text-xs font-bold uppercase tracking-wider text-foreground">
                {t.reports.smartInsightsTitle}
              </h2>
            </div>
            {currencySwitcher}
          </div>

          {smartInsights.length === 0 ? (
            <div className="py-6 text-center text-xs text-foreground-secondary">
              {t.reports.noInsightsDesc}
            </div>
          ) : (
            <>
              <div
                className="overflow-hidden touch-pan-y select-none cursor-grab active:cursor-grabbing"
                onPointerDown={(e) => {
                  if (e.pointerType === "mouse" && e.button !== 0) return;
                  setDragStartX(e.clientX);
                  try {
                    e.currentTarget.setPointerCapture(e.pointerId);
                  } catch {
                    setDragStartX(e.clientX);
                  }
                }}
                onPointerMove={(e) => {
                  if (dragStartX === null) return;
                  setDragOffset(e.clientX - dragStartX);
                }}
                onPointerUp={(e) => endDrag(e.clientX)}
                onPointerCancel={() => {
                  setDragStartX(null);
                  setDragOffset(0);
                }}
              >
                <div
                  className={cn(
                    "flex",
                    !isDragging && "transition-transform duration-300 ease-out",
                  )}
                  style={{
                    transform: `translateX(calc(-${safeIdx * 100}% + ${dragOffset}px))`,
                  }}
                >
                  {Array.from({ length: totalSlides }).map((_, slideIdx) => (
                    <div
                      key={slideIdx}
                      className="grid w-full shrink-0 grid-cols-1 content-start gap-3 md:grid-cols-2"
                    >
                      {smartInsights
                        .slice(
                          slideIdx * INSIGHTS_PER_SLIDE,
                          slideIdx * INSIGHTS_PER_SLIDE + INSIGHTS_PER_SLIDE,
                        )
                        .map((insight) => (
                          <div
                            key={insight.id}
                            className={cn(
                              "glass-soft p-3.5 rounded-xl flex flex-col justify-between gap-2.5 transition-all",
                              insight.containerClassName,
                            )}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <div
                                  className={cn(
                                    "w-6 h-6 rounded-lg flex items-center justify-center shrink-0",
                                    insight.iconBoxClassName,
                                  )}
                                >
                                  {insight.icon}
                                </div>
                                <h3 className="text-xs font-bold text-foreground truncate">
                                  {insight.title}
                                </h3>
                              </div>
                              <span
                                className={cn(
                                  "text-[10px] font-bold font-mono px-2 py-0.5 rounded-md shrink-0 uppercase tracking-wider",
                                  insight.badgeClassName,
                                )}
                              >
                                {insight.badge}
                              </span>
                            </div>

                            <p className="text-xs text-foreground-secondary leading-relaxed">
                              {insight.description}
                            </p>
                          </div>
                        ))}
                    </div>
                  ))}
                </div>
              </div>

              {totalSlides > 1 && (
                <div className="flex items-center justify-center gap-1.5 pt-1">
                  {Array.from({ length: totalSlides }).map((_, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => onInsightSlideChange(i)}
                      aria-label={`Slide ${i + 1}`}
                      className={cn(
                        "h-1.5 rounded-full transition-all",
                        i === safeIdx ? "w-5 bg-primary" : "w-1.5 bg-border",
                      )}
                    />
                  ))}
                </div>
              )}
            </>
          )}
        </div>
    </>
  );
}
