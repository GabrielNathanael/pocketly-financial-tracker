/**
 * Rekonsiliasi baris diskon hasil OCR struk dengan total yang tercetak.
 *
 * Struk sering mencetak baris ringkasan ("Total Diskon", "Anda hemat") yang
 * isinya persis jumlah diskon per item. Kalau baris itu ikut masuk charges,
 * diskonnya terpotong dua kali. Helper ini mencoba dua bacaan:
 *   A. charges dipakai apa adanya   -> itemsNet + chargesNet
 *   B. charge diskon fixed dibuang  -> A + total diskon fixed
 * dan hanya membuang charge diskon kalau bacaan B cocok dengan total struk,
 * bacaan A tidak, DAN nominalnya sama dengan jumlah diskon item.
 *
 * Dependency-free (konvensi repo) supaya bisa dites dengan
 * `node --experimental-strip-types` seperti helper murni lainnya.
 */

export interface ScannedChargeLike {
  kind: string;
  amount_mode: "percent" | "fixed";
  amount_value: number;
}

export interface ReconcileScanInput<C extends ScannedChargeLike> {
  charges: C[];
  /** Total net semua baris item (setelah diskon per item). */
  itemsNet: number;
  /** Total diskon per item yang sudah tercermin di itemsNet. */
  itemDiscounts: number;
  /** Net charges dari mesin hitung yang sama dengan Split Bill. */
  chargesNet: number;
  /** Total bayar tercetak di struk (0 kalau tidak terbaca). */
  printedTotal: number;
  /** Toleransi pembulatan (default 0.5 satuan mata uang). */
  tolerance?: number;
}

export interface ReconcileScanResult<C extends ScannedChargeLike> {
  charges: C[];
  /** Nominal charge diskon fixed yang dibuang karena ternyata rekap. */
  droppedDiscount: number;
  /** Total tercetak tidak cocok dengan kedua bacaan; tidak ada yang diubah. */
  mismatch: boolean;
}

export function reconcileScanCharges<C extends ScannedChargeLike>(
  input: ReconcileScanInput<C>,
): ReconcileScanResult<C> {
  const charges = Array.isArray(input.charges) ? input.charges : [];
  const itemsNet = Math.max(0, Number(input.itemsNet) || 0);
  const itemDiscounts = Math.max(0, Number(input.itemDiscounts) || 0);
  const chargesNet = Number(input.chargesNet) || 0;
  const printedTotal = Number(input.printedTotal) || 0;
  const tolerance = Math.max(0, Number(input.tolerance) || 0) || 0.5;

  let fixedDiscount = 0;
  for (const charge of charges) {
    if (charge.kind === "discount" && charge.amount_mode !== "percent") {
      fixedDiscount += Math.max(0, Number(charge.amount_value) || 0);
    }
  }

  const withCharges = itemsNet + chargesNet;
  const withoutDiscount = withCharges + fixedDiscount;
  const matches = (value: number) =>
    Math.abs(value - printedTotal) <= tolerance + 1e-6;

  const isSummary =
    printedTotal > 0 &&
    fixedDiscount > 0 &&
    itemDiscounts > 0 &&
    Math.abs(fixedDiscount - itemDiscounts) <= tolerance + 1e-6 &&
    matches(withoutDiscount) &&
    !matches(withCharges);

  if (isSummary) {
    return {
      charges: charges.filter(
        (charge) =>
          !(charge.kind === "discount" && charge.amount_mode !== "percent"),
      ),
      droppedDiscount: fixedDiscount,
      mismatch: false,
    };
  }

  return {
    charges,
    droppedDiscount: 0,
    mismatch:
      printedTotal > 0 && !matches(withCharges) && !matches(withoutDiscount),
  };
}
