import type {
  SplitBillItem,
  SplitBillItemAssignment,
  SplitBillItemShareParticipant,
  SplitBillCharge,
  SplitBillParticipant,
  SplitBillCalculation,
  SplitBillPersonTotal,
} from "@/types/split-bill";
import { formatCurrency, getCurrencyMinorUnit } from "@/lib/utils/currency";

function roundMoney(value: number, decimals = 2): number {
  const f = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * f) / f;
}

function decimalsForCurrency(currency: string): number {
  return getCurrencyMinorUnit(currency);
}

/**
 * Bagi nominal nonnegative ke satuan terkecil mata uang secara exact.
 * Semua penerima menerima floor yang sama, lalu sisa satuan terkecil
 * diberikan satu per satu mengikuti urutan `orderedIds`. Pemanggil
 * bertanggung jawab menaruh penerima prioritas (mis. "saya") di depan.
 */
export function allocateAmountToMinorUnits(
  amount: number,
  orderedIds: string[],
  decimals: number,
): Map<string, number> {
  const result = new Map<string, number>();
  const ids = Array.from(new Set(orderedIds.filter(Boolean)));
  if (ids.length === 0) return result;
  const factor = 10 ** decimals;
  const totalMinor = Math.max(0, Math.round((Number(amount) || 0) * factor));
  const baseMinor = Math.floor(totalMinor / ids.length);
  const remainder = totalMinor - baseMinor * ids.length;
  ids.forEach((id, idx) => {
    result.set(id, (baseMinor + (idx < remainder ? 1 : 0)) / factor);
  });
  return result;
}

function sharePriorityOrder(
  participantIds: string[],
  participants: SplitBillParticipant[],
): string[] {
  const valid = new Set(participants.map((p) => p.id));
  const assignees = participantIds.filter((id) => valid.has(id));
  const me = participants.find((p) => p.is_me && assignees.includes(p.id));
  const orderedByBill = participants
    .map((p) => p.id)
    .filter((id) => assignees.includes(id));
  return me ? [me.id, ...orderedByBill.filter((id) => id !== me.id)] : orderedByBill;
}

export function getItemDiscountAmount(item: Pick<SplitBillItem, "line_subtotal" | "item_discount" | "item_discount_mode">): number {
  const line = Math.max(0, Number(item.line_subtotal) || 0);
  const raw = Number(item.item_discount) || 0;
  const mode = item.item_discount_mode === "percent" ? "percent" : "fixed";
  const disc = mode === "percent" ? (line * Math.min(Math.max(raw, 0), 100)) / 100 : Math.max(raw, 0);
  return Math.min(Math.max(disc, 0), line);
}

export function getItemNetSubtotal(item: Pick<SplitBillItem, "line_subtotal" | "item_discount" | "item_discount_mode">): number {
  const line = Math.max(0, Number(item.line_subtotal) || 0);
  return Math.max(0, line - getItemDiscountAmount(item));
}

type ChargeAmountInput = Pick<
  SplitBillCharge,
  "kind" | "amount_mode" | "amount_value"
>;

/**
 * Nominal tiap charge dalam urutan berjenjang: diskon bill-level dulu,
 * lalu service/other dari basis setelah diskon, dan pajak dari basis
 * setelah diskon ditambah service charge. Charge fixed selalu memakai
 * nominal tercantum, sama seperti yang tercetak di struk.
 */
