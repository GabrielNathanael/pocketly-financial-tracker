path = 'src/components/reports/reports-print-view.tsx'
text = open(path, encoding='utf-8').read().replace('\r\n', '\n')

# 1. CategorySummary
text = text.replace(
'''interface CategorySummary {
  category: Category | null;
  total: number;
  count: number;
  percentage: number;
}''',
'''interface CategorySummary {
  category: Category | null;
  total: number;
  count: number;
  percentage: number;
  totalByCurrency?: Record<string, number>;
}''',
1
)

# 2. Props
text = text.replace(
'''  excludedTagNames?: string[];
  excludedTransactionCount?: number;
}

export function ReportsPrintView({''',
'''  excludedTagNames?: string[];
  excludedTransactionCount?: number;
  isMultiCurrencyPeriod?: boolean;
  incomeByCurrency?: Record<string, number>;
  expenseByCurrency?: Record<string, number>;
  priorIncomeByCurrency?: Record<string, number>;
  priorExpenseByCurrency?: Record<string, number>;
}

export function ReportsPrintView({''',
1
)

# 3. Destructure
text = text.replace(
'''  excludedTagNames = [],
  excludedTransactionCount = 0,
}: ReportsPrintViewProps) {
  const { t, language } = useLanguage();''',
'''  excludedTagNames = [],
  excludedTransactionCount = 0,
  isMultiCurrencyPeriod = false,
  incomeByCurrency = {},
  expenseByCurrency = {},
  priorIncomeByCurrency = {},
  priorExpenseByCurrency = {},
}: ReportsPrintViewProps) {
  const { t, language } = useLanguage();
  const renderCurrencyLines = (
    byCurrency: Record<string, number>,
    opts?: { prefix?: string; showSign?: boolean; className?: string },
  ) => {
    const entries = Object.entries(byCurrency)
      .filter(([, v]) => Math.abs(v) > 0.000001)
      .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]) || a[0].localeCompare(b[0]));
    if (entries.length === 0) {
      return <span className={opts?.className}>{opts?.prefix || ""}{formatCurrency(0, displayCurrency)}</span>;
    }
    return (
      <span className={cn("flex flex-col gap-0.5", opts?.className)}>
        {entries.map(([cur, val]) => {
          const sign = opts?.showSign && val > 0 ? "+" : "";
          return (
            <span key={cur} className="whitespace-nowrap leading-tight">
              <span className="text-[10px] font-bold mr-1">{cur}</span>
              {opts?.prefix || ""}{sign}{formatCurrency(val, cur)}
            </span>
          );
        })}
      </span>
    );
  };
  const netByCurrency: Record<string, number> = {};
  for (const [c, v] of Object.entries(incomeByCurrency)) netByCurrency[c] = (netByCurrency[c] || 0) + v;
  for (const [c, v] of Object.entries(expenseByCurrency)) netByCurrency[c] = (netByCurrency[c] || 0) - v;
  const priorNetByCurrency: Record<string, number> = {};
  for (const [c, v] of Object.entries(priorIncomeByCurrency)) priorNetByCurrency[c] = (priorNetByCurrency[c] || 0) + v;
  for (const [c, v] of Object.entries(priorExpenseByCurrency)) priorNetByCurrency[c] = (priorNetByCurrency[c] || 0) - v;''',
1
)

# 4. Header currency - show multi
text = text.replace(
'''            <div className="mt-0.5">
              <strong>{t.common.currency}:</strong> {displayCurrency}
            </div>
          </div>
        </div>
      </div>''',
'''            <div className="mt-0.5">
              <strong>{t.common.currency}:</strong>{" "}
              {isMultiCurrencyPeriod
                ? Array.from(new Set([...Object.keys(incomeByCurrency), ...Object.keys(expenseByCurrency)])).sort().join(", ")
                : displayCurrency}
            </div>
          </div>
        </div>
      </div>''',
1
)

# 5. Summary amount header
text = text.replace(
'''              <th className="text-right">
                {t.reports.printHeaderAmount.replace("{currency}", displayCurrency)}
              </th>''',
'''              <th className="text-right">
                {isMultiCurrencyPeriod
                  ? t.reports.printHeaderAmount.replace("{currency}", "Multi")
                  : t.reports.printHeaderAmount.replace("{currency}", displayCurrency)}
              </th>''',
1
)

# 6. Summary rows
text = text.replace(
'''            <tr>
              <td className="font-semibold text-success">{t.reports.inflowLabel}</td>
              <td className="text-right font-mono font-bold text-success tnum">
                +{formatCurrency(totalIncome, displayCurrency)}
              </td>
              <td>
                {currentPeriodTx.filter((tx) => tx.type === "income").length}{" "}
                {t.reports.income} {t.reports.transactionCount} tercatat
              </td>
            </tr>
            <tr>
              <td className="font-semibold text-destructive">{t.reports.outflowLabel}</td>
              <td className="text-right font-mono font-bold text-destructive tnum">
                -{formatCurrency(totalExpense, displayCurrency)}
              </td>
              <td>
                {currentPeriodTx.filter((tx) => tx.type === "expense").length}{" "}
                {t.reports.expenses} {t.reports.transactionCount} tercatat
              </td>
            </tr>
            <tr className="bg-surface-subtle font-bold">
              <td>{t.reports.netSavingsLabel}</td>
              <td className={cn("text-right font-mono tnum", netSavings >= 0 ? "text-success" : "text-destructive")}>
                {netSavings >= 0 ? "+" : ""}
                {formatCurrency(netSavings, displayCurrency)}
              </td>
              <td>{netSavings >= 0 ? t.reports.surplusStatus : t.reports.deficitStatus}</td>
            </tr>''',
'''            <tr>
              <td className="font-semibold text-success">{t.reports.inflowLabel}</td>
              <td className="text-right font-mono font-bold text-success tnum">
                {isMultiCurrencyPeriod ? renderCurrencyLines(incomeByCurrency, { prefix: "+" }) : `+${formatCurrency(totalIncome, displayCurrency)}`}
              </td>
              <td>
                {currentPeriodTx.filter((tx) => tx.type === "income").length}{" "}
                {t.reports.income} {t.reports.transactionCount} tercatat
              </td>
            </tr>
            <tr>
              <td className="font-semibold text-destructive">{t.reports.outflowLabel}</td>
              <td className="text-right font-mono font-bold text-destructive tnum">
                {isMultiCurrencyPeriod ? renderCurrencyLines(expenseByCurrency, { prefix: "-" }) : `-${formatCurrency(totalExpense, displayCurrency)}`}
              </td>
              <td>
                {currentPeriodTx.filter((tx) => tx.type === "expense").length}{" "}
                {t.reports.expenses} {t.reports.transactionCount} tercatat
              </td>
            </tr>
            <tr className="bg-surface-subtle font-bold">
              <td>{t.reports.netSavingsLabel}</td>
              <td className={cn("text-right font-mono tnum", !isMultiCurrencyPeriod && (netSavings >= 0 ? "text-success" : "text-destructive"))}>
                {isMultiCurrencyPeriod ? renderCurrencyLines(netByCurrency, { showSign: true }) : `${netSavings >= 0 ? "+" : ""}${formatCurrency(netSavings, displayCurrency)}`}
              </td>
              <td>{netSavings >= 0 ? t.reports.surplusStatus : t.reports.deficitStatus}</td>
            </tr>''',
1
)

open(path, 'w', encoding='utf-8', newline='\n').write(text)
print('ok')
