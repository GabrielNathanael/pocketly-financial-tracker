/** Insight item shared by the on-screen insights strip and the jsPDF statement. */
export interface ReportPrintInsight {
  id: string;
  title: string;
  badge: string;
  description: string;
}

// Dynamic Auto-scale helper now lives in the shared text-scale util.
export { getCardFont } from "@/lib/utils/text-scale";

