'use server'

import { revalidatePath } from 'next/cache'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { Debt, DebtPayment, DebtType, DebtStatus } from '@/types/database'
import { debtSchema, debtPaymentSchema } from '@/lib/validations/debt'
import { formatCurrency, roundMoney } from '@/lib/utils/currency'
import { DEFAULT_CURRENCY, normalizeCurrencyCodeStrict } from '@/lib/constants/currencies'

function isCurrencyFkError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false
  return error.code === '23503' && /currency/i.test(error.message || '')
}

function friendlyDbError(error: { code?: string; message?: string } | null | undefined, fallback = 'Database error'): string {
  if (isCurrencyFkError(error)) {
    return 'Unsupported or unavailable currency code. Please select a valid ISO currency.'
  }
  return error?.message || fallback
}

export interface EnrichedDebtPayment extends DebtPayment {
  transaction?: {
    id: string
    account_id: string
  } | null
}

export interface EnrichedDebtWithPayments extends Debt {
  payments: EnrichedDebtPayment[]
}

export async function getDebts(typeFilter?: DebtType | 'all', statusFilter?: DebtStatus | 'all'): Promise<EnrichedDebtWithPayments[]> {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return []
  let query = supabase
    .from('debts')
    .select(`
      *,
      payments:debt_payments(
        *,
        transaction:transactions(id, account_id)
      )
    `)
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })

  if (typeFilter && typeFilter !== 'all') {
    query = query.eq('type', typeFilter)
  }

  if (statusFilter && statusFilter !== 'all') {
    query = query.eq('status', statusFilter)
  }

  const { data, error } = await query

  if (error) {
    console.error('Error fetching debts:', error)
    return []
  }

  return (data as unknown as EnrichedDebtWithPayments[]) || []
}

export async function getDebtById(id: string): Promise<EnrichedDebtWithPayments | null> {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null
  const { data, error } = await supabase
    .from('debts')
    .select(`
      *,
      payments:debt_payments(
        *,
        transaction:transactions(id, account_id)
      )
    `)
    .eq('id', id)
    .eq('user_id', user.id)
    .single()

  if (error) return null
  return data as unknown as EnrichedDebtWithPayments
}

