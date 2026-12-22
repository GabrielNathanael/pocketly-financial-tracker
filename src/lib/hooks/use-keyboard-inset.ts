'use client'

import { useEffect, useState } from 'react'

/**
 * Height (px) of the on-screen keyboard overlapping the app, tracked through
 * the visual viewport.
 *
 * iOS Safari/PWA never shrinks the layout viewport for the keyboard: only the
 * visual viewport shrinks (and may pan, raising `offsetTop`), so `fixed`
 * bottom UI sits behind the keyboard. With `interactive-widget=
 * resizes-content` (viewport export in app/layout.tsx) Android Chrome already
 * shrinks the layout viewport, so the computed inset stays 0 there and nothing
 * is lifted twice. Clamped to >= 0 because the visual viewport can be offset
 * (panned) while the keyboard is open.
 */
export function useKeyboardInset(active: boolean): number {
  const [inset, setInset] = useState(0)

  useEffect(() => {
    if (!active || typeof window === 'undefined') return
    const viewport = window.visualViewport
    if (!viewport) return

    let frame = 0
    const update = () => {
      frame = 0
      const next = Math.max(
        0,
        Math.round(window.innerHeight - viewport.height - viewport.offsetTop)
      )
      setInset((prev) => (prev === next ? prev : next))
    }
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(update)
    }

    update()
    viewport.addEventListener('resize', schedule)
    viewport.addEventListener('scroll', schedule)
    return () => {
      if (frame) window.cancelAnimationFrame(frame)
      viewport.removeEventListener('resize', schedule)
      viewport.removeEventListener('scroll', schedule)
      setInset(0)
    }
  }, [active])

  return inset
}
