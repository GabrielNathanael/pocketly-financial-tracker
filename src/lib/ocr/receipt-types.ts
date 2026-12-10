export interface ParsedReceiptItem {
  name: string;
  quantity: string;
  price: string;
  /**
   * Line total AS PRINTED on the receipt (rightmost column, already
   * rounded by the POS), after any per-line discount the server could
   * read. Transcribed from the receipt, NOT calculated as
   * quantity * price. Optional: older OCR results / manual items
   * won't have it, in which case callers fall back to quantity * price.
   */
  subtotal?: string;
}

export interface ParsedReceiptCharge {
  /** Label khusus hanya untuk kind "other"; kosong untuk tax/service/discount. */
  name: string;
  kind: "tax" | "service" | "discount" | "other";
  amount_mode: "percent" | "fixed";
  amount_value: number;
}

export interface ParsedReceipt {
  amount: number;
  description: string;
  date?: string;
  /** Detected currency code from AI (ISO 4217). Caller may ignore and use account currency. */
  currency?: string;
  items: ParsedReceiptItem[];
  /** Bill-level charges (tax/service/discount/other) read from the receipt footer. */
  charges?: ParsedReceiptCharge[];
  rawText: string;
}