export async function createDebt(input: {
  type: DebtType
  counterpartyName: string
  initialAmount: number
  currency?: string
  dueDate?: string | null
  notes?: string | null
  accountId?: string | null
  recordTransaction?: boolean
}) {
  const validation = debtSchema.safeParse(input)
  if (!validation.success) {
    const firstIssue = validation.error.issues[0]
    return { error: firstIssue?.message || 'Invalid input' }
  }

  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Unauthorized' }
  }

  let currency: string = DEFAULT_CURRENCY
  if (validation.data.currency) {
    const normalizedCurrency = normalizeCurrencyCodeStrict(validation.data.currency)
    if (!normalizedCurrency) {
      return { error: 'Unsupported or invalid currency code.' }
    }
    currency = normalizedCurrency
  }
  const initialAmount = roundMoney(validation.data.initialAmount, currency)
  if (!Number.isFinite(initialAmount) || initialAmount <= 0) {
    return { error: 'Amount must be greater than 0' }
  }

  // If linking an account transaction on initial debt/receivable creation
  if (input.accountId && input.recordTransaction !== false) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: acc, error: accErr } = await (supabase.from('accounts') as any)
      .select('id, name, currency, current_balance')
      .eq('id', input.accountId)
      .eq('user_id', user.id)
      .single()

    if (accErr || !acc) {
      return { error: 'Akun terpilih tidak ditemukan' }
    }

    const accountCurrency = acc.currency ? normalizeCurrencyCodeStrict(acc.currency) : null
    if (!accountCurrency || accountCurrency !== currency) {
      return {
        error: `Mata uang akun (${acc.currency || '?'}) tidak sesuai dengan mata uang utang (${currency}).`,
      }
    }

    if (input.type === 'receivable') {
      const currentBal = Number(acc.current_balance) || 0
      if (currentBal - initialAmount < 0) {
        return {
          error: `Saldo akun (${acc.name}) tidak mencukupi untuk meminjamkan dana sebesar ${formatCurrency(initialAmount, acc.currency)}.`,
        }
      }
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: debt, error } = await (supabase.from('debts') as any)
    .insert({
      user_id: user.id,
      type: validation.data.type,
      counterparty_name: validation.data.counterpartyName.trim(),
      initial_amount: initialAmount,
      remaining_amount: initialAmount,
      currency,
      status: 'active',
      due_date: validation.data.dueDate || null,
      notes: validation.data.notes?.trim() || null,
    })
    .select()
    .single()

  if (error) {
    return { error: friendlyDbError(error, error.message) }
  }

  // Create linked initial disbursement/receipt transaction
  if (input.accountId && input.recordTransaction !== false) {
    const txType = validation.data.type === 'receivable' ? 'expense' : 'income'

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let { data: cat } = await (supabase.from('categories') as any)
      .select('id')
      .eq('user_id', user.id)
      .eq('name', 'Loan & Debt')
      .eq('type', txType)
      .limit(1)
      .maybeSingle()

    if (!cat) {
      const fallbackName = txType === 'expense' ? 'Other Expense' : 'Other Income'
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: fallbackCat } = await (supabase.from('categories') as any)
        .select('id')
        .eq('user_id', user.id)
        .eq('name', fallbackName)
        .limit(1)
        .maybeSingle()
      cat = fallbackCat
    }

    if (!cat) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: anyCat } = await (supabase.from('categories') as any)
        .select('id')
        .eq('user_id', user.id)
        .eq('type', txType)
        .limit(1)
        .maybeSingle()
      cat = anyCat
    }

    const counterpartyName = validation.data.counterpartyName.trim()
    const notes = validation.data.notes?.trim()
    const txDesc =
      validation.data.type === 'receivable'
        ? `Pemberian Pinjaman ke ${counterpartyName}${notes ? ` (${notes})` : ''} [Ref:debt-${debt.id}]`
        : `Pencairan Utang dari ${counterpartyName}${notes ? ` (${notes})` : ''} [Ref:debt-${debt.id}]`

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error: txError } = await (supabase.from('transactions') as any).insert({
      user_id: user.id,
      account_id: input.accountId,
      category_id: cat?.id || null,
      type: txType,
      amount: initialAmount,
      currency,
      description: txDesc,
      transaction_date: new Date().toISOString(),
    })
    if (txError) {
      return { error: friendlyDbError(txError, txError.message) }
    }
  }

  revalidatePath('/debts')
  revalidatePath('/accounts')
  revalidatePath('/net-worth')
  revalidatePath('/dashboard')
  revalidatePath('/transactions')
  revalidatePath('/reports')
  revalidatePath('/')
  return { data: debt }
}

export async function updateDebt(
  id: string,
  input: {
    counterpartyName: string
    dueDate?: string | null
    notes?: string | null
    status?: DebtStatus
  }
) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Unauthorized' }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (supabase.from('debts') as any)
    .update({
      counterparty_name: input.counterpartyName.trim(),
      due_date: input.dueDate || null,
      notes: input.notes?.trim() || null,
      status: input.status,
    })
    .eq('id', id)
    .eq('user_id', user.id)

  if (error) {
    return { error: error.message }
  }

  revalidatePath('/debts')
  revalidatePath(`/debts/${id}`)
  revalidatePath('/net-worth')
  revalidatePath('/dashboard')
  revalidatePath('/')
  return { success: true }
}

