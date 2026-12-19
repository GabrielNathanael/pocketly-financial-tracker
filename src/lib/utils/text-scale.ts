/**
 * Auto-scale helper for KPI card amounts: the longer the formatted value,
 * the smaller the font, so numbers never wrap mid-digit inside narrow cards.
 */
export function getCardFont(strLen: number) {
  if (strLen > 18) return "text-[11px] sm:text-xs";
  if (strLen > 13) return "text-xs sm:text-sm";
  return "text-sm sm:text-base";
}
