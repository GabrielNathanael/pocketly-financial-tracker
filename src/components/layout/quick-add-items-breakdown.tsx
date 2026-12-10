"use client";

import {
  AlertCircle,
  Check,
  Eye,
  Pencil,
  Percent,
  Plus,
  Trash2,
} from "lucide-react";
import { NumberInput } from "@/components/ui/number-input";
import { MoneyValue } from "@/components/ui/money-display";
import { getDiscountedTotal } from "./quick-add-calc";
import {
  getItemBaseTotal as getSharedItemBaseTotal,
  getItemMyTotal,
  getItemTotal as getSharedItemTotal,
  hasItemDiscount as hasSharedItemDiscount,
} from "@/lib/utils/transaction-items";
import { useLanguage } from "@/lib/i18n/language-context";
import { cn } from "@/lib/utils/cn";
import { TransactionChargesSection } from "@/components/transactions/transaction-charges-section";
import {
  computeTransactionCharges,
  type TransactionChargeRow,
} from "@/lib/utils/transaction-charges";

export interface ItemRow {
  name: string;
  quantity: string;
  price: string;
  /**
   * Printed line total from OCR (already rounded by POS).
   * If present, it wins over quantity * price so weighed items
   * (e.g. 0.414 x 24.900 = 10.308,6 on paper 10.309) match the receipt.
   * Cleared whenever user edits quantity / price.
   */
  subtotal?: string;
  /** Number of people sharing this line item (patungan). */
  shareCount?: string;
  /** User's own portion (manual/rounded override). */
  mySubtotal?: string;
}

interface QuickAddItemsDrawerHeaderProps {
  isItemsPreview: boolean;
  itemsCount: number;
  canPreview: boolean;
  onEditItems: () => void;
  onAddItem: () => void;
  onPreviewItems: () => void;
}

