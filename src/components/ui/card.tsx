'use client'

import React from 'react'
import { cn } from '@/lib/utils/cn'

interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?: 'default' | 'flat' | 'contrast' | 'inset'
}

export function Card({ className, variant = 'default', children, ...props }: CardProps) {
  const variants = {
    default:
      'glass rounded-xl',
    flat:
      'glass rounded-xl',
    contrast:
      'bg-surface-inverse text-foreground-inverse border border-border-inverse rounded-xl',
    inset:
      'glass-soft rounded-lg',
  }

  return (
    <div
      className={cn('p-4 sm:p-5 transition-colors', variants[variant], className)}
      {...props}
    >
      {children}
    </div>
  )
}
