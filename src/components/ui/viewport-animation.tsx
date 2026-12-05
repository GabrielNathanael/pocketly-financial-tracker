"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

interface ViewportAnimationProps {
  children: (isInViewport: boolean) => ReactNode;
  className: string;
}

export function ViewportAnimation({
  children,
  className,
}: ViewportAnimationProps) {
  const elementRef = useRef<HTMLDivElement>(null);
  const [hasEnteredViewport, setHasEnteredViewport] = useState(false);

  useEffect(() => {
    const element = elementRef.current;
    if (!element) return;

    if (!("IntersectionObserver" in window)) return;

    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) {
        setHasEnteredViewport(true);
        observer.disconnect();
      }
    });

    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={elementRef} className={className}>
      {children(hasEnteredViewport)}
    </div>
  );
}