export function QuickAddItemsDrawerHeader({
  isItemsPreview,
  itemsCount,
  canPreview,
  onEditItems,
  onAddItem,
  onPreviewItems,
}: QuickAddItemsDrawerHeaderProps) {
  const { t } = useLanguage();

  return (
    <div className="flex items-center justify-between gap-2">
      <span className="flex min-w-0 items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
        <span className="truncate">
          {t.quickAdd.itemizedBreakdownTitle}
        </span>
        {isItemsPreview && (
          <Check className="w-3.5 h-3.5 shrink-0 text-success" />
        )}
      </span>
      {isItemsPreview ? (
        <button
          type="button"
          onClick={onEditItems}
          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg glass text-[11px] font-bold text-foreground hover:glass-strong active:scale-95 transition-all cursor-pointer shrink-0"
        >
          <Pencil className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">{t.quickAdd.editItems}</span>
        </button>
      ) : (
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onAddItem}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg glass text-[11px] font-bold text-foreground hover:glass-strong active:scale-95 transition-all cursor-pointer shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{t.quickAdd.addItem}</span>
          </button>
          {/* Cek Rincian: ikon saja di header, tidak makan tempat.
              Hanya ganti tampilan ke preview — bukan menyimpan;
              penyimpanan tetap lewat footer. */}
          {itemsCount > 0 && (
            <button
              type="button"
              disabled={!canPreview}
              title={t.quickAdd.checkItems}
              aria-label={t.quickAdd.checkItems}
              onClick={onPreviewItems}
              className="inline-flex items-center justify-center px-2 py-1 rounded-lg glass text-foreground hover:glass-strong active:scale-95 transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shrink-0"
            >
              <Eye className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

interface QuickAddItemsPreviewProps {
  items: ItemRow[];
  currentCurrency: string;
  numericAmount: number;
  charges?: TransactionChargeRow[];
  onEditItems: () => void;
}

export function QuickAddItemsPreview({
  items: previewItems,
  currentCurrency,
  numericAmount,
  charges,
  onEditItems,
}: QuickAddItemsPreviewProps) {
  const { language, t } = useLanguage();

  const previewItemsTotal = previewItems.reduce(
    (sum, item) => sum + getSharedItemTotal(item, currentCurrency),
    0,
  );
  const previewMyPortionTotal = previewItems.reduce(
    (sum, item) => sum + getItemMyTotal(item, currentCurrency),
    0,
  );
  const hasSharedItems = previewItems.some((i) => {
    const shares = parseFloat(i.shareCount ?? "");
    return (!isNaN(shares) && shares >= 2) || i.mySubtotal != null;
  });
  // Charges are computed on the full receipt; when items are shared the
  // transaction amount is the user's portion, so matching stays against
  // the portion total instead.
  const chargesCalc = computeTransactionCharges(previewItemsTotal, charges ?? []);
  const expectedTotal = hasSharedItems
    ? previewMyPortionTotal
    : previewItemsTotal + chargesCalc.net;
  const previewRemainingAmount = numericAmount - expectedTotal;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-col gap-1.5 max-h-44 overflow-y-auto pr-0.5">
        {previewItems.map((item, idx) => {
          const qRaw = parseFloat(item.quantity);
          const qty = Number.isFinite(qRaw) && qRaw > 0 ? qRaw : 1;
          const unit = parseFloat(item.price) || 0;
          const subtotal = getSharedItemTotal(item, currentCurrency);
          const baseTotal = getSharedItemBaseTotal(item, currentCurrency);
          const discount = baseTotal - subtotal;
          const hasDiscount = hasSharedItemDiscount(item, currentCurrency);
          const mySubtotal = getItemMyTotal(item, currentCurrency);
          const shares = parseFloat(item.shareCount ?? "");
          const isShared =
            (!isNaN(shares) && shares >= 2) ||
            (item.mySubtotal != null && mySubtotal !== subtotal);
          return (
            <button
              key={idx}
              type="button"
              onClick={onEditItems}
              className="glass-soft flex w-full items-center justify-between gap-2 rounded p-2 text-left text-xs transition-all active:scale-[0.99] cursor-pointer"
            >
              <div className="flex flex-col min-w-0">
                <span className="truncate font-medium text-foreground">
                  {item.name}
                </span>
                <span className="font-mono text-[11px] text-foreground-secondary">
                  {qty} ×{" "}
                  <MoneyValue amount={unit} currency={currentCurrency} />
                </span>
                {hasDiscount && (
                  <span className="mt-0.5 w-fit rounded-md glass px-1.5 py-0.5 text-[10px] font-medium text-foreground-secondary">
                    {t.quickAdd.discount} −
                    <MoneyValue
                      amount={discount}
                      currency={currentCurrency}
                    />
                  </span>
                )}
                {isShared && (
                  <span className="text-[10px] text-success">
                    {!isNaN(shares) && shares >= 2 ? (
                      language === "id"
                        ? `Dibagi ${shares} orang`
                        : `Shared by ${shares} people`
                    ) : (
                      <>
                        {t.quickAdd.myPortionTotalLabel}:{" "}
                        <MoneyValue
                          amount={mySubtotal}
                          currency={currentCurrency}
                        />
                      </>
                    )}
                  </span>
                )}
              </div>
              <div className="flex shrink-0 flex-col items-end">
                {hasDiscount && (
                  <span className="font-mono text-[10px] text-foreground-secondary line-through">
                    <MoneyValue
                      amount={baseTotal}
                      currency={currentCurrency}
                    />
                  </span>
                )}
                <span className="font-mono font-semibold text-foreground">
                  <MoneyValue amount={subtotal} currency={currentCurrency} />
                </span>
                {isShared && (
                  <span className="font-mono text-[10px] text-success">
                    <MoneyValue
                      amount={mySubtotal}
                      currency={currentCurrency}
                    />
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </div>
      {charges && charges.length > 0 && (
        <TransactionChargesSection
          charges={charges}
          itemsNetSubtotal={previewItemsTotal}
          currency={currentCurrency}
        />
      )}
      <div className="flex flex-col gap-1 border-t border-border pt-2 text-[11px] font-mono">
        <div className="flex items-center justify-between gap-2">
          <span className="text-foreground-secondary">
            {t.quickAdd.receiptTotalLabel}
          </span>
          <MoneyValue
            amount={previewItemsTotal}
            currency={currentCurrency}
            className="font-bold text-foreground"
          />
        </div>
        {charges && charges.length > 0 && !hasSharedItems && (
          <div className="flex items-center justify-between gap-2">
            <span className="text-foreground-secondary">
              {t.quickAdd.chargeComputedTotal}
            </span>
            <MoneyValue
              amount={previewItemsTotal + chargesCalc.net}
              currency={currentCurrency}
              className="font-bold text-foreground"
            />
          </div>
        )}
        {hasSharedItems && (
          <div className="flex items-center justify-between gap-2">
            <span className="text-foreground-secondary">
              {t.quickAdd.myPortionTotalLabel}
            </span>
            <MoneyValue
              amount={previewMyPortionTotal}
              currency={currentCurrency}
              className="font-bold text-success"
            />
          </div>
        )}
        {expectedTotal === numericAmount && numericAmount > 0 ? (
          <span className="flex items-center gap-1 text-[10px] font-bold text-success">
            <Check className="w-3 h-3" />
            <span>{t.transactions.matchedFull}</span>
          </span>
        ) : previewRemainingAmount > 0 && numericAmount > 0 ? (
          <span className="text-[10px] font-bold text-info">
            {t.quickAdd.unitemizedRemaining}: +
            <MoneyValue
              amount={previewRemainingAmount}
              currency={currentCurrency}
              className="text-inherit"
            />
          </span>
        ) : expectedTotal > numericAmount && numericAmount > 0 ? (
          <span className="flex items-center gap-1 text-[10px] font-bold text-destructive">
            <AlertCircle className="w-3 h-3" />
            <span>
              +
              <MoneyValue
                amount={expectedTotal - numericAmount}
                currency={currentCurrency}
                className="text-inherit"
              />{" "}
              ({t.transactions.exceedsLabel})
            </span>
          </span>
        ) : null}
      </div>
    </div>
  );
}

interface QuickAddItemsEditListProps {
  items: ItemRow[];
  currentCurrency: string;
  itemNameRefs: { current: Array<HTMLInputElement | null> };
  openDiscountIndex: number | null;
  discountMode: "%" | "amount";
  discountValue: string;
  onUpdateItem: (index: number, field: keyof ItemRow, value: string) => void;
  onAddItem: () => void;
  onRemoveItem: (index: number) => void;
  onToggleDiscount: (index: number) => void;
  onDiscountModeChange: (mode: "%" | "amount") => void;
  onClearDiscount: (index: number) => void;
  onApplyDiscount: (
    index: number,
    mode: "%" | "amount",
    raw: string,
  ) => void;
  onDiscountValueChange: (value: string) => void;
}

export function QuickAddItemsEditList({
  items,
  currentCurrency,
  itemNameRefs,
  openDiscountIndex,
  discountMode,
  discountValue,
  onUpdateItem,
  onAddItem,
  onRemoveItem,
  onToggleDiscount,
  onDiscountModeChange,
  onClearDiscount,
  onApplyDiscount,
  onDiscountValueChange,
}: QuickAddItemsEditListProps) {
  const { language, t } = useLanguage();

  return (
    <div className="flex flex-col max-h-36 overflow-y-auto pr-0.5">
      {items.map((item, idx) => (
        <div
          key={idx}
          className="flex flex-col gap-1 py-2 border-b border-border last:border-b-0"
        >
          {/* Row 1: Name + Total */}
          <div className="flex items-center justify-between gap-2">
            <input
              ref={(el) => {
                itemNameRefs.current[idx] = el;
              }}
              type="text"
              placeholder={`Item ${idx + 1}`}
              value={item.name}
              onChange={(e) =>
                onUpdateItem(idx, "name", e.target.value)
              }
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  onAddItem();
                }
              }}
              enterKeyHint="next"
              className="flex-1 min-w-0 bg-transparent text-sm font-medium text-foreground placeholder:text-foreground-secondary focus:outline-none"
            />
            <div className="w-28 shrink-0">
              <NumberInput
                value={item.subtotal ?? String(getSharedItemTotal(item, currentCurrency))}
                onValueChange={(value) =>
                  onUpdateItem(idx, "subtotal", value)
                }
                allowDecimal={false}
                maxDigits={12}
                placeholder="0"
                currency={currentCurrency}
                compact
                showCurrency={false}
                bare
                className="w-full"
              />
            </div>
          </div>

          {/* Row 2: Qty controls + price + trash */}
          <div className="flex items-center gap-2">
            {/* Minus */}
            <button
              type="button"
              onClick={() => {
                const base = parseFloat(item.quantity);
                const cur = Number.isFinite(base) && base > 0 ? base : 1;
                const next = cur > 1 ? cur - 1 : cur;
                onUpdateItem(idx, "quantity", String(Number(next.toFixed(6))));
              }}
              className="flex h-6 w-6 items-center justify-center rounded-md border border-border text-foreground-secondary text-sm"
            >
              −
            </button>

            <input
              type="number"
              inputMode="decimal"
              min={0.001}
              step="any"
              value={item.quantity}
              onChange={(e) => {
                const v = e.target.value;
                if (v === "") {
                  onUpdateItem(idx, "quantity", "");
                  return;
                }
                const n = parseFloat(v);
                if (Number.isFinite(n) && n <= 0) return;
                onUpdateItem(idx, "quantity", v);
              }}
              onBlur={(e) => {
                const n = parseFloat(e.target.value);
                if (!Number.isFinite(n) || n <= 0) {
                  onUpdateItem(idx, "quantity", "1");
                }
              }}
              className="w-10 bg-transparent text-xs text-center text-foreground focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
            />

            {/* Plus */}
            <button
              type="button"
              onClick={() => {
                const base = parseFloat(item.quantity);
                const cur = Number.isFinite(base) && base > 0 ? base : 1;
                onUpdateItem(idx, "quantity", String(Number((cur + 1).toFixed(6))));
              }}
              className="flex h-6 w-6 items-center justify-center rounded-md border border-border text-foreground-secondary text-sm"
            >
              +
            </button>

            {/* Multiply + unit price */}
            <span className="text-xs text-foreground-secondary">×</span>
            <div className="flex-1 min-w-0">
              <NumberInput
                value={item.price}
                onValueChange={(value) =>
                  onUpdateItem(idx, "price", value)
                }
                allowDecimal={false}
                maxDigits={12}
                placeholder="0"
                currency={currentCurrency}
                compact
                showCurrency={false}
                className="w-full bg-transparent text-xs text-foreground-secondary focus:outline-none"
              />
            </div>

            {/* Diskon per item */}
            <button
              type="button"
              onClick={() => onToggleDiscount(idx)}
              title={t.quickAdd.discountTitle}
              aria-label={t.quickAdd.discountTitle}
              className={cn(
                "flex h-6 w-6 shrink-0 items-center justify-center rounded-md transition-all cursor-pointer active:scale-95",
                hasSharedItemDiscount(item, currentCurrency)
                  ? "gloss-strong"
                  : "glass text-foreground-secondary hover:text-foreground hover:glass-strong",
              )}
            >
              <Percent className="w-3.5 h-3.5" />
            </button>

            {/* Trash */}
            <button
              type="button"
              onClick={() => onRemoveItem(idx)}
              className="p-1 text-foreground-secondary hover:text-destructive active:scale-90 transition-all cursor-pointer shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Panel diskon — hasilnya ditulis ke `subtotal` */}
          {openDiscountIndex === idx && (
            <div className="flex flex-col gap-1.5 rounded-lg glass px-2 py-1.5">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <div className="flex shrink-0 rounded-md border border-border p-0.5">
                  <button
                    type="button"
                    onClick={() => onDiscountModeChange("%")}
                    className={cn(
                      "px-2 py-1 rounded text-[11px] font-bold transition-all cursor-pointer",
                      discountMode === "%"
                        ? "gloss-strong"
                        : "text-foreground-secondary",
                    )}
                  >
                    %
                  </button>
                  <button
                    type="button"
                    onClick={() => onDiscountModeChange("amount")}
                    className={cn(
                      "px-2 py-1 rounded text-[11px] font-bold transition-all cursor-pointer",
                      discountMode === "amount"
                        ? "gloss-strong"
                        : "text-foreground-secondary",
                    )}
                  >
                    {t.quickAdd.discountNominal}
                  </button>
                </div>

                <span className="ml-auto flex shrink-0 items-baseline justify-end gap-1 text-[10px] text-foreground-secondary text-right whitespace-nowrap">
                  <span>{t.quickAdd.discountPreview}</span>
                  <MoneyValue
                    amount={getDiscountedTotal(item, discountMode, discountValue, currentCurrency)}
                    currency={currentCurrency}
                    className="text-[11px] font-bold text-foreground"
                  />
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="any"
                  value={discountValue}
                  onChange={(e) => {
                    const next = e.target.value;
                    onDiscountValueChange(next);
                    onApplyDiscount(idx, discountMode, next);
                  }}
                  placeholder="0"
                  aria-label={t.quickAdd.discount}
                  className="w-full min-w-0 flex-1 rounded-md border border-border bg-transparent px-2 py-1.5 text-xs text-foreground focus:outline-none focus:border-border-strong [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                />

                <button
                  type="button"
                  onClick={() => onClearDiscount(idx)}
                  className="shrink-0 px-2 py-0.5 rounded-md text-[10px] glass text-foreground-secondary hover:text-foreground hover:glass-strong cursor-pointer whitespace-nowrap"
                >
                  {t.quickAdd.discountClear}
                </button>
              </div>

            </div>
          )}

          {/* Row 3: Split/patungan controls (optional) */}
          <div className="grid grid-cols-[auto_1fr_auto] items-center gap-1.5 pt-1">
            <div className="flex min-w-0 items-center gap-1.5">
            <span className="text-[10px] text-foreground-secondary shrink-0">
              {language === "id" ? "Dibagi ke" : "Split with"}
            </span>
            <button
              type="button"
              onClick={() => {
                const cur = parseInt(item.shareCount ?? "1", 10) || 1;
                onUpdateItem(idx, "shareCount", String(Math.max(1, cur - 1)));
              }}
              className="flex h-5 w-5 items-center justify-center rounded border border-border text-foreground-secondary text-xs"
            >
              −
            </button>
            <span className="w-5 text-center text-xs font-medium text-foreground">
              {Math.max(1, parseInt(item.shareCount ?? "1", 10) || 1)}
            </span>
            <button
              type="button"
              onClick={() => {
                const cur = parseInt(item.shareCount ?? "1", 10) || 1;
                onUpdateItem(idx, "shareCount", String(cur + 1));
              }}
              className="flex h-5 w-5 items-center justify-center rounded border border-border text-foreground-secondary text-xs"
            >
              +
            </button>
            <span className="text-[10px] text-foreground-secondary shrink-0">
              {language === "id" ? "orang" : "people"}
            </span>
            </div>

            {/* Pemisah di tengah: kolom 1fr mengisi sisa ruang */}
            <div className="flex min-w-0 items-center justify-center">
              <span
                className="h-4 w-px shrink-0 bg-border-strong"
                aria-hidden="true"
              />
            </div>

            <div className="flex min-w-0 items-center justify-end gap-1.5">
              <span className="text-[10px] text-foreground-secondary shrink-0">
                {t.quickAdd.myPortionTotalLabel}:
              </span>
              <div className="w-24">
                <NumberInput
                  value={
                    item.mySubtotal ??
                    String(getItemMyTotal(item, currentCurrency))
                  }
                  onValueChange={(value) =>
                    onUpdateItem(idx, "mySubtotal", value)
                  }
                  allowDecimal={false}
                  maxDigits={12}
                  placeholder="0"
                  currency={currentCurrency}
                  compact
                  showCurrency={false}
                  bare
                  className="w-full text-right"
                />
              </div>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

interface QuickAddItemsSummaryBarProps {
  currentCurrency: string;
  itemsTotal: number;
  myPortionTotal: number;
  numericAmount: number;
  remainingAmount: number;
  /** Net of bill-level charges (tax+service+other−discount); 0 when none. */
  chargesNet?: number;
  /** Total the breakdown should match: portion total when shared, else items + charges net. */
  expectedTotal?: number;
  isItemsMatching: boolean;
  hasRemainingUnitemized: boolean;
  isItemsExceeding: boolean;
  onSyncTotal: () => void;
}

export function QuickAddItemsSummaryBar({
  currentCurrency,
  itemsTotal,
  myPortionTotal,
  numericAmount,
  remainingAmount,
  chargesNet = 0,
  expectedTotal,
  isItemsMatching,
  hasRemainingUnitemized,
  isItemsExceeding,
  onSyncTotal,
}: QuickAddItemsSummaryBarProps) {
  const { t } = useLanguage();
  const expected = expectedTotal ?? myPortionTotal;
  const computedTotal = itemsTotal + chargesNet;

  return (
    <div className="pt-2 border-t border-border flex flex-col gap-2">
      <div className="flex flex-col gap-1 text-[11px] font-mono">
        <div className="flex items-center justify-between gap-2">
          <span className="text-foreground-secondary">
            {t.quickAdd.receiptTotalLabel}
          </span>
          <MoneyValue amount={itemsTotal} currency={currentCurrency} className="font-bold text-foreground" />
        </div>
        {chargesNet !== 0 && (
          <div className="flex items-center justify-between gap-2">
            <span className="text-foreground-secondary">
              {t.quickAdd.chargesTitle}
            </span>
            {chargesNet < 0 ? (
              <span className="font-bold text-destructive">
                −
                <MoneyValue amount={Math.abs(chargesNet)} currency={currentCurrency} className="font-bold text-inherit" />
              </span>
            ) : (
              <MoneyValue amount={chargesNet} currency={currentCurrency} showSign className="font-bold text-foreground" />
            )}
          </div>
        )}
        {chargesNet !== 0 && expected === computedTotal && (
          <div className="flex items-center justify-between gap-2">
            <span className="text-foreground-secondary">
              {t.quickAdd.chargeComputedTotal}
            </span>
            <MoneyValue amount={computedTotal} currency={currentCurrency} className="font-bold text-foreground" />
          </div>
        )}
        <div className="flex items-center justify-between gap-2">
          <span className="text-foreground-secondary">
            {t.quickAdd.myPortionTotalLabel}
          </span>
          <MoneyValue amount={myPortionTotal} currency={currentCurrency} className="font-bold text-success" />
        </div>

        {isItemsMatching ? (
          <span className="text-[10px] font-bold text-success flex items-center gap-1">
            <Check className="w-3 h-3" />
            <span>{t.transactions.matchedFull}</span>
          </span>
        ) : hasRemainingUnitemized ? (
          <span className="text-[10px] font-bold text-info">
            {t.quickAdd.unitemizedRemaining}: +
            <MoneyValue amount={remainingAmount} currency={currentCurrency} className="text-inherit" />
          </span>
        ) : isItemsExceeding ? (
          <span className="text-[10px] font-bold text-destructive flex items-center gap-1">
            <AlertCircle className="w-3 h-3" />
            <span>
              +
              <MoneyValue amount={expected - numericAmount} currency={currentCurrency} className="text-inherit" />{" "}
              ({t.transactions.exceedsLabel})
            </span>
          </span>
        ) : null}
      </div>

      {/* Sync Button when total does not match */}
      {expected > 0 && expected !== numericAmount && (
        <button
          type="button"
          onClick={onSyncTotal}
          className="w-full py-1.5 px-2 rounded-lg glass border-dashed border-border-strong hover:glass-strong text-[11px] font-medium text-foreground-secondary flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
        >
          <Check className="w-3 h-3 text-success" />
          <span>
            {t.quickAdd.syncTotalWithItems}:{" "}
            <MoneyValue amount={expected} currency={currentCurrency} className="font-bold text-inherit" />
          </span>
        </button>
      )}
    </div>
  );
}
