import { createCustomerDataTask } from '@/lib/customers/dataTasks'
import { supabaseService } from '@/lib/supabase/service'

// A transport failure may hide a committed write. Access, lease and schema
// failures affect the run too, even when first observed inside a customer loop.
export function isSharedBillingFailure(error: unknown): boolean {
  const seen = new Set<object>()
  while (error && typeof error === 'object' && !seen.has(error)) {
    seen.add(error)
    const issue = error as { code?: unknown; status?: unknown; name?: unknown; message?: unknown; cause?: unknown }
    const status = Number(issue.status)
    if (error instanceof TypeError || issue.name === 'AbortError' || issue.name === 'TimeoutError' ||
        status === 401 || status === 403 || status === 408 || status === 429 || status >= 500 ||
        /^(08|28|40|42|53|55P03|57|58|XX|PGRST|ECONN|ENOTFOUND|EAI_|ETIMEDOUT|EPIPE|UND_ERR_)/i.test(String(issue.code)) ||
        /fetch failed|failed to fetch|network error|timed? ?out|socket hang up|Månadskörningen avbröts|lease|forbidden|lock_token|permission denied|cursor_not_advanced/i.test(String(issue.message))) return true
    error = issue.cause
  }
  return false
}

export function underlayReviewReason(month: string, periodId: string, source: readonly Record<string, unknown>[], error: unknown) {
  // Det gemensamma felet omfattar även felaktiga decimaltal. Ange enhetsfel bara om det syns i den egna leveransen.
  if (error instanceof Error && error.message === 'billing_exact_kwh_source_required' && source.some(value => value.unit !== 'kWh')) {
    return `Fakturaunderlaget för ${month} kräver mätvärden i kWh. Kontrollera enheten mot originalet och begär vid behov rättelse från nätägaren.`
  }
  return `Fakturaunderlaget för ${month} kunde inte bekräftas. Kontrollera leveransperiod ${periodId} innan nytt försök.`
}

type Source =
  | { table: 'billing_underlays' | 'customer_supply_periods'; id: string }
  | { customerId: string; meteringPointId: string | null }

// A failed operation may have rolled back its own task. Resolve the customer
// in the original company and use the same open-task lookup as other reviews.
// Let the monthly owner record a failed run if the task cannot be persisted.
export async function leaveBillingReview(
  companyId: string, source: Source, description: string, actorUserId?: string | null,
) {
  try {
    let customerId: string
    let meteringPointId: string | null
    if ('table' in source) {
      const {data,error} = await supabaseService.from(source.table)
        .select('customer_id,metering_point_id').eq('company_id',companyId).eq('id',source.id).maybeSingle()
      if (error) throw error
      if (!data?.customer_id) throw new Error()
      customerId = data.customer_id
      meteringPointId = data.metering_point_id
    } else {
      customerId = source.customerId
      meteringPointId = source.meteringPointId
    }
    await createCustomerDataTask({
      companyId, customerId, meteringPointId, actorUserId, description,
      taskType: 'invoice_review_required', priority: 'high', matchDescription: true, requirePersisted: true,
    })
  } catch (error) {
    throw new Error('Handläggningsuppgiften kunde inte sparas.', { cause: error })
  }
}