export async function deleteDebt(
  id: string,
  options: { deleteTransactions?: boolean } = {},
) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Unauthorized' }

  // Validasi kepemilikan debt sebelum menyentuh debt_payments/transactions
  // terkait (debt_payments tidak punya kolom user_id).
  const { data: ownedDebt } = await supabase
    .from('debts')
    .select('id')
    .eq('id', id)
    .eq('user_id', user.id)
    .maybeSingle()
  if (!ownedDebt) return { error: 'Data utang/piutang tidak ditemukan' }

  if (options.deleteTransactions) {
    // Remove only explicitly linked payment transactions and the initial
    // transaction tagged with this debt reference.
    const { data: payments, error: paymentsError } = await supabase
      .from('debt_payments')
      .select('linked_transaction_id')
      .eq('debt_id', id)
    if (paymentsError) return { error: paymentsError.message }

    const linkedTransactionIds = (payments || [])
      .map((payment) => payment.linked_transaction_id)
      .filter((transactionId): transactionId is string => Boolean(transactionId))

    if (linkedTransactionIds.length > 0) {
      const { error: paymentTransactionsError } = await supabase
        .from('transactions')
        .delete()
        .in('id', linkedTransactionIds)
        .eq('user_id', user.id)
      if (paymentTransactionsError) return { error: paymentTransactionsError.message }
    }

    const { error: initialTransactionError } = await supabase
      .from('transactions')
      .delete()
      .eq('user_id', user.id)
      .ilike('description', `%[Ref:debt-${id}]%`)
    if (initialTransactionError) return { error: initialTransactionError.message }
  } else {
    // Detach payment rows before deleting the debt. This protects the linked
    // transactions even if the deployed database uses a cascading FK/trigger.
    const { error: detachError } = await supabase
      .from('debt_payments')
      .update({ linked_transaction_id: null })
      .eq('debt_id', id)
    if (detachError) return { error: detachError.message }
  }

  // Payment rows cascade-delete after their transaction links are detached.
  const { error } = await supabase.from('debts').delete().eq('id', id).eq('user_id', user.id)

  if (error) {
    return { error: error.message }
  }

  revalidatePath('/debts')
  revalidatePath('/transactions')
  revalidatePath('/accounts')
  revalidatePath('/net-worth')
  revalidatePath('/dashboard')
  revalidatePath('/')
  return { success: true }
}