export function computeChargeAmounts(
  itemsSubtotalNet: number,
  charges: ChargeAmountInput[],
): {
  amounts: number[];
  discounts: number;
  serviceTotal: number;
  otherTotal: number;
  taxTotal: number;
  afterDiscountBase: number;
  taxBase: number;
  adds: number;
  net: number;
} {
  const list = charges || [];
  const amounts = list.map(() => 0);
  const rawValue = (ch: ChargeAmountInput) => Number(ch.amount_value) || 0;

  let discounts = 0;
  list.forEach((ch, idx) => {
    if (ch.kind !== "discount") return;
    const amount =
      ch.amount_mode === "percent"
        ? (itemsSubtotalNet * rawValue(ch)) / 100
        : rawValue(ch);
    amounts[idx] = amount;
    discounts += amount;
  });

  const afterDiscountBase = Math.max(0, itemsSubtotalNet - discounts);
  let serviceTotal = 0;
  let otherTotal = 0;
  list.forEach((ch, idx) => {
    if (ch.kind !== "service" && ch.kind !== "other") return;
    const amount =
      ch.amount_mode === "percent"
        ? (afterDiscountBase * rawValue(ch)) / 100
        : rawValue(ch);
    amounts[idx] = amount;
    if (ch.kind === "service") serviceTotal += amount;
    else otherTotal += amount;
  });

  const taxBase = afterDiscountBase + Math.max(0, serviceTotal);
  let taxTotal = 0;
  list.forEach((ch, idx) => {
    if (ch.kind !== "tax") return;
    const amount =
      ch.amount_mode === "percent"
        ? (taxBase * rawValue(ch)) / 100
        : rawValue(ch);
    amounts[idx] = amount;
    taxTotal += amount;
  });

  const adds = serviceTotal + otherTotal + taxTotal;
  return {
    amounts,
    discounts,
    serviceTotal,
    otherTotal,
    taxTotal,
    afterDiscountBase,
    taxBase,
    adds,
    net: adds - discounts,
  };
}

export function computeBillChargesNet(
  itemsSubtotalNet: number,
  charges: ChargeAmountInput[],
): { net: number; adds: number; discounts: number } {
  const result = computeChargeAmounts(itemsSubtotalNet, charges);
  return { net: result.net, adds: result.adds, discounts: result.discounts };
}

