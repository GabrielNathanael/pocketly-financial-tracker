'use client'

import React, { InputHTMLAttributes, forwardRef } from 'react'
import { cn } from '@/lib/utils/cn'
import { NumberInput } from '@/components/ui/number-input'
import { getCurrencyMinorUnit } from '@/lib/utils/currency'
import { normalizeCurrencyCode } from '@/lib/constants/currencies'

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string
  labelExtra?: React.ReactNode
  error?: string
  leftIcon?: React.ReactNode
  rightIcon?: React.ReactNode
  numberMode?: 'currency' | 'decimal'
  currency?: string
  numberDecimalScale?: number
  numberMaxDigits?: number
  numberThousandsShortcuts?: boolean
}

export const Input = forwardRef<HTMLInputElement, InputProps>(
  ({ className, label, labelExtra, error, leftIcon, rightIcon, id, ...props }, ref) => {
    const inputId = id || (label ? label.toLowerCase().replace(/\s+/g, '-') : undefined)
    const errorId = error && inputId ? `${inputId}-error` : undefined
    const describedBy = [errorId, props['aria-describedby']].filter(Boolean).join(' ') || undefined

    if (props.type === 'number') {
      const {
        value,
        onChange,
        placeholder,
        required,
        disabled,
        max,
        step,
        autoFocus,
        numberMode = 'currency',
        numberDecimalScale,
        numberMaxDigits,
        numberThousandsShortcuts,
        currency,
        'aria-label': ariaLabel,
      } = props
      const stringValue = value === undefined || value === null ? '' : String(value)
      const stepText = step === undefined ? undefined : String(step)
      const stepDecimalScale = stepText?.includes('.')
        ? stepText.split('.')[1]?.length
        : undefined
      const resolvedCurrencyCode = currency ? normalizeCurrencyCode(currency) : undefined
      const minorUnit = resolvedCurrencyCode ? getCurrencyMinorUnit(resolvedCurrencyCode) : undefined
      const resolvedAllowDecimal =
        numberMode === 'decimal' ||
        (minorUnit !== undefined ? minorUnit > 0 : false)
      const resolvedDecimalScale =
        numberDecimalScale ??
        stepDecimalScale ??
        (minorUnit !== undefined && minorUnit > 0 ? minorUnit : undefined)

      return (
        <NumberInput
          id={inputId}
          label={label}
          labelExtra={labelExtra}
          value={stringValue}
          onValueChange={(nextValue) => {
            onChange?.({
              target: { value: nextValue },
              currentTarget: { value: nextValue },
            } as React.ChangeEvent<HTMLInputElement>)
          }}
          suffix={rightIcon}
          leftIcon={leftIcon}
          error={error}
          errorId={errorId}
          ariaInvalid={error ? true : undefined}
          placeholder={placeholder}
          required={required}
          disabled={disabled}
          allowDecimal={resolvedAllowDecimal}
          decimalScale={resolvedDecimalScale}
          mode={numberMode}
          currency={currency}
          maxDigits={numberMaxDigits}
          showThousandsShortcuts={numberThousandsShortcuts}
          max={max}
          autoFocus={autoFocus}
          ariaLabel={ariaLabel}
          className={className}
        />
      )
    }

    return (
      <div className="w-full flex flex-col gap-1.5">
        {label && (
          <div className="flex items-center gap-1.5">
            <label
              htmlFor={inputId}
              className="text-[11px] font-bold uppercase tracking-wider text-foreground-secondary"
            >
              {label}
            </label>
            {labelExtra}
          </div>
        )}
        <div className="relative flex items-center">
          {leftIcon && (
            <div className="z-10 absolute left-3 text-foreground-secondary pointer-events-none flex items-center">
              {leftIcon}
            </div>
          )}
          <input
            id={inputId}
            ref={ref}
            aria-invalid={error ? true : props['aria-invalid']}
            aria-describedby={describedBy}
            className={cn(
              'w-full glass text-foreground rounded-lg px-3.5 py-2.5 text-sm transition-colors focus:border-border-strong placeholder:text-foreground-secondary disabled:opacity-50',
              leftIcon && 'pl-9',
              rightIcon && 'pr-9',
              error && 'border-destructive focus:border-destructive',
              className
            )}
            {...props}
          />
          {rightIcon && (
            <div className="absolute right-3 text-foreground-secondary flex items-center">
              {rightIcon}
            </div>
          )}
        </div>
        {error && <p id={errorId} role="alert" className="text-xs font-semibold text-destructive mt-0.5">{error}</p>}
      </div>
    )
  }
)
Input.displayName = 'Input'
