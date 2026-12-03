path = 'src/components/reports/reports-print-view.tsx'
text = open(path, encoding='utf-8').read().replace('\r\n', '\n')

# Comparison rows
text = text.replace(
'''            <tr>
              <td>{t.reports.totalIncome}</td>
              <td className="text-right font-mono font-bold text-success tnum">+{formatCurrency(totalIncome, displayCurrency)}</td>
              <td className="text-right font-mono tnum">+{formatCurrency(priorTotalIncome, displayCurrency)}</td>
              <td className="text-right font-mono font-bold tnum">{incomeGrowthPct >= 0 ? `+${incomeGrowthPct.toFixed(1)}%` : `${incomeGrowthPct.toFixed(1)}%`}</td>
            </tr>
            <tr>
              <td>{t.reports.totalExpense}</td>
              <td className="text-right font-mono font-bold text-destructive tnum">-{formatCurrency(totalExpense, displayCurrency)}</td>
              <td className="text-right font-mono tnum">-{formatCurrency(priorTotalExpense, displayCurrency)}</td>
              <td className="text-right font-mono font-bold tnum">{expenseGrowthPct >= 0 ? `+${expenseGrowthPct.toFixed(1)}%` : `${expenseGrowthPct.toFixed(1)}%`}</td>
            </tr>
            <tr className="bg-surface-subtle font-bold">
              <td>{t.reports.netSavings}</td>
              <td className="text-right font-mono tnum">{formatCurrency(netSavings, displayCurrency)}</td>
              <td className="text-right font-mono tnum">{formatCurrency(priorNetSavings, displayCurrency)}</td>
              <td className="text-right font-mono tnum">-</td>
            </tr>''',
'''            <tr>
              <td>{t.reports.totalIncome}</td>
              <td className="text-right font-mono font-bold text-success tnum">
                {isMultiCurrencyPeriod ? renderCurrencyLines(incomeByCurrency, { prefix: "+" }) : `+${formatCurrency(totalIncome, displayCurrency)}`}
              </td>
              <td className="text-right font-mono tnum">
                {isMultiCurrencyPeriod ? renderCurrencyLines(priorIncomeByCurrency, { prefix: "+" }) : `+${formatCurrency(priorTotalIncome, displayCurrency)}`}
              </td>
              <td className="text-right font-mono font-bold tnum">{incomeGrowthPct >= 0 ? `+${incomeGrowthPct.toFixed(1)}%` : `${incomeGrowthPct.toFixed(1)}%`}</td>
            </tr>
            <tr>
              <td>{t.reports.totalExpense}</td>
              <td className="text-right font-mono font-bold text-destructive tnum">
                {isMultiCurrencyPeriod ? renderCurrencyLines(expenseByCurrency, { prefix: "-" }) : `-${formatCurrency(totalExpense, displayCurrency)}`}
              </td>
              <td className="text-right font-mono tnum">
                {isMultiCurrencyPeriod ? renderCurrencyLines(priorExpenseByCurrency, { prefix: "-" }) : `-${formatCurrency(priorTotalExpense, displayCurrency)}`}
              </td>
              <td className="text-right font-mono font-bold tnum">{expenseGrowthPct >= 0 ? `+${expenseGrowthPct.toFixed(1)}%` : `${expenseGrowthPct.toFixed(1)}%`}</td>
            </tr>
            <tr className="bg-surface-subtle font-bold">
              <td>{t.reports.netSavings}</td>
              <td className={cn("text-right font-mono tnum", !isMultiCurrencyPeriod && (netSavings >= 0 ? "text-success" : "text-destructive"))}>
                {isMultiCurrencyPeriod ? renderCurrencyLines(netByCurrency, { showSign: true }) : `${netSavings >= 0 ? "+" : ""}${formatCurrency(netSavings, displayCurrency)}`}
              </td>
              <td className="text-right font-mono tnum">
                {isMultiCurrencyPeriod ? renderCurrencyLines(priorNetByCurrency, { showSign: true }) : `${priorNetSavings >= 0 ? "+" : ""}${formatCurrency(priorNetSavings, displayCurrency)}`}
              </td>
              <td className="text-right font-mono tnum">-</td>
            </tr>''',
1
)

# CategoryPrintTable calls - add isMultiCurrencyPeriod
text = text.replace(
'''      <CategoryPrintTable
        number={4}
        title={t.reports.expenseCategoryBreakdownPrint}
        emptyText={t.reports.noExpenseData}
        categories={allExpenseCategories}
        displayCurrency={displayCurrency}
        amountLabel={t.reports.totalExpenseLabel}
        nameLabel={t.reports.categoryName}
        positive={false}
      />
      <CategoryPrintTable
        number={5}
        title={t.reports.incomeCategoryBreakdownPrint}
        emptyText={t.reports.noIncomeData}
        categories={allIncomeCategories}
        displayCurrency={displayCurrency}
        amountLabel={t.reports.totalIncomeLabel}
        nameLabel={t.reports.incomeSource}
        positive
      />''',
'''      <CategoryPrintTable
        number={4}
        title={t.reports.expenseCategoryBreakdownPrint}
        emptyText={t.reports.noExpenseData}
        categories={allExpenseCategories}
        displayCurrency={displayCurrency}
        amountLabel={t.reports.totalExpenseLabel}
        nameLabel={t.reports.categoryName}
        positive={false}
        isMultiCurrencyPeriod={isMultiCurrencyPeriod}
      />
      <CategoryPrintTable
        number={5}
        title={t.reports.incomeCategoryBreakdownPrint}
        emptyText={t.reports.noIncomeData}
        categories={allIncomeCategories}
        displayCurrency={displayCurrency}
        amountLabel={t.reports.totalIncomeLabel}
        nameLabel={t.reports.incomeSource}
        positive
        isMultiCurrencyPeriod={isMultiCurrencyPeriod}
      />''',
1
)

# Top outflows - native currency in multi-currency
text = text.replace(
'''                  <td className="text-right font-mono font-bold text-destructive tnum">-{formatCurrency(tx.convertedAmount, displayCurrency)}</td>''',
'''                  <td className="text-right font-mono font-bold text-destructive tnum">
                    {isMultiCurrencyPeriod
                      ? <span className="whitespace-nowrap"><span className="text-[10px] font-bold mr-1">{tx.currency || tx.account?.currency || displayCurrency}</span>-{formatCurrency(tx.amount, tx.currency || tx.account?.currency || displayCurrency)}</span>
                      : `-${formatCurrency(tx.convertedAmount, displayCurrency)}`}
                  </td>''',
1
)

# Exclusion join - replace middle dot / mangled
text = text.replace('exclusionParts.join(" \u00b7 ")', 'exclusionParts.join(" · ")', 1)
text = text.replace('exclusionParts.join(" A� ")', 'exclusionParts.join(" · ")', 1)

open(path, 'w', encoding='utf-8', newline='\n').write(text)
print('ok')
