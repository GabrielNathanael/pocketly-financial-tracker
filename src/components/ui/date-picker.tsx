'use client'

import * as React from 'react'
import * as PopoverPrimitive from '@radix-ui/react-popover'
import { Calendar as CalendarIcon, ChevronLeft, ChevronRight, X } from 'lucide-react'
import {
  format,
  parseISO,
  startOfMonth,
  endOfMonth,
  eachDayOfInterval,
  isSameDay,
  addMonths,
  subMonths,
  addYears,
  subYears,
} from 'date-fns'
import { id as idLocale, enUS as enLocale } from 'date-fns/locale'
import { useLanguage } from '@/lib/i18n/language-context'
import { useTodayDateStringInTimeZone } from '@/lib/timezone/timezone-context'
import { cn } from '@/lib/utils/cn'

interface DatePickerProps {
  value: string // 'YYYY-MM-DD'
  onChange: (value: string) => void
  className?: string
  placeholder?: string
  clearable?: boolean
  disabled?: boolean
  /** Today/Yesterday shortcuts. Default true; hide for birth dates etc. */
  showQuickActions?: boolean
}

export function DatePicker({
  value,
  onChange,
  className,
  placeholder,
  clearable = true,
  disabled = false,
  showQuickActions = true,
}: DatePickerProps) {
  const { language, t } = useLanguage()
  const todayStr = useTodayDateStringInTimeZone()
  const locale = language === 'en' ? enLocale : idLocale
  const [open, setOpen] = React.useState(false)
  // Day grid, or the month grid used to jump decades (birth dates etc.).
  const [view, setView] = React.useState<'days' | 'months'>('days')

  const defaultPlaceholder = placeholder || t.common.selectDatePlaceholder

  const selectedDate = React.useMemo(() => {
    try {
      return value ? parseISO(value) : parseISO(todayStr)
    } catch {
      return parseISO(todayStr)
    }
  }, [value, todayStr])

  const [navMonth, setNavMonth] = React.useState<Date | null>(null)
  const currentMonth = navMonth || selectedDate

  const daysInMonth = React.useMemo(() => {
    const start = startOfMonth(currentMonth)
    const end = endOfMonth(currentMonth)
    return eachDayOfInterval({ start, end })
  }, [currentMonth])

  // Leading empty cells for day of week alignment
  const startDayOfWeek = startOfMonth(currentMonth).getDay() // 0 is Sunday

  const handleSelect = (day: Date) => {
    const formatted = format(day, 'yyyy-MM-dd')
    onChange(formatted)
    setOpen(false)
  }

  const handleClear = (e: React.MouseEvent) => {
    e.stopPropagation()
    onChange('')
    setOpen(false)
  }

  const setQuickDate = (type: 'today' | 'yesterday') => {
    let formatted = todayStr
    if (type === 'yesterday') {
      const [year, month, day] = todayStr.split('-').map(Number)
      formatted = new Date(Date.UTC(year, month - 1, day - 1)).toISOString().slice(0, 10)
    }
    onChange(formatted)
    setNavMonth(parseISO(formatted))
    setOpen(false)
  }

  return (
    <PopoverPrimitive.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setView('days')
      }}
    >
      <PopoverPrimitive.Trigger asChild>
        <button
          type="button"
          disabled={disabled}
          className={cn(
            'flex items-center justify-between gap-2 px-3 py-1.5 sm:py-2 rounded-lg text-xs font-semibold glass text-foreground hover:glass-soft focus:outline-none focus:border-border-strong transition-colors cursor-pointer w-full text-left disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:glass-soft',
            className
          )}
        >
          <div className="flex items-center gap-2 truncate">
            <CalendarIcon className="w-3.5 h-3.5 text-foreground-secondary shrink-0" />
            <span className="truncate">
              {value
                ? format(selectedDate, language === 'en' ? 'MMMM d, yyyy' : 'd MMMM yyyy', { locale })
                : defaultPlaceholder}
            </span>
          </div>

          {clearable && !disabled && value && (
            <span
              role="button"
              tabIndex={0}
              onClick={handleClear}
              className="p-0.5 rounded hover:glass-soft text-foreground-secondary hover:text-destructive transition-colors cursor-pointer shrink-0"
              title="Reset"
            >
              <X className="w-3 h-3" />
            </span>
          )}
        </button>
      </PopoverPrimitive.Trigger>

      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          align="start"
          sideOffset={4}
          className="glass-strong z-50 w-64 p-3 rounded-xl text-foreground animate-in fade-in-0 zoom-in-95"
        >
          {/* Quick Buttons */}
          {showQuickActions && (
          <div className="grid grid-cols-2 gap-1.5 mb-2.5 pb-2 border-b border-border">
            <button
              type="button"
              onClick={() => setQuickDate('today')}
              className="px-2 py-1 glass-soft rounded-md text-[11px] font-semibold text-foreground transition-colors cursor-pointer text-center hover:glass"
            >
              {t.common.today}
            </button>
            <button
              type="button"
              onClick={() => setQuickDate('yesterday')}
              className="px-2 py-1 glass-soft rounded-md text-[11px] font-semibold text-foreground transition-colors cursor-pointer text-center hover:glass"
            >
              {t.common.yesterday}
            </button>
          </div>
          )}

          {view === 'days' ? (
            <>
              {/* Month Header Navigation */}
              <div className="flex items-center justify-between mb-2">
                <button
                  type="button"
                  onClick={() => setNavMonth(subMonths(currentMonth, 1))}
                  className="p-1 rounded-md hover:glass-soft text-foreground-secondary hover:text-foreground transition-colors cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={() => setView('months')}
                  className="px-2 py-0.5 rounded-md text-xs font-bold font-mono hover:glass-soft transition-colors cursor-pointer"
                >
                  {format(currentMonth, 'MMMM yyyy', { locale })}
                </button>

                <button
                  type="button"
                  onClick={() => setNavMonth(addMonths(currentMonth, 1))}
                  className="p-1 rounded-md hover:glass-soft text-foreground-secondary hover:text-foreground transition-colors cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>

              {/* Day of Week Headers */}
              <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-bold text-foreground-secondary mb-1">
                {(language === 'en'
                  ? ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']
                  : ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab']
                ).map((day) => (
                  <span key={day}>{day}</span>
                ))}
              </div>

              {/* Calendar Days Grid */}
              <div className="grid grid-cols-7 gap-1">
                {Array.from({ length: startDayOfWeek }).map((_, idx) => (
                  <div key={`empty-${idx}`} />
                ))}

                {daysInMonth.map((day) => {
                  const isSelected = value && isSameDay(day, selectedDate)
                  const isToday = format(day, 'yyyy-MM-dd') === todayStr

                  return (
                    <button
                      key={day.toISOString()}
                      type="button"
                      onClick={() => handleSelect(day)}
                      className={cn(
                        'h-7 w-7 rounded-md text-xs font-mono flex items-center justify-center transition-colors cursor-pointer',
                        isSelected
                          ? 'gloss-strong font-bold shadow-2xs'
                          : isToday
                          ? 'border border-border-strong font-bold text-foreground'
                          : 'hover:glass-soft text-foreground'
                      )}
                    >
                      {format(day, 'd')}
                    </button>
                  )
                })}
              </div>
            </>
          ) : (
            <>
              {/* Year navigation + month grid (jump decades quickly) */}
              <div className="flex items-center justify-between mb-2">
                <button
                  type="button"
                  onClick={() => setNavMonth(subYears(currentMonth, 1))}
                  className="p-1 rounded-md hover:glass-soft text-foreground-secondary hover:text-foreground transition-colors cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={() => setView('days')}
                  className="px-2 py-0.5 rounded-md text-xs font-bold font-mono hover:glass-soft transition-colors cursor-pointer"
                >
                  {format(currentMonth, 'yyyy')}
                </button>

                <button
                  type="button"
                  onClick={() => setNavMonth(addYears(currentMonth, 1))}
                  className="p-1 rounded-md hover:glass-soft text-foreground-secondary hover:text-foreground transition-colors cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-3 gap-1">
                {Array.from({ length: 12 }, (_, index) => {
                  const month = new Date(currentMonth.getFullYear(), index, 1)
                  const active = currentMonth.getMonth() === index
                  return (
                    <button
                      key={index}
                      type="button"
                      onClick={() => {
                        setNavMonth(month)
                        setView('days')
                      }}
                      className={cn(
                        'h-8 rounded-md text-xs font-semibold transition-colors cursor-pointer',
                        active
                          ? 'gloss-strong font-bold'
                          : 'hover:glass-soft text-foreground'
                      )}
                    >
                      {format(month, 'MMM', { locale })}
                    </button>
                  )
                })}
              </div>
            </>
          )}
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  )
}
