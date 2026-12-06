'use client'

import React, { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Settings2, Pencil, Scale, ChevronDown } from 'lucide-react'
import { Account } from '@/types/database'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/modal'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { AccountForm } from '@/components/accounts/account-form'
import { AdjustBalanceModal } from '@/components/accounts/adjust-balance-modal'
import { clearDraftOnClose } from '@/lib/storage/form-draft'
import { useLanguage } from '@/lib/i18n/language-context'

interface AccountActionsMenuProps {
  account: Account
}

export function AccountActionsMenu({ account }: AccountActionsMenuProps) {
  const router = useRouter()
  const { t } = useLanguage()
  const [menuOpen, setMenuOpen] = useState(false)
  const [isEditOpen, setIsEditOpen] = useState(false)
  const [isAdjustOpen, setIsAdjustOpen] = useState(false)

  const openEdit = () => {
    setMenuOpen(false)
    setIsEditOpen(true)
  }

  const openAdjust = () => {
    setMenuOpen(false)
    setIsAdjustOpen(true)
  }

  const handleSuccess = () => {
    router.refresh()
  }

  return (
    <>
      <Popover open={menuOpen} onOpenChange={setMenuOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="outline"
            size="sm"
            className="flex-1 sm:flex-initial gap-1.5 text-xs font-bold cursor-pointer h-8 sm:h-9 px-2.5 sm:px-3"
            aria-label={t.accounts.manageAccountBtn}
          >
            <Settings2 className="w-3.5 h-3.5 text-foreground-secondary" />
            <span>{t.accounts.manageAccountBtn}</span>
            <ChevronDown className="w-3 h-3 text-foreground-secondary opacity-70" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" sideOffset={6} className="w-52 p-1.5">
          <div className="flex flex-col gap-0.5">
            <button
              type="button"
              onClick={openEdit}
              className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-semibold text-foreground hover:bg-foreground/5 transition-colors cursor-pointer"
            >
              <Pencil className="w-3.5 h-3.5 text-foreground-secondary shrink-0" />
              <span>{t.accounts.modalEditTitle || 'Edit Account'}</span>
            </button>
            <button
              type="button"
              onClick={openAdjust}
              className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-semibold text-foreground hover:bg-foreground/5 transition-colors cursor-pointer"
            >
              <Scale className="w-3.5 h-3.5 text-foreground-secondary shrink-0" />
              <span>{t.accounts.adjustBalanceBtn}</span>
            </button>
          </div>
        </PopoverContent>
      </Popover>

      <Modal
        isOpen={isEditOpen}
        onClose={clearDraftOnClose(`account:${account.id}`, () => setIsEditOpen(false))}
        title={t.accounts.modalEditTitle || 'Edit Account'}
        maxWidth="md"
      >
        <AccountForm
          initialData={account}
          onSuccess={() => {
            setIsEditOpen(false)
            handleSuccess()
          }}
        />
      </Modal>

      <AdjustBalanceModal
        isOpen={isAdjustOpen}
        onClose={() => setIsAdjustOpen(false)}
        account={account}
        onSuccess={handleSuccess}
      />
    </>
  )
}
