'use client'

import React, { createContext, useContext, useState } from 'react'
import { Language, translations } from '@/lib/i18n/translations'
import { updateUserLanguage } from '@/actions/user-settings'

interface LanguageContextType {
  language: Language
  setLanguage: (lang: Language) => void
  t: typeof translations.id
}

const LanguageContext = createContext<LanguageContextType | undefined>(undefined)

// Same name for the localStorage key and the cookie: the root layout reads
// the cookie and passes it as `initialLanguage`, so the server render and
// the first client render agree. Reading localStorage only in an effect
// (the previous behavior) flipped the language after mount, which is a
// hydration mismatch for any streamed subtree — e.g. BottomNav behind the
// layout <Suspense> — that hydrates after the effect has run.
const LANGUAGE_STORAGE_KEY = 'pocketly_lang'
const LANGUAGE_COOKIE_MAX_AGE = 31536000

function isLanguage(value: string | null): value is Language {
  return value === 'id' || value === 'en'
}

function persistLanguage(lang: Language) {
  try {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, lang)
  } catch {
    // Ignored (privacy mode, SSR, etc.)
  }
  try {
    document.cookie = `${LANGUAGE_STORAGE_KEY}=${lang}; path=/; max-age=${LANGUAGE_COOKIE_MAX_AGE}; SameSite=Lax`
  } catch {
    // Ignored (privacy mode, SSR, etc.)
  }
}

const subscribeNoop = () => () => {}

export function LanguageProvider({
  children,
  initialLanguage,
}: {
  children: React.ReactNode
  initialLanguage?: Language
}) {
  const [override, setOverride] = useState<Language | null>(null)

  // Server snapshot (SSR + hydration first render) is the cookie-derived
  // language. The client snapshot additionally falls back to a legacy
  // localStorage-only value for users who predate the cookie;
  // useSyncExternalStore re-renders after hydration in that case instead
  // of mismatching.
  const getServerSnapshot = React.useCallback((): Language => initialLanguage ?? 'en', [initialLanguage])
  const getClientSnapshot = React.useCallback((): Language => {
    if (initialLanguage) return initialLanguage
    try {
      const saved = localStorage.getItem(LANGUAGE_STORAGE_KEY)
      return isLanguage(saved) ? saved : 'en'
    } catch {
      return 'en'
    }
  }, [initialLanguage])

  const storedLanguage = React.useSyncExternalStore(
    subscribeNoop,
    getClientSnapshot,
    getServerSnapshot,
  )

  // Keep localStorage and the cookie in sync with the resolved language
  // (one-time migration writes the cookie for localStorage-only users so
  // later server renders match on the first paint).
  React.useEffect(() => {
    persistLanguage(storedLanguage)
  }, [storedLanguage])

  const language = override ?? storedLanguage

  const setLanguage = (lang: Language) => {
    setOverride(lang)
    persistLanguage(lang)
    // Best-effort: keep the server-side language in sync for server-rendered
    // features (push notification copy). Never block the local UI on it.
    void updateUserLanguage(lang).catch(() => {})
  }

  const t = translations[language]

  return (
    <LanguageContext.Provider value={{ language, setLanguage, t }}>
      {children}
    </LanguageContext.Provider>
  )
}

export function useLanguage() {
  const context = useContext(LanguageContext)
  if (!context) {
    throw new Error('useLanguage must be used within a LanguageProvider')
  }
  return context
}
