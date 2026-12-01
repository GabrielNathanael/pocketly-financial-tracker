'use client'

import React, { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { cn } from '@/lib/utils/cn'
import { lockBodyScroll, unlockBodyScroll } from '@/lib/utils/scroll-lock'

interface ModalProps {
  isOpen: boolean
  onClose: () => void
  title?: string
  description?: string
  children: React.ReactNode
  className?: string
  maxWidth?: 'sm' | 'md' | 'lg' | 'xl'
}

export function Modal({
  isOpen,
  onClose,
  title,
  description,
  children,
  className,
  maxWidth = 'md',
}: ModalProps) {
  const lockedByMeRef = useRef(false)

  useEffect(() => {
    if (isOpen) {
      if (!lockedByMeRef.current) {
        lockBodyScroll()
        lockedByMeRef.current = true
      }
    } else if (lockedByMeRef.current) {
      unlockBodyScroll()
      lockedByMeRef.current = false
    }

    return () => {
      if (lockedByMeRef.current) {
        unlockBodyScroll()
        lockedByMeRef.current = false
      }
    }
  }, [isOpen])

  if (!isOpen) return null

  const maxWidths = {
    sm: 'max-w-sm',
    md: 'max-w-md',
    lg: 'max-w-lg',
    xl: 'max-w-xl',
  }

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      {/* Crisp Solid Backdrop */}
      <div
        className="fixed inset-0 bg-overlay transition-opacity"
        onClick={onClose}
      />

      {/* Modal Box */}
      <div
        className={cn(
          'relative w-full glass-strong rounded-xl z-10 overflow-hidden flex flex-col max-h-[90vh]',
          maxWidths[maxWidth],
          className
        )}
      >
        {(title || description) && (
          <div className="flex items-center justify-between px-5 py-4 border-b border-border">
            <div>
              {title && (
                <h3 className="font-bold text-base text-foreground">
                  {title}
                </h3>
              )}
              {description && (
                <p className="text-xs text-foreground-secondary mt-0.5">
                  {description}
                </p>
              )}
            </div>
            <button
              onClick={onClose}
              className="text-foreground-secondary hover:text-foreground p-1 rounded-md hover:glass-soft transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
        <div className="p-5 overflow-y-auto">{children}</div>
      </div>
    </div>,
    document.body
  )
}
