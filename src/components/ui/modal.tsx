'use client'

import React, { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { cn } from '@/lib/utils/cn'
import { lockBodyScroll, unlockBodyScroll } from '@/lib/utils/scroll-lock'
import { useKeyboardInset } from '@/lib/hooks/use-keyboard-inset'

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
  const [isMounted, setIsMounted] = React.useState(isOpen)
  const [isClosing, setIsClosing] = React.useState(false)
  const lockedByMeRef = useRef(false)
  const closeFrameRef = useRef<number | null>(null)
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // The mobileSheet presentation is a bottom sheet on small screens: lift it
  // above the iOS keyboard (Android resizes the viewport, inset 0 there).
  const keyboardInset = useKeyboardInset(isOpen && mobileSheet)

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
      style={
        mobileSheet && keyboardInset > 0
          ? { paddingBottom: keyboardInset }
          : undefined
      }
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
        className={cn(
          'relative w-full rounded-xl z-10 overflow-hidden flex flex-col max-h-[90vh]',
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
        style={
          mobileSheet && keyboardInset > 0
            ? { maxHeight: `calc(100dvh - ${keyboardInset}px - 8px)` }
            : undefined
        }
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