export function calculateSplitBill(params: {
  currency: string;
  grandTotal: number;
  items: SplitBillItem[];
  participants: SplitBillParticipant[];
  assignments: SplitBillItemAssignment[];
  shareParticipants?: SplitBillItemShareParticipant[];
  charges: SplitBillCharge[];
  /** proportional = biaya dibagi sesuai nilai item; equal = semua orang bayar sama */
  splitMode?: "proportional" | "equal";
}): SplitBillCalculation {
  const decimals = decimalsForCurrency(params.currency);
  const tolerance = decimals === 0 ? 0.5 : 0.01;
  const items = params.items || [];
  const participants = params.participants || [];
  const assignments = params.assignments || [];
  const charges = params.charges || [];

  const itemsSubtotal = roundMoney(
    items.reduce((s, it) => s + getItemNetSubtotal(it), 0),
    decimals,
  );
  const itemDiscountsTotal = roundMoney(
    items.reduce((s, it) => s + getItemDiscountAmount(it), 0),
    decimals,
  );

  const chargeCalc = computeChargeAmounts(itemsSubtotal, charges);
  const chargesNet = chargeCalc.net;
  const chargesTotal = roundMoney(chargesNet, decimals);
  const computedGrandTotal = roundMoney(itemsSubtotal + chargesTotal, decimals);
  // Build per-person base (item shares)
  const perPersonMap = new Map<string, SplitBillPersonTotal>();
  for (const p of participants) {
    perPersonMap.set(p.id, {
      participant_id: p.id,
      name: p.name,
      is_me: !!p.is_me,
      items_subtotal: 0,
      charges_share: 0,
      total: 0,
      charges_breakdown: { tax: 0, service: 0, discount: 0, other: 0 },
      item_lines: [],
    });
  }

  const assignmentsByItem = new Map<string, SplitBillItemAssignment[]>();
  for (const a of assignments) {
    if (!assignmentsByItem.has(a.item_id)) assignmentsByItem.set(a.item_id, []);
    assignmentsByItem.get(a.item_id)!.push(a);
  }

  const shareParticipantsByItem = new Map<string, string[]>();
  for (const s of params.shareParticipants || []) {
    if (!perPersonMap.has(s.participant_id)) continue;
    if (!shareParticipantsByItem.has(s.item_id)) shareParticipantsByItem.set(s.item_id, []);
    const list = shareParticipantsByItem.get(s.item_id)!;
    if (!list.includes(s.participant_id)) list.push(s.participant_id);
  }

  const unassigned_item_ids: string[] = [];
  const isEqual = params.splitMode === "equal";

  for (const item of items) {
    const qty = Number(item.quantity) || 0;
    const isShareMode = item.distribution_mode === "share";
    const shareParticipantIds = sharePriorityOrder(
      shareParticipantsByItem.get(item.id) || [],
      participants,
    );

    if (!isEqual && isShareMode) {
      // Mode share memakai daftar peserta sebagai sumber kebenaran.
      // Qty per orang tetap exact (qty / n); yang dirounding hanya uang
      // ke satuan terkecil, dengan prioritas penerima sisa ke "saya"
      // bila ikut terpilih, lalu peserta lain mengikuti urutan bill.
      if (qty <= 0 || shareParticipantIds.length < 2) {
        unassigned_item_ids.push(item.id);
        continue;
      }
      if (isEqual) continue;
      const grossAmounts = allocateAmountToMinorUnits(
        Math.max(0, Number(item.line_subtotal) || 0),
        shareParticipantIds,
        decimals,
      );
      const netAmounts = allocateAmountToMinorUnits(
        getItemNetSubtotal(item),
        shareParticipantIds,
        decimals,
      );
      const shareQty = qty / shareParticipantIds.length;
      for (const participantId of shareParticipantIds) {
        const person = perPersonMap.get(participantId);
        if (!person) continue;
        const gross = grossAmounts.get(participantId) || 0;
        const amount = netAmounts.get(participantId) || 0;
        person.items_subtotal += amount;
        person.item_lines.push({
          item_id: item.id,
          name: item.name,
          share_quantity: shareQty,
          amount,
          gross_amount: gross,
          discount_amount: Math.max(0, gross - amount),
          distribution_mode: "share",
          share_count: shareParticipantIds.length,
          share_participant_ids: [...shareParticipantIds],
        });
      }
      continue;
    }

    const itemAssignments = (assignmentsByItem.get(item.id) || []).filter(
      (a) => Number(a.share_quantity) > 0 && perPersonMap.has(a.participant_id),
    );
    const assignedQty = itemAssignments.reduce(
      (s, a) => s + Number(a.share_quantity),
      0,
    );
    // Consider unassigned if quantities don't match (with small tolerance)
    // (di mode "merata" assignment per-item tidak dipakai)
    if (!isEqual && (qty <= 0 || Math.abs(assignedQty - qty) > 0.0001)) {
      unassigned_item_ids.push(item.id);
    }
    if (qty <= 0) continue;
    if (isEqual) continue;
    for (const a of itemAssignments) {
      const shareQty = Number(a.share_quantity) || 0;
      if (shareQty <= 0) continue;
      const gross = (Number(item.line_subtotal) * shareQty) / qty;
      const discount = (getItemDiscountAmount(item) * shareQty) / qty;
      const amount = gross - discount;
      const person = perPersonMap.get(a.participant_id);
      if (!person) continue;
      person.items_subtotal += amount;
      person.item_lines.push({
        item_id: item.id,
        name: item.name,
        share_quantity: shareQty,
        amount,
        gross_amount: gross,
        discount_amount: discount,
        distribution_mode: "qty",
      });
    }
  }
  // Allocate bill-level charges proportionally to each person's items_subtotal
  // (dipisah per jenis: pajak / service / diskon / lainnya)
  const perPersons = Array.from(perPersonMap.values());
  const baseSum = perPersons.reduce((s, p) => s + p.items_subtotal, 0);

  if (params.splitMode === "equal") {
    // Bagi rata: semua orang bayar sama, tanpa bergantung pada item siapa.
    const n = perPersons.length || 1;
    const itemsEach = itemsSubtotal / n;
    for (const p of perPersons) {
      p.items_subtotal = itemsEach;
      const bd = p.charges_breakdown;
      charges.forEach((ch, idx) => {
        const share = (chargeCalc.amounts[idx] || 0) / n;
        if (ch.kind === "tax") bd.tax += share;
        else if (ch.kind === "service") bd.service += share;
        else if (ch.kind === "discount") bd.discount -= share;
        else bd.other += share;
      });
      p.charges_share = bd.tax + bd.service + bd.discount + bd.other;
    }
  } else if (baseSum > 0) {
    // Alokasi per orang mengikuti urutan yang sama dengan total charge:
    // diskon bill-level proporsional item, service/other dari basis
    // setelah diskon orang tersebut, pajak dari basis itu + service-nya.
    const afterDiscountByPerson = new Map<string, number>();
    for (const p of perPersons) {
      let discountShare = 0;
      charges.forEach((ch, idx) => {
        if (ch.kind !== "discount") return;
        discountShare +=
          ((chargeCalc.amounts[idx] || 0) * p.items_subtotal) / baseSum;
      });
      afterDiscountByPerson.set(
        p.participant_id,
        Math.max(0, p.items_subtotal - discountShare),
      );
    }
    const afterDiscountSum = Array.from(
      afterDiscountByPerson.values(),
    ).reduce((s, v) => s + v, 0);

    const fixedShare = (
      amount: number,
      personBase: number,
      totalBase: number,
      itemShare: number,
    ) =>
      totalBase > 0
        ? (amount * personBase) / totalBase
        : (amount * itemShare) / baseSum;

    const serviceByPerson = new Map<string, number>();
    for (const p of perPersons) {
      const afterDiscount = afterDiscountByPerson.get(p.participant_id) || 0;
      let serviceShare = 0;
      charges.forEach((ch, idx) => {
        if (ch.kind !== "service") return;
        serviceShare +=
          ch.amount_mode === "percent"
            ? (afterDiscount * (Number(ch.amount_value) || 0)) / 100
            : fixedShare(
                chargeCalc.amounts[idx] || 0,
                afterDiscount,
                afterDiscountSum,
                p.items_subtotal,
              );
      });
      serviceByPerson.set(p.participant_id, serviceShare);
    }
    const taxBaseByPerson = new Map<string, number>();
    for (const p of perPersons) {
      taxBaseByPerson.set(
        p.participant_id,
        (afterDiscountByPerson.get(p.participant_id) || 0) +
          (serviceByPerson.get(p.participant_id) || 0),
      );
    }
    const taxBaseSum = Array.from(taxBaseByPerson.values()).reduce(
      (s, v) => s + v,
      0,
    );

    for (const p of perPersons) {
      const bd = p.charges_breakdown;
      const afterDiscount = afterDiscountByPerson.get(p.participant_id) || 0;
      const taxBase = taxBaseByPerson.get(p.participant_id) || 0;
      charges.forEach((ch, idx) => {
        const amount = chargeCalc.amounts[idx] || 0;
        if (ch.kind === "discount") {
          bd.discount -= (amount * p.items_subtotal) / baseSum;
        } else if (ch.kind === "service") {
          bd.service +=
            ch.amount_mode === "percent"
              ? (afterDiscount * (Number(ch.amount_value) || 0)) / 100
              : fixedShare(amount, afterDiscount, afterDiscountSum, p.items_subtotal);
        } else if (ch.kind === "tax") {
          bd.tax +=
            ch.amount_mode === "percent"
              ? (taxBase * (Number(ch.amount_value) || 0)) / 100
              : fixedShare(amount, taxBase, taxBaseSum, p.items_subtotal);
        } else {
          bd.other +=
            ch.amount_mode === "percent"
              ? (afterDiscount * (Number(ch.amount_value) || 0)) / 100
              : fixedShare(amount, afterDiscount, afterDiscountSum, p.items_subtotal);
        }
      });
      p.charges_share = bd.tax + bd.service + bd.discount + bd.other;
    }
  } else if (perPersons.length > 0 && chargesTotal !== 0) {
    // no item base but charges exist: split equally (per jenis)
    const n = perPersons.length;
    for (const p of perPersons) {
      const bd = p.charges_breakdown;
      charges.forEach((ch, idx) => {
        const share = (chargeCalc.amounts[idx] || 0) / n;
        if (ch.kind === "tax") bd.tax += share;
        else if (ch.kind === "service") bd.service += share;
        else if (ch.kind === "discount") bd.discount -= share;
        else bd.other += share;
      });
      p.charges_share = bd.tax + bd.service + bd.discount + bd.other;
    }
  }
  // Round and balance so sum equals target grand total
  const targetGrand = Number(params.grandTotal) || computedGrandTotal;
  for (const p of perPersons) {
    p.items_subtotal = roundMoney(p.items_subtotal, decimals);
    p.charges_breakdown.tax = roundMoney(p.charges_breakdown.tax, decimals);
    p.charges_breakdown.service = roundMoney(p.charges_breakdown.service, decimals);
    p.charges_breakdown.discount = roundMoney(p.charges_breakdown.discount, decimals);
    p.charges_breakdown.other = roundMoney(p.charges_breakdown.other, decimals);
    p.charges_share = roundMoney(
      p.charges_breakdown.tax +
        p.charges_breakdown.service +
        p.charges_breakdown.discount +
        p.charges_breakdown.other,
      decimals,
    );
    p.item_lines = p.item_lines.map((l) => ({
      ...l,
      amount: roundMoney(l.amount, decimals),
      gross_amount: roundMoney(l.gross_amount, decimals),
      discount_amount: roundMoney(l.discount_amount, decimals),
    }));
    p.total = roundMoney(p.items_subtotal + p.charges_share, decimals);
  }

  let sumTotals = roundMoney(
    perPersons.reduce((s, p) => s + p.total, 0),
    decimals,
  );
  let diff = roundMoney(targetGrand - sumTotals, decimals);
  // Adjust rounding difference on the largest share (or "me") to force balance to target.
  // Never let the adjustment push a person's total below zero.
  if (diff !== 0 && perPersons.length > 0) {
    const candidates = [
      ...(perPersons.filter((p) => p.is_me && p.total > 0)),
      ...[...perPersons].sort((a, b) => b.total - a.total),
    ];
    const adjustTarget = candidates.find((p) => p.total + diff >= 0);
    if (adjustTarget) {
      const bd = adjustTarget.charges_breakdown;
        // Masukkan selisih pembulatan ke komponen biaya terbesar (biar tetap konsisten).
      const buckets: Array<keyof typeof bd> = ["tax", "service", "other", "discount"];
      const biggest = buckets.reduce((best, k) =>
        Math.abs(bd[k]) > Math.abs(bd[best]) ? k : best,
      );
      bd[biggest] = roundMoney(bd[biggest] + diff, decimals);
      adjustTarget.charges_share = roundMoney(
        bd.tax + bd.service + bd.discount + bd.other,
        decimals,
      );
      adjustTarget.total = roundMoney(adjustTarget.items_subtotal + adjustTarget.charges_share, decimals);
      sumTotals = roundMoney(
        perPersons.reduce((s, p) => s + p.total, 0),
        decimals,
      );
      diff = roundMoney(targetGrand - sumTotals, decimals);
    }
  }

  const difference = roundMoney(targetGrand - sumTotals, decimals);
  const target_mismatch = roundMoney(targetGrand - computedGrandTotal, decimals);
  const is_balanced =
    Math.abs(difference) < tolerance &&
    Math.abs(target_mismatch) < tolerance &&
    unassigned_item_ids.length === 0;

  return {
    items_subtotal: itemsSubtotal,
    item_discounts_total: itemDiscountsTotal,
    charges_total: chargesTotal,
    computed_grand_total: computedGrandTotal,
    target_grand_total: roundMoney(targetGrand, decimals),
    per_person: perPersons,
    is_balanced,
    difference,
    target_mismatch,
    unassigned_item_ids,
  };
}

