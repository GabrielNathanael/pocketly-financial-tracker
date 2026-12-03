path = 'src/components/reports/reports-print-view.tsx'
text = open(path, encoding='utf-8').read().replace('\r\n', '\n')

old_start = '''interface CategorySummary {
  category: Category | null;
  total: number;
  count: number;
  percentage: number;
}'''

new_start = '''interface CategorySummary {
  category: Category | null;
  total: number;
  count: number;
  percentage: number;
  totalByCurrency?: Record<string, number>;
}'''

assert old_start in text
text = text.replace(old_start, new_start)

old_props = '''  isMultiCurrencyPeriod?: boolean;
  incomeByCurrency?: Record<string, number>;
  expenseByCurrency?: Record<string, number>;
}'''

new_props = '''  isMultiCurrencyPeriod?: boolean;
  incomeByCurrency?: Record<string, number>;
  expenseByCurrency?: Record<string, number>;
  priorIncomeByCurrency?: Record<string, number>;
  priorExpenseByCurrency?: Record<string, number>;
}'''

assert text.count(old_props) == 1
text = text.replace(old_props, new_props)

open(path, 'w', encoding='utf-8', newline='\n').write(text)
print('ok')