export async function addDebtPayment(input: {
  debtId: string
  amount: number
  paymentDate: string
  accountId?: string | null
}) {
  const validation = debtPaymentSchema.safeParse(input)
  if (!validation.success) {
    const firstIssue = validation.error.issues[0]
    return { error: firstIssue?.message || 'Invalid input' }
  }

  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Unauthorized' }
  }

  // 1. Fetch Debt Record
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: debt } = await (supabase.from('debts') as any).select('*').eq('id', input.debtId).eq('user_id', user.id).single()
  if (!debt) return { error: 'Data utang/piutang tidak ditemukan' }

  let debtCurrency: string = DEFAULT_CURRENCY
  if (debt.currency) {
    const normalizedDebtCurrency = normalizeCurrencyCodeStrict(debt.currency)
    if (!normalizedDebtCurrency) {
      return { error: 'Unsupported or invalid currency on this debt record.' }
    }
    debtCurrency = normalizedDebtCurrency
  }
  const amount = roundMoney(validation.data.amount, debtCurrency)
  if (!Number.isFinite(amount) || amount <= 0) {
    return { error: 'Amount must be greater than 0' }
  }

  let linkedTxId: string | null = null

  // 2. Multi-Currency & Balance Guard if account is selected
  if (input.accountId) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: acc, error: accErr } = await (supabase.from('accounts') as any)
      .select('id, name, currency, current_balance')
      .eq('id', input.accountId)
      .eq('user_id', user.id)
      .single()

    if (accErr || !acc) {
      return { error: 'Akun mutasi tidak ditemukan' }
    }

    // Strict Multi-Currency Rule: Account Currency must match Debt Currency
    const accountCurrency = acc.currency ? normalizeCurrencyCodeStrict(acc.currency) : null
    if (!accountCurrency) {
      return { error: 'Akun memiliki currency yang tidak valid/tidak didukung.' }
    }
    if (accountCurrency !== debtCurrency) {
      return {
        error: `Mata uang akun (${accountCurrency}) tidak sesuai dengan mata uang utang (${debtCurrency}). Silakan pilih akun bermata uang ${debtCurrency} atau lakukan konversi di menu Transfer.`,
      }
    }

    // Strict Non-Negative Balance Guard for Debt Payment (Expense)
    if (debt.type === 'debt') {
      const currentBal = Number(acc.current_balance) || 0
      if (currentBal - amount < 0) {
        return {
          error: `Saldo akun ${acc.name} tidak mencukupi untuk membayar cicilan. (Tersedia: ${formatCurrency(currentBal, accountCurrency)}, Dibutuhkan: ${formatCurrency(amount, accountCurrency)})`,
        }
      }
    }

    const txType = debt.type === 'debt' ? 'expense' : 'income'

    // Find Loan & Debt system category matching transaction type
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let { data: category } = await (supabase.from('categories') as any)
      .select('id')
      .eq('user_id', user.id)
      .eq('name', 'Loan & Debt')
      .eq('type', txType)
      .limit(1)
      .maybeSingle()

    if (!category) {
      const fallbackName = txType === 'expense' ? 'Other Expense' : 'Other Income'
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: fallbackCat } = await (supabase.from('categories') as any)
        .select('id')
        .eq('user_id', user.id)
        .eq('name', fallbackName)
        .limit(1)
        .maybeSingle()
      category = fallbackCat
    }

    if (!category) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: anyCat } = await (supabase.from('categories') as any)
        .select('id')
        .eq('user_id', user.id)
        .eq('type', txType)
        .limit(1)
        .maybeSingle()
      category = anyCat
    }

    if (category) {
      const desc = debt.type === 'debt'
        ? `Pembayaran Cicilan Utang ke ${debt.counterparty_name}`
        : `Penerimaan Pembayaran Piutang dari ${debt.counterparty_name}`

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: tx, error: txError } = await (supabase.from('transactions') as any)
        .insert({
          user_id: user.id,
          account_id: input.accountId,
          category_id: category.id,
          type: txType,
          amount,
          currency: debtCurrency,
          description: desc,
          transaction_date: validation.data.paymentDate,
        })
        .select('id')
        .single()

      if (txError) {
        return { error: friendlyDbError(txError, txError.message) }
      }

      if (tx) {
        linkedTxId = tx.id
      }
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase.from('debt_payments') as any)
    .insert({
      debt_id: input.debtId,
      amount,
      currency: debtCurrency,
      payment_date: validation.data.paymentDate || new Date().toISOString(),
      linked_transaction_id: linkedTxId,
    })
    .select()
    .single()

  if (error) {
    return { error: friendlyDbError(error, error.message) }
  }

  revalidatePath('/debts')
  revalidatePath(`/debts/${input.debtId}`)
  revalidatePath('/transactions')
  revalidatePath('/accounts')
  revalidatePath('/net-worth')
  revalidatePath('/dashboard')
  revalidatePath('/')
  return { data }
}

