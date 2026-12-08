'use client'

import React from 'react'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { useLanguage } from '@/lib/i18n/language-context'
import { AlertTriangle } from 'lucide-react'
import { cn } from '@/lib/utils/cn'

interface ConfirmDialogProps {
  isOpen: boolean
  onClose: () => void
  onConfirm: () => void
  title: string
  message: string
  confirmText?: string
  cancelText?: string
  isLoading?: boolean
  variant?: 'danger' | 'primary'
}

export function ConfirmDialog({
  isOpen,
  onClose,
  onConfirm,
  title,
  message,
  confirmText,
  cancelText,
  isLoading = false,
  variant = 'danger',
}: ConfirmDialogProps) {
  const { t } = useLanguage()

  const finalConfirmText = confirmText || t.common.delete
  const finalCancelText = cancelText || t.common.cancel

  return (
    <Modal isOpen={isOpen} onClose={onClose} maxWidth="sm" wrapperClassName="z-[60]">
      <div className="flex flex-col items-center text-center p-2">
        <div
          className={cn(
            'w-12 h-12 rounded-full flex items-center justify-center mb-4 border',
            variant === 'danger'
              ? 'bg-destructive-muted text-destructive border-destructive/20'
              : 'bg-info-muted text-info border-info/20'
          )}
        >
          <AlertTriangle className="w-6 h-6" />
        </div>
        <h3 className="text-lg font-bold text-foreground">{title}</h3>
        <p className="text-sm text-foreground-secondary mt-2 mb-6">{message}</p>
        <div className="flex items-center gap-3 w-full">
          <Button variant="outline" className="flex-1" onClick={onClose} disabled={isLoading}>
            {finalCancelText}
          </Button>
          <Button
            variant={variant}
            className="flex-1"
            onClick={onConfirm}
            isLoading={isLoading}
          >
            {finalConfirmText}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
