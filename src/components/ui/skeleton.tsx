'use client'

import React from 'react'
import { cn } from '@/lib/utils/cn'

export function Skeleton({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn('glass-soft animate-pulse rounded', className)}
      {...props}
    />
  )
}
