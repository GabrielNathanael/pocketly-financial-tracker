'use client'

import React from 'react'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { useLanguage } from '@/lib/i18n/language-context'
import { X } from 'lucide-react'

interface UnsavedChangesDialogProps {
  isOpen: boolean
  onCancel: () => void
  onDiscard: () => void
  onSave: () => void
  isSaving?: boolean
  canSave?: boolean
}

/**
 * Confirm shown when leaving a form with unsaved changes.
 *
 * Only two decisions are offered as buttons: Save (persist, then leave) or
 * Discard (throw the draft away and leave). Staying is the dismiss action,
 * available through the X in the corner or the backdrop.
 */
export function UnsavedChangesDialog({
  isOpen,
  onCancel,
  onDiscard,
  onSave,
  isSaving = false,
  canSave = true,
}: UnsavedChangesDialogProps) {
  const { t } = useLanguage()
  const copy = t.common

  return (
    <Modal
      isOpen={isOpen}
      onClose={onCancel}
      maxWidth="sm"
      surface="card"
      wrapperClassName="z-[80]"
    >
      <div className="relative flex flex-col items-center text-center p-2">
        <button
          type="button"
          onClick={onCancel}
          disabled={isSaving}
          aria-label={copy.close}
          className="absolute -top-1 -right-1 p-1.5 rounded-md text-foreground-secondary hover:text-foreground hover:glass-soft transition-colors disabled:opacity-50 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        <h3 className="text-lg font-bold text-foreground pt-6">{copy.unsavedChangesTitle}</h3>
        <p className="text-sm text-foreground-secondary mt-2 mb-6">
          {copy.unsavedChangesMessage}
        </p>

        <div className="flex items-center gap-3 w-full">
          <Button
            variant="danger"
            className="flex-1"
            onClick={onDiscard}
            disabled={isSaving}
          >
            {copy.discard}
          </Button>
          {canSave && (
            <Button
              variant="primary"
              className="flex-1"
              onClick={onSave}
              isLoading={isSaving}
            >
              {copy.save}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  )
}
