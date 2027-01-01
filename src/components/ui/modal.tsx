'use client'

import React, { useEffect, useId, useRef } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { cn } from '@/lib/utils/cn'
import { lockBodyScroll, unlockBodyScroll } from '@/lib/utils/scroll-lock'
import { useLanguage } from '@/lib/i18n/language-context'

function getFocusable(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )
  ).filter((el) => !el.hasAttribute('disabled') && el.getAttribute('aria-hidden') !== 'true')
}

interface ModalProps {
  isOpen: boolean
  onClose: () => void
  title?: string
  description?: string
  children: React.ReactNode
  className?: string
  wrapperClassName?: string
  maxWidth?: 'sm' | 'md' | 'lg' | 'xl'
  mobileSheet?: boolean
  /** Dialog surface: strong glass (default) or the card glass surface. */
  surface?: 'strong' | 'card'
}

export function Modal({
  isOpen,
  onClose,
  title,
  description,
  children,
  className,
  wrapperClassName,
  maxWidth = 'md',
  mobileSheet = false,
  surface = 'strong',
}: ModalProps) {
  const { t } = useLanguage()
  const [isMounted, setIsMounted] = React.useState(isOpen)
  const [isClosing, setIsClosing] = React.useState(false)
  const lockedByMeRef = useRef(false)
  const closeFrameRef = useRef<number | null>(null)
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const restoreFocusRef = useRef<HTMLElement | null>(null)
  const wasMountedRef = useRef(false)
  const titleId = useId()
  const descriptionId = useId()

  useEffect(() => {
    if (closeFrameRef.current !== null) {
      cancelAnimationFrame(closeFrameRef.current)
      closeFrameRef.current = null
    }
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }

    if (isOpen) {
      closeFrameRef.current = requestAnimationFrame(() => {
        closeFrameRef.current = null
        setIsClosing(false)
        if (!isMounted) setIsMounted(true)
      })
    } else if (isMounted) {
      const prefersReducedMotion = window.matchMedia(
        '(prefers-reduced-motion: reduce)'
      ).matches
      const finishClose = () => {
        closeTimerRef.current = null
        setIsMounted(false)
        setIsClosing(false)
      }

      if (prefersReducedMotion) {
        closeTimerRef.current = setTimeout(finishClose, 0)
      } else {
        closeFrameRef.current = requestAnimationFrame(() => {
          closeFrameRef.current = null
          setIsClosing(true)
          closeTimerRef.current = setTimeout(finishClose, 180)
        })
      }
    }

    return () => {
      if (closeFrameRef.current !== null) {
        cancelAnimationFrame(closeFrameRef.current)
        closeFrameRef.current = null
      }
      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current)
        closeTimerRef.current = null
      }
    }
  }, [isOpen, isMounted])

  useEffect(() => {
    if (isMounted) {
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
  }, [isMounted])

  useEffect(() => {
    if (isMounted && !wasMountedRef.current) {
      restoreFocusRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null
      requestAnimationFrame(() => {
        const panel = panelRef.current
        if (!panel) return
        const focusable = getFocusable(panel)
        ;(focusable[0] ?? panel).focus()
      })
    }
    if (!isMounted && wasMountedRef.current) {
      restoreFocusRef.current?.focus?.()
      restoreFocusRef.current = null
    }
    wasMountedRef.current = isMounted
  }, [isMounted])

  useEffect(() => {
    if (!isMounted || !isOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
        return
      }
      if (e.key !== 'Tab') return
      const panel = panelRef.current
      if (!panel) return
      const focusable = getFocusable(panel)
      if (focusable.length === 0) {
        e.preventDefault()
        panel.focus()
        return
      }
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      const active = document.activeElement as HTMLElement | null
      if (e.shiftKey) {
        if (active === first || !panel.contains(active)) {
          e.preventDefault()
          last.focus()
        }
      } else if (active === last) {
        e.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [isMounted, isOpen, onClose])

  if (!isMounted) return null

  const maxWidths = {
    sm: 'max-w-sm',
    md: 'max-w-md',
    lg: 'max-w-lg',
    xl: 'max-w-xl',
  }

  return createPortal(
    <div
      aria-hidden={!isOpen}
      className={cn(
        'fixed inset-0 z-50 flex items-center justify-center p-4',
        mobileSheet && 'max-sm:items-end max-sm:p-0',
        !isOpen && 'pointer-events-none',
        wrapperClassName
      )}
    >
      {/* Crisp Solid Backdrop */}
      <div
        className={cn(
          'fixed inset-0 bg-overlay',
          isClosing ? 'modal-backdrop-exit' : 'modal-backdrop-enter'
        )}
        onClick={isOpen ? onClose : undefined}
      />

      {/* Modal Box */}
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        className={cn(
          'relative w-full rounded-xl z-10 overflow-hidden flex flex-col max-h-[90vh] outline-none',
          surface === 'card' ? 'glass-card' : 'glass-strong',
          mobileSheet
            ? isClosing
              ? 'mobile-sheet-panel-exit'
              : 'mobile-sheet-panel-enter'
            : isClosing
              ? 'modal-panel-exit'
              : 'modal-panel-enter',
          maxWidths[maxWidth],
          mobileSheet &&
            'max-sm:max-w-none max-sm:max-h-[85dvh] max-sm:rounded-b-none max-sm:rounded-t-2xl',
          className
        )}
      >
        {(title || description) && (
          <div className="flex items-center justify-between px-5 py-4 border-b border-border">
            <div>
              {title && (
                <h3 id={titleId} className="font-bold text-base text-foreground">
                  {title}
                </h3>
              )}
              {description && (
                <p id={descriptionId} className="text-xs text-foreground-secondary mt-0.5">
                  {description}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label={t.common.close}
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
