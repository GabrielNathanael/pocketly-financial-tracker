/** Insight item shared by the on-screen insights strip and the jsPDF statement. */
export interface ReportPrintInsight {
  id: string;
  title: string;
  badge: string;
  description: string;
}

// Dynamic Auto-scale helper
export function getCardFont(strLen: number) {
  if (strLen > 18) return "text-[11px] sm:text-xs";
  if (strLen > 13) return "text-xs sm:text-sm";
  return "text-sm sm:text-base";
}
