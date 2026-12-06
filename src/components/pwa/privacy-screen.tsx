'use client'

import React, { useEffect } from 'react'
import Image from 'next/image'
import { usePrivacyScreenEnabled } from '@/lib/storage/privacy-screen'

const COVER_ID = 'pocketly-privacy-cover'

/**
 * Best-effort privacy cover for the OS "recent apps" snapshot.
 *
 * The task-switcher thumbnail is captured by the OS, not by the web page. We
 * toggle a permanently mounted overlay straight from the native event handler
 * (no React render round-trip) as a best-effort cover. Caveat: browsers are not
 * required to repaint after `visibilitychange: hidden` — iOS Safari explicitly
 * tears down the render tree — so this CANNOT guarantee the thumbnail is
 * covered. Masking sensitive amounts by default is the only reliable web-side
 * mitigation; a native wrapper (e.g. Capacitor privacy-screen) is the real fix.
 */
export function PrivacyScreen() {
  const enabled = usePrivacyScreenEnabled()

  useEffect(() => {
    let coveredNow = false

    const cover = () => {
      if (coveredNow) return
      coveredNow = true
      // Tutup snapshot "recent apps" saja. Jangan ubah privacy mode pilihan user:
      // mask nominal tetap mengikuti toggleprivasi yang ia simpan sendiri.
      document.getElementById(COVER_ID)?.style.setProperty('display', 'flex')
    }

    const reveal = () => {
      if (!coveredNow) return
      coveredNow = false
      document.getElementById(COVER_ID)?.style.setProperty('display', 'none')
    }

    if (!enabled) {
      document.getElementById(COVER_ID)?.style.setProperty('display', 'none')
      return
    }

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') cover()
      else reveal()
    }
    const onFocus = () => {
      if (document.visibilityState !== 'hidden') reveal()
    }
    const onFreeze = () => cover()
    const onResume = () => {
      if (document.visibilityState !== 'hidden') reveal()
    }

    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('pagehide', cover)
    window.addEventListener('pageshow', reveal)
    // Mobile app-switching does not reliably fire pagehide: these are the
    // extra signals we can still catch before the document is backgrounded.
    window.addEventListener('blur', cover)
    window.addEventListener('focus', onFocus)
    window.addEventListener('freeze', onFreeze)
    window.addEventListener('resume', onResume)

    // Already hidden when the effect mounts (e.g. restored from BFCache).
    if (document.visibilityState === 'hidden') cover()

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('pagehide', cover)
      window.removeEventListener('pageshow', reveal)
      window.removeEventListener('blur', cover)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('freeze', onFreeze)
      window.removeEventListener('resume', onResume)
      reveal()
    }
  }, [enabled])

  return (
    <div
      id={COVER_ID}
      className="fixed inset-0 z-[9999] flex flex-col items-center justify-center gap-3 bg-canvas text-foreground"
      style={{ display: 'none' }}
      aria-hidden="true"
    >
      <Image
        src="/favicon/android-chrome-512x512.png?v=2"
        alt="Pocketly"
        width={72}
        height={72}
        className="w-18 h-18 object-contain"
        priority
      />
      <span className="text-lg font-black tracking-tight">Pocketly</span>
      <span className="text-xs font-mono text-foreground-muted">••••••••</span>
    </div>
  )
}