export async function updateDebtPayment(input: {
  paymentId: string
  debtId: string
  amount: number
  paymentDate: string
  accountId?: string | null
}) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Unauthorized' }

  // 1. Check existing payment and debt
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: payment, error: pErr } = await (supabase.from('debt_payments') as any)
    .select('*, debt:debts(*)')
    .eq('id', input.paymentId)
    .single()

  if (pErr || !payment) {
    return { error: 'Data cicilan tidak ditemukan' }
  }

  const debt = payment.debt
  // debt_payments tidak punya user_id: kepemilikan divalidasi lewat debt
  // terjoin yang harus milik user sesi & sesuai debtId dari client.
  if (!debt || debt.user_id !== user.id || debt.id !== input.debtId) {
    return { error: 'Data cicilan tidak ditemukan' }
  }
  let debtCurrency: string = DEFAULT_CURRENCY
  if (debt?.currency) {
    const normalizedDebtCurrency = normalizeCurrencyCodeStrict(debt.currency)
    if (!normalizedDebtCurrency) {
      return { error: 'Unsupported or invalid currency on this debt record.' }
    }
    debtCurrency = normalizedDebtCurrency
  }
  const newAmount = roundMoney(Number(input.amount) || 0, debtCurrency)
  if (!Number.isFinite(newAmount) || newAmount <= 0) {
    return { error: 'Amount must be greater than 0' }
  }
  let linkedTxId: string | null = payment.linked_transaction_id

  // 2. Multi-Currency & Balance Guard
  if (input.accountId) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: targetAcc, error: targetAccErr } = await (supabase.from('accounts') as any)
      .select('id, name, currency, current_balance')
      .eq('id', input.accountId)
      .eq('user_id', user.id)
      .single()

    if (targetAccErr || !targetAcc) {
      return { error: 'Akun mutasi tidak ditemukan' }
    }

    const targetAccCurrency = targetAcc.currency ? normalizeCurrencyCodeStrict(targetAcc.currency) : null
    if (!targetAccCurrency) {
      return { error: 'Akun memiliki currency yang tidak valid/tidak didukung.' }
    }
    if (targetAccCurrency !== debtCurrency) {
      return {
        error: `Mata uang akun (${targetAccCurrency}) tidak sesuai dengan mata uang utang (${debtCurrency}).`,
      }
    }

    const oldAmount = roundMoney(Number(payment.amount) || 0, debtCurrency)

    if (debt.type === 'debt') {
      // Paying debt = expense
      const currentBal = Number(targetAcc.current_balance) || 0
      const delta = newAmount - oldAmount
      if (currentBal - delta < 0) {
        return {
          error: `Perubahan gagal: Saldo akun ${targetAcc.name} tidak mencukupi untuk kenaikan pembayaran. (Tersedia: ${formatCurrency(currentBal, targetAccCurrency)})`,
        }
      }
    } else {
      // Receiving receivable = income
      // If payment amount is reduced, money is deducted from account
      const currentBal = Number(targetAcc.current_balance) || 0
      const delta = oldAmount - newAmount
      if (currentBal - delta < 0) {
        return {
          error: `Perubahan gagal: Saldo akun ${targetAcc.name} tidak mencukupi untuk menarik kembali kelebihan dana (${formatCurrency(delta, targetAccCurrency)}).`,
        }
      }
    }

    if (linkedTxId) {
      // Update existing linked transaction
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error: txUpdErr } = await (supabase.from('transactions') as any)
        .update({
          account_id: input.accountId,
          amount: newAmount,
          transaction_date: input.paymentDate,
        })
        .eq('id', linkedTxId)
        .eq('user_id', user.id)
      if (txUpdErr) return { error: friendlyDbError(txUpdErr, txUpdErr.message) }
    } else {
      // Create new linked transaction
      const txType = debt?.type === 'debt' ? 'expense' : 'income'
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: systemCategory } = await (supabase.from('categories') as any)
        .select('id')
        .eq('user_id', user.id)
        .eq('type', txType)
        .eq('name', 'Loan & Debt')
        .limit(1)
        .maybeSingle()

      // Fallback to any category of the same type if the system category is
      // missing, so editing a payment never silently drops the linked tx.
      let category = systemCategory
      if (!category) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { data: fallback } = await (supabase.from('categories') as any)
          .select('id')
          .eq('user_id', user.id)
          .eq('type', txType)
          .limit(1)
          .maybeSingle()
        category = fallback
      }

      if (category) {
        const desc = debt?.type === 'debt'
          ? `Pembayaran Cicilan Utang ke ${debt?.counterparty_name || 'Pihak'}`
          : `Penerimaan Pelunasan Piutang dari ${debt?.counterparty_name || 'Pihak'}`

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { data: newTx, error: newTxErr } = await (supabase.from('transactions') as any)
          .insert({
            user_id: user.id,
            account_id: input.accountId,
            category_id: category.id,
            type: txType,
            amount: newAmount,
            currency: debtCurrency,
            description: desc,
            transaction_date: input.paymentDate,
          })
          .select('id')
          .single()

        if (newTxErr) return { error: friendlyDbError(newTxErr, newTxErr.message) }
        if (newTx) {
          linkedTxId = newTx.id
        }
      }
    }
  } else if (!input.accountId && linkedTxId) {
    // User unlinked the account, delete the transaction
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (supabase.from('transactions') as any).delete().eq('id', linkedTxId).eq('user_id', user.id)
    linkedTxId = null
  }

  // 3. Update debt payment record
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (supabase.from('debt_payments') as any)
    .update({
      amount: newAmount,
      currency: debtCurrency,
      payment_date: input.paymentDate,
      linked_transaction_id: linkedTxId,
    })
    .eq('id', input.paymentId)

  if (error) {
    return { error: friendlyDbError(error, error.message) }
  }

  // 4. Recalculate remaining amount & status
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: allPayments } = await (supabase.from('debt_payments') as any)
    .select('id, amount')
    .eq('debt_id', input.debtId)

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: debtRecord } = await (supabase.from('debts') as any)
    .select('initial_amount')
    .eq('id', input.debtId)
    .eq('user_id', user.id)
    .single()

  if (debtRecord && allPayments) {
    const totalPaid = allPayments.reduce(
      (sum: number, p: { id: string; amount: number }) =>
        sum + (p.id === input.paymentId ? newAmount : Number(p.amount)),
      0
    )
    const remaining = Math.max(0, Number(debtRecord.initial_amount) - totalPaid)
    const newStatus = remaining <= 0 ? 'paid' : 'active'

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (supabase.from('debts') as any)
      .update({
        remaining_amount: remaining,
        status: newStatus,
      })
      .eq('id', input.debtId)
      .eq('user_id', user.id)
  }

  revalidatePath('/debts')
  revalidatePath(`/debts/${input.debtId}`)
  revalidatePath('/transactions')
  revalidatePath('/accounts')
  revalidatePath('/net-worth')
  revalidatePath('/dashboard')
  revalidatePath('/')
  return { success: true }
}

