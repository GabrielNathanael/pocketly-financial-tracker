'use client'

import React from 'react'
import { cn } from '@/lib/utils/cn'

interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: 'default' | 'success' | 'warning' | 'danger' | 'info' | 'outline' | 'flat'
}

export function Badge({ className, variant = 'default', children, ...props }: BadgeProps) {
  const variants = {
    default:
      'celestial-primary-chip',
    success:
      'celestial-success-chip',
    warning:
      'celestial-warning-chip',
    danger:
      'celestial-destructive-chip',
    info:
      'celestial-info-chip',
    outline:
      'glass-soft text-foreground-secondary',
    flat:
      'bg-surface-inverse text-foreground-inverse',
  }

  return (
    <span
      className={cn(
        'inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider',
        variants[variant],
        className
      )}
      {...props}
    >
      {children}
    </span>
  )
}
