import { reconcileSupplierSwitchAfterCustomerDataChange } from '@/lib/customer-operations/supplierSwitchOrchestration'
import { openSwitchOrdererTask, readSwitchOrderer } from '@/lib/customer-operations/switchOrderer'
import { mayOrderSupplierSwitch } from '@/lib/operations/businessActions/supplierSwitchWorkerAuthority'
import { tenantUpdate } from '@/lib/supabase/tenantQuery'
import { supabaseService } from '@/lib/supabase/service'

type HeldRow = { request_id: string; company_id: string; customer_id: string; site_id: string }
type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>
const rpc: Rpc = (name, args) => (supabaseService.rpc.bind(supabaseService) as unknown as Rpc)(name, args)

/**
 * Evaluates switches on hold again, for whichever reason they were held. One
 * whose reason is gone continues with its own job; the others keep their hold
 * with the reasons that apply now. Holds from customer cases are not included.
 * The person who ordered the switch must still be allowed to; otherwise staff start it again.
 */
export async function recheckHeldSupplierSwitches(input: { limit?: number; actorUserId: string | null }) {
  const { data, error } = await rpc('gridex_list_held_supplier_switches_v1', { p_limit: input.limit ?? 20 })
  if (error) throw error
  const result = { checked: 0, released: 0, held: 0, failed: 0 }
  for (const row of (Array.isArray(data) ? data : []) as HeldRow[]) {
    result.checked += 1
    try {
      const site = { companyId: row.company_id, customerId: row.customer_id, siteId: row.site_id }
      const orderedBy = await readSwitchOrderer({ ...site, switchRequestId: row.request_id })
      if (orderedBy && !await mayOrderSupplierSwitch(row.company_id, orderedBy)) {
        await openSwitchOrdererTask(site)
        // Looked at again after the same time as the other held switches.
        const { error: checkedError } = await tenantUpdate(row.company_id, 'supplier_switch_requests', { updated_at: new Date().toISOString() }).eq('id', row.request_id)
        if (checkedError) throw checkedError
        result.held += 1
        continue
      }
      const outcome = await reconcileSupplierSwitchAfterCustomerDataChange({
        ...site, actorUserId: input.actorUserId, source: 'held_switch_recheck',
      })
      if (outcome.ok && outcome.blockers.length === 0) result.released += 1
      else result.held += 1
    } catch (failure) {
      result.failed += 1
      console.error('[customer-operations] held switch recheck failed', {
        switchRequestId: row.request_id, error: failure instanceof Error ? failure.message : String(failure),
      })
    }
  }
  return result
}

/** The task for a supply end that was withdrawn after the next customer's start was confirmed. */
export async function openWithdrawnSupplyEndReviews(): Promise<{ opened: number; closed: number }> {
  const { data, error } = await rpc('gridex_open_withdrawn_supply_end_reviews_v1', {})
  if (error) throw error
  const result = (data ?? {}) as { opened?: number; closed?: number }
  return { opened: result.opened ?? 0, closed: result.closed ?? 0 }
}
