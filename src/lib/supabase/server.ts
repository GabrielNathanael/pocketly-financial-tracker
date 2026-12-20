import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { Database } from '@/types/database'
import { getPockyAuditSource } from '@/lib/pocky/audit-source'

/**
 * Headers that mark the requests of one Pocky action as its own (migration
 * 071). Empty outside an active attribution context, so manual, cron and
 * background writes stay unattributed.
 */
function pockyAttributionHeaders(): Record<string, string> {
  const source = getPockyAuditSource()
  if (!source) return {}
  const headers: Record<string, string> = { 'x-pocky-source': 'pocky' }
  if (source.actionId) headers['x-pocky-action-id'] = source.actionId
  return headers
}

export async function createServerSupabaseClient() {
  const cookieStore = await cookies()
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://placeholder.supabase.co'
  const supabaseAnonKey =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    'placeholder-anon-key'
  const attributionHeaders = pockyAttributionHeaders()

  return createServerClient<Database>(
    supabaseUrl,
    supabaseAnonKey,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll()
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            )
          } catch {
            // The `setAll` method was called from a Server Component.
            // This can be ignored if you have middleware refreshing user sessions.
          }
        },
      },
      // PostgREST exposes request headers as the `request.headers` GUC, which
      // migration 071's audit defaults read. Only added while a Pocky action
      // runs; an empty object would be equivalent but is left out so normal
      // clients keep their exact previous options.
      ...(Object.keys(attributionHeaders).length > 0
        ? { global: { headers: attributionHeaders } }
        : {}),
    }
  )
}
