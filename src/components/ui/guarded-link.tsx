'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import type { ComponentProps } from 'react'
import { useUnsavedChangesContext } from '@/lib/context/unsaved-changes-context'

type GuardedLinkProps = Omit<ComponentProps<typeof Link>, 'href'> & {
  href: string
}

/**
 * Drop-in `<Link>` for "back to parent" / leave-form links. Navigation runs
 * normally when the form is clean; when the top-most form is dirty the shared
 * Save / Discard / Keep editing dialog opens instead and the link target is
 * queued until the user decides.
 */
export function GuardedLink({ href, onNavigate, ...props }: GuardedLinkProps) {
  const router = useRouter()
  const { isBlocked, requestNavigation } = useUnsavedChangesContext()

  return (
    <Link
      {...props}
      href={href}
      onNavigate={(event) => {
        onNavigate?.(event)
        if (!isBlocked) return
        event.preventDefault()
        requestNavigation(() => router.push(href))
      }}
    />
  )
}
