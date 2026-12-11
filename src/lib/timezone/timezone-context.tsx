'use client';

import React, { createContext, useContext, useMemo } from "react";
import {
  DEFAULT_TIME_ZONE,
  getTodayDateStringInTimeZone,
  isValidTimeZone,
} from "@/lib/utils/date";

/**
 * The ONE effective timezone for this session, resolved on the server
 * (manual Settings choice → last detected device zone → cookie → UTC)
 * and handed to every client component. Client date math must use this
 * instead of the browser's local timezone so server-filtered calendar
 * days and client-rendered calendar days can never disagree.
 */
const TimeZoneContext = createContext<string>(DEFAULT_TIME_ZONE);

export function TimezoneProvider({
  timeZone,
  children,
}: {
  timeZone?: string | null;
  children: React.ReactNode;
}) {
  const value = timeZone && isValidTimeZone(timeZone) ? timeZone : DEFAULT_TIME_ZONE;
  return <TimeZoneContext.Provider value={value}>{children}</TimeZoneContext.Provider>;
}

export function useTimeZone(): string {
  return useContext(TimeZoneContext);
}

/** Today's YYYY-MM-DD in the effective timezone (recomputed when it changes). */
export function useTodayDateStringInTimeZone(): string {
  const timeZone = useTimeZone();
  return useMemo(() => getTodayDateStringInTimeZone(timeZone), [timeZone]);
}
