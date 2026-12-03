'use client'

import React from 'react'
import Link from 'next/link'
import { AuditLog } from '@/types/database'
import { formatDateTime } from '@/lib/utils/date'
import { humanizeAuditLog } from '@/lib/utils/audit-humanizer'
import { AuditItemsList } from '@/components/audit/audit-items-list'
import { useLanguage } from '@/lib/i18n/language-context'
import { usePrivacyMode, maskCurrency } from '@/lib/storage/privacy-mode'
import { ArrowLeft, Clock, PlusCircle, Edit, Trash2, ArrowRight } from 'lucide-react'
import { cn } from '@/lib/utils/cn'

interface SingleTransactionAuditViewProps {
  transactionId: string
  logs: AuditLog[]
}

export function SingleTransactionAuditView({
  transactionId,
  logs,
}: SingleTransactionAuditViewProps) {
  const { t, language } = useLanguage()
  const isPrivate = usePrivacyMode()
  const maskMoneyText = (value?: string) => {
    if (!value || !isPrivate) return value
    if (!/\d/.test(value)) return value
    const symbolPattern = /^([+-]?\s*(?:Rp\b\s*|S\$|US\$|[€£¥₹₩₫฿₱₦$])\s*[\d.,]+(?:\s?(?:jt|rb|M|B|K|k))?)(.*)$/
    const codePattern = /^([+-]?\s*[A-Z]{3}\s+[\d.,]+(?:\s?(?:jt|rb|M|B|K|k))?)(.*)$/
    const symbolMatch = value.match(symbolPattern)
    if (symbolMatch) return `${maskCurrency(symbolMatch[1].trim(), true)}${symbolMatch[2]}`
    const codeMatch = value.match(codePattern)
    if (codeMatch) return `${maskCurrency(codeMatch[1].trim(), true)}${codeMatch[2]}`
    // Fallback: if it looks like a money string with a known symbol/code anywhere, mask whole value.
    if (/(?:Rp\b|S\$|US\$|[€£¥₹₩₫฿₱₦$]|\b[A-Z]{3}\s+\d)/.test(value)) {
      return maskCurrency(value, true)
    }
    return value
  }

  return (
    <div className="flex flex-col gap-5 max-w-lg mx-auto">
      <div>
        <Link
          href={`/transactions/${transactionId}`}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground-secondary hover:text-foreground"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{t.transactions.backToDetail}</span>
        </Link>
      </div>

      <div className="flex flex-col gap-0.5">
        <h1 className="text-xl font-bold tracking-tight text-foreground">
          {t.transactions.auditTrail}
        </h1>
        <p className="text-xs text-foreground-secondary">
          {t.transactions.auditDesc}
        </p>
      </div>

      {logs.length === 0 ? (
        <div className="glass p-8 text-center rounded-xl text-foreground-secondary text-xs">
          {t.transactions.auditEmpty}
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {logs.map((log) => {
            const h = humanizeAuditLog(log, language)

            return (
              <div
                key={log.id}
                className="glass p-4 rounded-xl flex flex-col gap-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span
                      className={cn(
                        'inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-bold',
                        h.badgeType === 'create'
                          ? 'bg-success-muted text-success border-success/20'
                          : h.badgeType === 'update'
                          ? 'bg-info-muted text-info border-info/20'
                          : 'bg-destructive-muted text-destructive border-destructive/20'
                      )}
                    >
                      {h.badgeType === 'create' && <PlusCircle className="w-3 h-3" />}
                      {h.badgeType === 'update' && <Edit className="w-3 h-3" />}
                      {h.badgeType === 'delete' && <Trash2 className="w-3 h-3" />}
                      {h.badgeLabel}
                    </span>
                    <span className="min-w-0 text-xs font-bold text-foreground">
                      {h.title}
                    </span>
                  </div>

                  <div className="flex shrink-0 items-center gap-1 text-[10px] font-mono text-foreground-secondary">
                    <Clock className="w-3 h-3" />
                    <span>{formatDateTime(log.changed_at, language, { style: 'short', seconds: true })}</span>
                  </div>
                </div>

                <p className="text-xs text-foreground-secondary leading-relaxed">
                  {h.summary}
                </p>

                {/* Humanized Diff Changes */}
                {h.changes.length > 0 && (
                  <div className="glass-soft p-2.5 rounded-lg flex flex-col gap-1 text-xs">
                    {h.changes.map((c, idx) =>
                      c.items ? (
                        <div key={idx} className="flex flex-col gap-1.5 text-[11px]">
                          <span className="font-semibold text-foreground-secondary">
                            {c.field}:
                          </span>
                          {c.itemsFrom && c.itemsFrom.length > 0 && (
                            <>
                              <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                                {t.transactions.fromLabel}
                              </span>
                              <AuditItemsList
                                items={c.itemsFrom}
                                currency={c.currency || "IDR"}
                                muted
                              />
                              {c.items.length > 0 && (
                                <span className="mt-2 border-t border-border pt-2 text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                                  {t.transactions.toLabel}
                                </span>
                              )}
                            </>
                          )}
                          {c.items.length > 0 ? (
                            <AuditItemsList
                              items={c.items}
                              currency={c.currency || "IDR"}
                            />
                          ) : (
                            <span className="font-mono text-foreground-secondary">
                              {maskMoneyText(c.to)}
                            </span>
                          )}
                        </div>
                      ) : (
                        <div key={idx} className="flex items-start justify-between gap-2 text-[11px]">
                          <span className="shrink-0 font-semibold text-foreground-secondary">
                            {c.field}:
                          </span>
                          <div className="flex min-w-0 flex-wrap items-center justify-end gap-1.5 font-mono">
                            {c.from && (
                              <>
                                <span className="break-all text-destructive line-through [overflow-wrap:anywhere]">{maskMoneyText(c.from)}</span>
                                <ArrowRight className="h-3 w-3 shrink-0 text-foreground-secondary" />
                              </>
                            )}
                            {c.to && (
                              <span className="break-all font-bold text-success [overflow-wrap:anywhere]">{maskMoneyText(c.to)}</span>
                            )}
                          </div>
                        </div>
                      ),
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
