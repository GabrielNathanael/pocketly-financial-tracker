'use client'

import React from 'react'
import { Button } from '@/components/ui/button'
import { DynamicIcon } from '@/components/ui/dynamic-icon'
import { Mascot, type MascotMood } from '@/components/ui/mascot'

interface EmptyStateProps {
  icon?: string
  title: string
  description: string
  actionLabel?: string
  onAction?: () => void
  secondaryActionLabel?: string
  onSecondaryAction?: () => void
  mascot?: MascotMood
  mascotSize?: 'sm' | 'md'
}

export function EmptyState({
  icon = 'Inbox',
  title,
  description,
  actionLabel,
  onAction,
  secondaryActionLabel,
  onSecondaryAction,
  mascot,
  mascotSize = 'md',
}: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center py-10 px-4 text-center glass-soft rounded-xl">
      {mascot ? (
        <div className="mb-3" data-pocky-inline>
          <Mascot
            mood={mascot}
            showTip={false}
            className={mascotSize === 'sm' ? 'w-14 h-14' : 'w-20 h-20'}
          />
        </div>
      ) : (
        <div className="w-11 h-11 glass-soft rounded-lg text-foreground-secondary flex items-center justify-center mb-3">
          <DynamicIcon name={icon} className="w-5 h-5" />
        </div>
      )}
      <h4 className="text-sm font-bold text-foreground tracking-tight">
        {title}
      </h4>
      <p className="text-xs text-foreground-secondary max-w-xs mt-1 mb-4 leading-relaxed">
        {description}
      </p>
      {(actionLabel || secondaryActionLabel) && (
        <div className="flex flex-wrap items-center justify-center gap-2">
          {actionLabel && onAction && (
            <Button size="sm" onClick={onAction}>
              {actionLabel}
            </Button>
          )}
          {secondaryActionLabel && onSecondaryAction && (
            <Button size="sm" variant="ghost" onClick={onSecondaryAction}>
              {secondaryActionLabel}
            </Button>
          )}
        </div>
      )}
    </div>
  )
}
