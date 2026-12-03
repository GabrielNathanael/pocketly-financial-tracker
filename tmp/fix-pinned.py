from pathlib import Path
p = Path(r'C:\Users\Gabriel\Desktop\pocketly\src\components\dashboard\pinned-transactions-widget.tsx')
text = p.read_text(encoding='utf-8')
old = '''                    {tpl.currency !== displayCurrency && fx && (() => {
                      const converted = convertAmountSafe(Number(tpl.amount), tpl.currency, displayCurrency, fx);
                      return converted !== null ? (
                        <span className="text-[10px] font-mono text-foreground-secondary truncate tnum">
                          \u2248 {maskCurrency(formatCurrency(converted, displayCurrency), isPrivate)}
                        </span>
                      ) : null;
                    })()}
'''
if old not in text:
    print('not found')
else:
    p.write_text(text.replace(old, ''), encoding='utf-8')
    print('ok')