export async function deleteDebtPayment(paymentId: string, debtId: string) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Unauthorized' }

  // 1. Check if linked transaction exists and if deleting it creates negative balance
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: payment } = await (supabase.from('debt_payments') as any)
    .select('*, debt:debts(*), transaction:transactions(*, account:accounts(*))')
    .eq('id', paymentId)
    .single()

  // debt_payments tidak punya user_id: kepemilikan divalidasi lewat debt
  // terjoin yang harus milik user sesi & sesuai debtId dari client.
  if (!payment || !payment.debt || payment.debt.user_id !== user.id || payment.debt.id !== debtId) {
    return { error: 'Data cicilan tidak ditemukan' }
  }

  if (payment?.transaction) {
    const tx = payment.transaction
    // If it was an income transaction (Receivable payment collected into account)
    if (tx.type === 'income' && tx.account) {
      const currentBal = Number(tx.account.current_balance) || 0
      const paymentAmount = Number(payment.amount) || 0
      if (currentBal - paymentAmount < 0) {
        return {
          error: `Gagal membatalkan pelunasan piutang: Saldo akun ${tx.account.name} saat ini (${formatCurrency(currentBal, tx.account.currency)}) tidak mencukupi untuk menarik kembali dana sebesar ${formatCurrency(paymentAmount, tx.account.currency)}.`,
        }
      }
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (supabase.from('transactions') as any).delete().eq('id', tx.id).eq('user_id', user.id)
  }

  // 2. Delete the payment
  const { error } = await supabase.from('debt_payments').delete().eq('id', paymentId)

  if (error) {
    return { error: error.message }
  }

  // 3. Recalculate remaining amount & status
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: allPayments } = await (supabase.from('debt_payments') as any)
    .select('amount')
    .eq('debt_id', debtId)

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: debtRecord } = await (supabase.from('debts') as any)
    .select('initial_amount')
    .eq('id', debtId)
    .eq('user_id', user.id)
    .single()

  if (debtRecord) {
    const totalPaid = (allPayments || []).reduce(
      (sum: number, p: { amount: number }) => sum + Number(p.amount),
      0
    )
    const remaining = Math.max(0, Number(debtRecord.initial_amount) - totalPaid)
    const newStatus = remaining <= 0 ? 'paid' : 'active'

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (supabase.from('debts') as any)
      .update({
        remaining_amount: remaining,
        status: newStatus,
      })
      .eq('id', debtId)
      .eq('user_id', user.id)
  }

  revalidatePath('/debts')
  revalidatePath(`/debts/${debtId}`)
  revalidatePath('/transactions')
  revalidatePath('/accounts')
  revalidatePath('/net-worth')
  revalidatePath('/dashboard')
  revalidatePath('/')
  return { success: true }
}
