'use server'

import { redirect } from 'next/navigation'
import { createServerSupabaseClient } from '@/lib/supabase/server'

export async function login(input: FormData | { email: string; password: string }) {
  let email = ''
  let password = ''

  if (input instanceof FormData) {
    email = input.get('email') as string
    password = input.get('password') as string
  } else {
    email = input.email
    password = input.password
  }

  if (!email || !password) {
    return { error: 'Email dan kata sandi wajib diisi' }
  }

  const supabase = await createServerSupabaseClient()
  const { error } = await supabase.auth.signInWithPassword({
    email,
    password,
  })

  if (error) {
    return { error: error.message }
  }

  return { success: true }
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- registration disabled; signature kept for API compatibility
export async function register(_input: FormData | { email: string; password: string }) {
  // Jalur pendaftaran akun baru dinonaktifkan untuk buku kas pribadi
  return {
    error: 'Pendaftaran akun baru saat ini dinonaktifkan oleh administrator.',
  }

  /*
  // Logika asli pendaftaran (disimpan jika suatu saat ingin dibuka kembali):
  let email = ''
  let password = ''

  if (input instanceof FormData) {
    email = input.get('email') as string
    password = input.get('password') as string
  } else {
    email = input.email
    password = input.password
  }

  if (!email || !password) {
    return { error: 'Email dan kata sandi wajib diisi' }
  }

  if (password.length < 6) {
    return { error: 'Kata sandi minimal 6 karakter' }
  }

  const supabase = await createServerSupabaseClient()
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
  })

  if (error) {
    return { error: error.message }
  }

  // Ensure default categories are seeded for this user
  if (data.user?.id) {
    try {
      const { seedUserDefaultCategories } = await import('@/actions/categories')
      // Signature baru tanpa parameter: user diturunkan dari sesi getUser().
      // Catatan: setelah signUp, sesi mungkin belum ada bila konfirmasi email aktif.
      await seedUserDefaultCategories()
    } catch {
      // Ignored if handled by SQL trigger
    }
  }

  return { success: true }
  */
}

export async function logout() {
  const supabase = await createServerSupabaseClient()
  await supabase.auth.signOut()
  redirect('/login')
}

export async function getCurrentUser() {
  const supabase = await createServerSupabaseClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  return user
}
