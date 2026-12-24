import { billingLeaseFetch, type BillingLease } from '@/lib/billing/monthLease'
import { createClient } from '@supabase/supabase-js'
import { getSupabaseServiceEnv } from '@/lib/env/supabaseServer'
import { protectedCustomerFetch } from '@/lib/customers/protectedCustomerMask'

const { url, serviceRoleKey } = getSupabaseServiceEnv()
// Public project URL captured from the exact settings used by this service client.
export const SUPABASE_SERVICE_URL = url

export async function renewMonthlyBillingLease(lease: BillingLease): Promise<boolean> {
  const { data, error } = await supabaseService.rpc('gridex_renew_monthly_billing_run_v1' as never, {
    p_company_id: lease.companyId, p_period_month: lease.periodMonth, p_lock_token: lease.lockToken, p_run_id: lease.runId,
  } as never)
  if (error) throw error
  return data === true
}

const serviceFetch = billingLeaseFetch(url, protectedCustomerFetch, renewMonthlyBillingLease)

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
