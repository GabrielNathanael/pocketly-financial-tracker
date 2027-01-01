"use client";

import Link from "next/link";
import { type ComponentProps, useCallback, useEffect, useRef, useState } from "react";

type IntentPrefetchLinkProps = ComponentProps<typeof Link> & {
  prefetchOnTouch?: boolean;
};

export function IntentPrefetchLink(props: IntentPrefetchLinkProps) {
  const { prefetchOnTouch = true, ...linkProps } = props;
  const [prefetch, setPrefetch] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancelScheduledPrefetch = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const schedulePrefetch = useCallback(() => {
    cancelScheduledPrefetch();
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      setPrefetch(true);
    }, 120);
  }, [cancelScheduledPrefetch]);

  useEffect(() => cancelScheduledPrefetch, [cancelScheduledPrefetch]);

  return (
    <Link
      {...linkProps}
      prefetch={prefetch}
      onPointerEnter={(event) => {
        linkProps.onPointerEnter?.(event);
        if (!event.defaultPrevented && event.pointerType !== "touch") {
          schedulePrefetch();
        }
      }}
      onPointerLeave={(event) => {
        linkProps.onPointerLeave?.(event);
        cancelScheduledPrefetch();
      }}
      onFocus={(event) => {
        linkProps.onFocus?.(event);
        if (!event.defaultPrevented) setPrefetch(true);
      }}
      onTouchStart={(event) => {
        linkProps.onTouchStart?.(event);
        if (prefetchOnTouch && !event.defaultPrevented) setPrefetch(true);
      }}
    />
  );
}
