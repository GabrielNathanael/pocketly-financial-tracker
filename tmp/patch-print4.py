path = 'src/components/reports/reports-print-view.tsx'
text = open(path, encoding='utf-8').read().replace('\r\n', '\n')

old = r'''function CategoryPrintTable({
  number,
  title,
  emptyText,
  categories,
  displayCurrency,
  amountLabel,
  nameLabel,
  positive,
}: {
  number: number;
  title: string;
  emptyText: string;
  categories: CategorySummary[];
  displayCurrency: string;
  amountLabel: string;
  nameLabel: string;
  positive: boolean;
}) {
  const { t } = useLanguage();

  return (
    <div className="print-section">
      <h2 className="text-xs font-bold uppercase tracking-wider text-foreground mb-2 border-b border-border pb-1">
        {number}. {title} ({categories.length} {t.reports.categoryCount})
      </h2>
      <table className="text-xs">
        <thead>
          <tr className="bg-muted font-bold text-foreground">
            <th className="text-left w-8">{t.reports.number}</th>
            <th className="text-left">{nameLabel}</th>
            <th className="text-center w-24">{t.reports.transactionCountLabel}</th>
            <th className="text-right w-36">{amountLabel}</th>
            <th className="text-right w-24">{t.reports.share}</th>
          </tr>
        </thead>
        <tbody>
          {categories.length === 0 ? (
            <tr><td colSpan={5} className="text-center text-foreground-muted py-4">{emptyText}</td></tr>
          ) : (
            categories.map((cat, idx) => (
              <tr key={idx}>
                <td>{idx + 1}</td>
                <td className="font-semibold">{cat.category?.name || "Lainnya"}</td>
                <td className="text-center font-mono">{cat.count}</td>
                <td className={cn("text-right font-mono font-bold tnum", positive && "text-success")}>
                  {positive ? "+" : "-"}{formatCurrency(cat.total, displayCurrency)}
                </td>
                <td className="text-right font-mono font-bold tnum">{cat.percentage.toFixed(1)}%</td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}'''

new = r'''function CategoryPrintTable({
  number,
  title,
  emptyText,
  categories,
  displayCurrency,
  amountLabel,
  nameLabel,
  positive,
  isMultiCurrencyPeriod = false,
}: {
  number: number;
  title: string;
  emptyText: string;
  categories: CategorySummary[];
  displayCurrency: string;
  amountLabel: string;
  nameLabel: string;
  positive: boolean;
  isMultiCurrencyPeriod?: boolean;
}) {
  const { t } = useLanguage();

  return (
    <div className="print-section">
      <h2 className="text-xs font-bold uppercase tracking-wider text-foreground mb-2 border-b border-border pb-1">
        {number}. {title} ({categories.length} {t.reports.categoryCount})
      </h2>
      <table className="text-xs">
        <thead>
          <tr className="bg-muted font-bold text-foreground">
            <th className="text-left w-8">{t.reports.number}</th>
            <th className="text-left">{nameLabel}</th>
            <th className="text-center w-24">{t.reports.transactionCountLabel}</th>
            <th className="text-right w-36">{amountLabel}</th>
            <th className="text-right w-24">{t.reports.share}</th>
          </tr>
        </thead>
        <tbody>
          {categories.length === 0 ? (
            <tr><td colSpan={5} className="text-center text-foreground-muted py-4">{emptyText}</td></tr>
          ) : (
            categories.map((cat, idx) => {
              const byCurrencyEntries = Object.entries(cat.totalByCurrency || {})
                .filter(([, v]) => Math.abs(v) > 0.000001)
                .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]) || a[0].localeCompare(b[0]));
              return (
                <tr key={idx}>
                  <td>{idx + 1}</td>
                  <td className="font-semibold">{cat.category?.name || "Lainnya"}</td>
                  <td className="text-center font-mono">{cat.count}</td>
                  <td className={cn("text-right font-mono font-bold tnum", positive && "text-success")}>
                    {isMultiCurrencyPeriod && byCurrencyEntries.length > 0 ? (
                      <span className="flex flex-col gap-0.5 items-end">
                        {byCurrencyEntries.map(([cur, val]) => (
                          <span key={cur} className="whitespace-nowrap leading-tight">
                            <span className="text-[10px] font-bold mr-1">{cur}</span>
                            {positive ? "+" : "-"}{formatCurrency(val, cur)}
                          </span>
                        ))}
                      </span>
                    ) : (
                      <>{positive ? "+" : "-"}{formatCurrency(cat.total, displayCurrency)}</>
                    )}
                  </td>
                  <td className="text-right font-mono font-bold tnum">{cat.percentage.toFixed(1)}%</td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}'''

assert old in text, "old not found"
open(path, 'w', encoding='utf-8', newline='\n').write(text.replace(old, new))
print('ok')
