from pathlib import Path
p = Path(r'C:\Users\Gabriel\Desktop\pocketly\src\components\tags\tag-analytics-panel.tsx')
text = p.read_text(encoding='utf-8')
old = '''                            {tx.currency !== displayCurrency && (
                              <span className="block text-[10px] font-mono tnum text-foreground-secondary">
                                \u2248 {maskCurrency(formatCurrency(convertAmount(tx.amount, tx.currency, displayCurrency, rates || { USD: 1 }), displayCurrency), isPrivate)}
                              </span>
                            )}
'''
print(text.count(old))
p.write_text(text.replace(old, ''), encoding='utf-8')
print('ok')