/**
 * Deskripsi "porsi saya" (dipakai buat isi transaksi yang tercatat).
 * Dipakai client & server supaya formatnya sama persis.
 */
export function buildMyPortionDescriptionFromRows(params: {
  title: string;
  items?: Array<{ id: string; name: string }>;
  assignments?: Array<{ item_id: string; participant_id: string; share_quantity: number }>;
  myId?: string | null;
}): string {
  return `Split Bill - ${params.title || "Patungan"}`.slice(0, 2000);
}

/**
 * Parse cookie UI Split Bill, contoh: "2" (step 2) atau "1e" (step 1 + mode edit).
 * Dipakai server untuk mengembalikan posisi langkah setelah refresh.
 */
export function parseSplitBillUiCookie(
  value?: string | null,
): { step: 1 | 2 | 3 | 4; editing: boolean; isEditing: boolean } | null {
  if (!value) return null;
  const m = /^([1-4])(e?)(x?)$/.exec(String(value).trim());
  if (!m) return null;
  return {
    step: Number(m[1]) as 1 | 2 | 3 | 4,
    editing: m[2] === "e",
    isEditing: m[3] === "x",
  };
}

export function formatSplitSummaryText(params: {
  title: string;
  currency: string;
  grandTotal: number;
  calc: SplitBillCalculation;
  includeBrand?: boolean;
  language?: "id" | "en";
  /** equal = semua bayar sama, qty pecahan disembunyikan */
  splitMode?: "proportional" | "equal";
}): string {
  const { title, currency, grandTotal, calc } = params;
  const lang = params.language === "en" ? "en" : "id";
  const safeCurrency = /^[A-Za-z]{3}$/.test(currency || "") ? currency.toUpperCase() : "IDR";
  // Reuse shared `formatCurrency` for symbol/locale/minor-unit consistency
  // instead of inline `Intl.NumberFormat`.
  const fmt = (n: number) => formatCurrency(n, safeCurrency);
  const fmtQty = (v: number) => {
    const n = Number(v) || 0;
    return Number.isInteger(n) ? String(n) : n.toFixed(4).replace(/\.?0+$/, "");
  };

  const lines: string[] = [];
  const titleWithMode =
    params.splitMode === "equal" ? `${title || "Pocketly"} (Equal Split)` : title || "Pocketly";
  lines.push(lang === "id" ? `Patungan - ${titleWithMode}` : `Split Bill - ${titleWithMode}`);
  lines.push(`Total: ${fmt(grandTotal)}`);
  lines.push("");
  for (const p of calc.per_person) {
    lines.push(`${p.name}: ${fmt(p.total)}`);
    for (const l of p.item_lines) {
      const label =
        params.splitMode === "equal"
          ? l.name
          : l.distribution_mode === "share"
            ? lang === "en"
              ? `${l.name} (shared with ${l.share_count || 0} people)`
              : `${l.name} (berbagi dengan ${l.share_count || 0} orang)`
            : `${l.name} x${fmtQty(l.share_quantity)}`;
      lines.push(`  - ${label}: ${fmt(l.amount)}`);
    }
    if (Math.abs(p.charges_share) > 0.0001) {
      lines.push(
        lang === "id"
          ? `  - Pajak/Service/Diskon/biaya: ${fmt(p.charges_share)}`
          : `  - Tax/Service/Discount/charges: ${fmt(p.charges_share)}`,
      );
    }
  }
  if (params.includeBrand !== false) {
    lines.push("");
    lines.push(lang === "id" ? "Dihitung dengan Pocketly" : "Calculated with Pocketly");
  }
  return lines.join("\n");
}
