'use client'

import React, { useSyncExternalStore } from 'react'
import { useTheme } from '@/components/layout/theme-provider'
import { useLanguage } from '@/lib/i18n/language-context'
import { Sun, Moon, Monitor } from 'lucide-react'
import { cn } from '@/lib/utils/cn'
import { SegmentedSwitch } from '@/components/ui/segmented-switch'

const subscribe = () => () => {}
const getSnapshot = () => true
const getServerSnapshot = () => false

export function ThemeToggle({
  className,
  showLabels = false,
}: {
  className?: string
  showLabels?: boolean
}) {
  const { theme, setTheme } = useTheme()
  const { t } = useLanguage()
  const mounted = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)

  const items = [
    {
      id: 'light' as const,
      icon: Sun,
      label: t.common.themeLight,
    },
    {
      id: 'dark' as const,
      icon: Moon,
      label: t.common.themeDark,
    },
    {
      id: 'system' as const,
      icon: Monitor,
      label: t.common.themeSystem,
    },
  ]

  return (
    <SegmentedSwitch
      ariaLabel="Theme"
      layout={showLabels ? 'grid' : 'inline'}
      paddingPx={2}
      containerClassName={cn(
        'glass rounded-lg',
        showLabels ? 'w-full sm:w-auto' : undefined,
        className,
      )}
      buttonClassName={showLabels ? 'px-3 py-1.5 text-xs w-full' : 'p-1.5'}
      indicatorClassName="gloss-strong"
      options={items.map(({ id, icon: Icon, label }) => ({
        value: id,
        label: (
          <>
            <Icon className="w-3.5 h-3.5" />
            {showLabels && <span className="text-xs">{label}</span>}
          </>
        ),
        ariaLabel: label,
        title: label,
      }))}
      value={mounted ? theme : ''}
      onChange={(value) => setTheme(value as typeof theme)}
      renderOption={(option, button) => (
        <div key={option.value} className="relative group">
          {button}
          {/* Hover Floating Tooltip (Positioned below to prevent clipping at top edges) */}
          <div className="pointer-events-none absolute top-full left-1/2 -translate-x-1/2 mt-1.5 hidden group-hover:flex flex-col items-center z-50 animate-in fade-in-0 zoom-in-95 duration-150">
            <div className="w-1.5 h-1.5 rotate-45 gloss-strong -mb-1" />
            <div className="px-2 py-0.5 rounded-md gloss-strong text-[10px] font-bold whitespace-nowrap shadow-md">
              {option.ariaLabel}
            </div>
          </div>
        </div>
      )}
    />
  )
}
