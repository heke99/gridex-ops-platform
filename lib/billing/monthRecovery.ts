import { isUuid } from '@/lib/validation/uuid'

// A retry also reruns the metering autopilot and can prepare data requests.
export const restartBillingPermissions = {
  allOf: ['billing_underlay.export', 'billing_underlay.write', 'metering.write', 'communication.write'],
}

export async function interruptedBillingRun(companyId: string, periodMonth: string) {
  const { supabaseService } = await import('@/lib/supabase/service')
  const response = await supabaseService.rpc('gridex_monthly_billing_state_v1' as never, {
    p_company_id: companyId, p_period_month: periodMonth,
  } as never)
  if (response.error) throw response.error
  const run = response.data as { status: string; id: string } | null
  return run && isUuid(run.id) && (run.status === 'interrupted' || run.status === 'failed') ? run : null
}
