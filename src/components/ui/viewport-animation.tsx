"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

interface ViewportAnimationProps {
  children: (isInViewport: boolean) => ReactNode;
  className: string;
  resetKey?: string | number;
}

export function ViewportAnimation({
  children,
  className,
  resetKey,
}: ViewportAnimationProps) {
  const elementRef = useRef<HTMLDivElement>(null);
  const [viewportState, setViewportState] = useState({
    resetKey,
    hasEnteredViewport: false,
  });
  const hasEnteredViewport =
    viewportState.resetKey === resetKey && viewportState.hasEnteredViewport;

  useEffect(() => {
    const element = elementRef.current;
    if (!element) return;

    if (!("IntersectionObserver" in window)) return;

    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) {
        setViewportState({ resetKey, hasEnteredViewport: true });
        observer.disconnect();
      }
    });

    observer.observe(element);
    return () => observer.disconnect();
  }, [resetKey]);

  return (
    <div ref={elementRef} className={className}>
      {children(hasEnteredViewport)}
    </div>
  );
}
