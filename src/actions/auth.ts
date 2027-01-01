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

const PROFILE_AVATAR_STYLES = ['micah', 'big-smile', 'jonna'] as const
const PROFILE_AVATAR_SEED_RE = /^[a-zA-Z0-9_-]{1,64}$/

/**
 * Saves the profile character avatar ref (DiceBear style+seed, the same
 * shape split-bill participants use) into the user's auth metadata.
 * Passing both values as null clears the choice back to the generated default.
 * No schema migration is needed: the ref is tiny profile identity data.
 */
export async function updateProfileAvatar(input: {
  style: string | null
  seed: string | null
}): Promise<{ success?: boolean; error?: string }> {
  const wantsClear = !input?.style && !input?.seed
  const style = typeof input?.style === 'string' ? input.style : null
  const seed = typeof input?.seed === 'string' ? input.seed.trim() : null

  if (!wantsClear) {
    if (
      !style ||
      !(PROFILE_AVATAR_STYLES as readonly string[]).includes(style) ||
      !seed ||
      !PROFILE_AVATAR_SEED_RE.test(seed)
    ) {
      return { error: 'Pilihan avatar tidak valid.' }
    }
  }

  const supabase = await createServerSupabaseClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { error: 'Unauthorized' }

  const { error } = await supabase.auth.updateUser({
    data: {
      ...(user.user_metadata ?? {}),
      avatar_style: wantsClear ? null : style,
      avatar_seed: wantsClear ? null : seed,
    },
  })

  if (error) return { error: error.message }
  return { success: true }
}

/**
 * Changes the signed-in user's password. Supabase's updateUser() accepts a
 * new password with just a valid session, but the form asks for the current
 * one: re-authenticate it first so a left-open session can't silently change
 * the credential. The fresh sign-in also rotates the session cookies.
 */
export async function changePassword(input: {
  currentPassword: string
  newPassword: string
}): Promise<{ success?: boolean; error?: string }> {
  const currentPassword = input?.currentPassword ?? ''
  const newPassword = input?.newPassword ?? ''

  if (!currentPassword || !newPassword) {
    return { error: 'Password lama dan password baru wajib diisi.' }
  }
  if (newPassword.length < 6) {
    return { error: 'Password baru minimal 6 karakter.' }
  }
  if (newPassword.length > 128) {
    return { error: 'Password baru maksimal 128 karakter.' }
  }
  if (currentPassword === newPassword) {
    return { error: 'Password baru tidak boleh sama dengan password lama.' }
  }

  const supabase = await createServerSupabaseClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user?.email) {
    return { error: 'Sesi tidak valid. Silakan masuk kembali.' }
  }

  const { error: verifyError } = await supabase.auth.signInWithPassword({
    email: user.email,
    password: currentPassword,
  })
  if (verifyError) {
    // Invalid login credentials = the current password is wrong; keep the
    // message generic so the action never echoes provider internals.
    return { error: 'Password lama yang kamu masukkan salah.' }
  }

  const { error: updateError } = await supabase.auth.updateUser({
    password: newPassword,
  })
  if (updateError) {
    const message = updateError.message || ''
    if (/password/i.test(message) && /(short|length|6|minimum)/i.test(message)) {
      return { error: 'Password baru minimal 6 karakter.' }
    }
    return { error: 'Gagal mengganti password. Coba lagi beberapa saat.' }
  }

  return { success: true }
}
