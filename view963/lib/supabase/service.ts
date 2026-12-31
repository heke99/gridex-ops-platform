import { scopedServiceFetch } from './scopedServiceFetch'
import { createClient } from '@supabase/supabase-js'
import { getSupabaseServiceEnv } from '@/lib/env/supabaseServer'
import { protectedCustomerFetch } from '@/lib/customers/protectedCustomerMask'

const { url, serviceRoleKey } = getSupabaseServiceEnv()
// Public project URL captured from the exact settings used by this service client.
export const SUPABASE_SERVICE_URL = url

const serviceFetch = scopedServiceFetch(url, protectedCustomerFetch)

export const supabaseService = createClient(url, serviceRoleKey, {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
    detectSessionInUrl: false,
  },
  // Hides protected customers from everything that is shown to a person.
  global: { fetch: serviceFetch },
})

export function createSupabaseServiceRequestClient(input: {
  requestId: string
  correlationId?: string | null
}) {
  const correlationId = input.correlationId?.trim() || input.requestId
  return createClient(url, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      fetch: serviceFetch,
      headers: {
        'x-request-id': input.requestId,
        'x-correlation-id': correlationId,
      },
    },
  })
}
