import test from "node:test";
import assert from "node:assert/strict";
import { reconcileScanCharges } from "../src/lib/ocr/reconcile-scan.ts";

// Struk DS Nagoya Batam:
// 6 item berdiskon (total diskon item 27.000), subtotal tercetak 199.600,
// baris "Total Diskon -27.000" (rekap), total bayar 172.600.
const NAGOYA_ITEMS_NET = 172_600;
const NAGOYA_ITEM_DISCOUNTS = 27_000;

test("baris rekap 'Total Diskon' dibuang saat bacaan tanpa charge cocok dengan total", () => {
  const result = reconcileScanCharges({
    charges: [
      { name: "", kind: "discount", amount_mode: "fixed", amount_value: 27_000 },
    ],
    itemsNet: NAGOYA_ITEMS_NET,
    itemDiscounts: NAGOYA_ITEM_DISCOUNTS,
    chargesNet: -27_000,
    printedTotal: 172_600,
    tolerance: 1,
  });

  assert.deepEqual(result.charges, []);
  assert.equal(result.droppedDiscount, 27_000);
  assert.equal(result.mismatch, false);
});

test("voucher global asli dipertahankan karena hanya bacaan dengan charge yang cocok", () => {
  const voucher = {
    name: "",
    kind: "discount",
    amount_mode: "fixed",
    amount_value: 20_000,
  };
  const result = reconcileScanCharges({
    charges: [voucher],
    itemsNet: NAGOYA_ITEMS_NET,
    itemDiscounts: NAGOYA_ITEM_DISCOUNTS,
    chargesNet: -20_000,
    printedTotal: 152_600,
    tolerance: 1,
  });

  assert.deepEqual(result.charges, [voucher]);
  assert.equal(result.droppedDiscount, 0);
  assert.equal(result.mismatch, false);
});

test("tidak menebak saat dua bacaan sama-sama tidak cocok dengan total", () => {
  const charges = [
    { name: "", kind: "discount", amount_mode: "fixed", amount_value: 27_000 },
    { name: "", kind: "tax", amount_mode: "fixed", amount_value: 10_000 },
  ];
  const result = reconcileScanCharges({
    charges,
    itemsNet: NAGOYA_ITEMS_NET,
    itemDiscounts: NAGOYA_ITEM_DISCOUNTS,
    chargesNet: -17_000,
    printedTotal: 160_000,
    tolerance: 1,
  });

  assert.deepEqual(result.charges, charges);
  assert.equal(result.droppedDiscount, 0);
  assert.equal(result.mismatch, true);
});

test("charge diskon persen tidak pernah dibuang", () => {
  const percentDiscount = {
    name: "",
    kind: "discount",
    amount_mode: "percent",
    amount_value: 10,
  };
  const result = reconcileScanCharges({
    charges: [percentDiscount],
    itemsNet: 90_000,
    itemDiscounts: 5_000,
    chargesNet: -9_000,
    printedTotal: 81_000,
    tolerance: 1,
  });

  assert.deepEqual(result.charges, [percentDiscount]);
  assert.equal(result.droppedDiscount, 0);
  assert.equal(result.mismatch, false);
});

test("beberapa baris diskon fixed yang totalnya sama dengan diskon item ikut dibuang", () => {
  const result = reconcileScanCharges({
    charges: [
      { name: "", kind: "discount", amount_mode: "fixed", amount_value: 20_000 },
      { name: "", kind: "discount", amount_mode: "fixed", amount_value: 7_000 },
    ],
    itemsNet: 80_000,
    itemDiscounts: 27_000,
    chargesNet: -27_000,
    printedTotal: 80_000,
    tolerance: 1,
  });

  assert.deepEqual(result.charges, []);
  assert.equal(result.droppedDiscount, 27_000);
});

test("total tidak terbaca: tidak ada yang diubah dan tidak ditandai mismatch", () => {
  const charges = [
    { name: "", kind: "service", amount_mode: "fixed", amount_value: 8_288 },
  ];
  const result = reconcileScanCharges({
    charges,
    itemsNet: 141_000,
    itemDiscounts: 0,
    chargesNet: 8_288,
    printedTotal: 0,
    tolerance: 1,
  });

  assert.deepEqual(result.charges, charges);
  assert.equal(result.droppedDiscount, 0);
  assert.equal(result.mismatch, false);
});

test("toleransi pembulatan tetap membuang rekap saat ada selisih minor", () => {
  const result = reconcileScanCharges({
    charges: [
      { name: "", kind: "discount", amount_mode: "fixed", amount_value: 27_000 },
    ],
    itemsNet: 172_599.6,
    itemDiscounts: 27_000,
    chargesNet: -27_000,
    printedTotal: 172_600,
    tolerance: 1,
  });

  assert.deepEqual(result.charges, []);
});
