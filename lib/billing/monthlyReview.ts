import { createCustomerDataTask } from '@/lib/customers/dataTasks'
import { supabaseService } from '@/lib/supabase/service'

type Source =
  | { table: 'billing_underlays' | 'customer_supply_periods'; id: string }
  | { customerId: string; meteringPointId: string | null }

// A failed operation may have rolled back its own task. Resolve the customer
// in the original company and use the same open-task lookup as other reviews.
// If the task store is unavailable, the caller still retains its failed receipt.
export async function leaveBillingReview(
  companyId: string, source: Source, description: string, actorUserId?: string | null,
) {
  try {
    let customerId: string
    let meteringPointId: string | null
    if ('table' in source) {
      const {data,error} = await supabaseService.from(source.table)
        .select('customer_id,metering_point_id').eq('company_id',companyId).eq('id',source.id).maybeSingle()
      if (error || !data?.customer_id) throw new Error()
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
  } catch {
    console.error('[billing] Kunde inte registrera granskningsuppgift.', { companyId })
  }
}
