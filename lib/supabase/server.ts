import { cookies } from 'next/headers'
import { createServerClient } from '@supabase/ssr'
import { getSupabasePublicEnv } from '@/lib/env/supabasePublic'
import { protectedCustomerFetch } from '@/lib/customers/protectedCustomerMask'

export async function createSupabaseServerClient() {
  const cookieStore = await cookies()
  const { url, anonKey } = getSupabasePublicEnv()

  return createServerClient(
    url,
    anonKey,
    {
      // The same mask as the service client, for tables the row policies do not close.
      global: { fetch: protectedCustomerFetch },
      cookies: {
        getAll() {
          return cookieStore.getAll()
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) => {
              cookieStore.set(name, value, options)
            })
          } catch {
            // Server Components cannot write cookies. Route handlers, actions,
            // and proxy refresh paths still persist the updated session cookies.
          }
        },
      },
    }
  )
}