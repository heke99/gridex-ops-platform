import { supabaseService } from '@/lib/supabase/service'
import { continueReleasedWebsiteApplication } from '@/lib/website/customerApplicationCommit'

type Json = Record<string, unknown>
type Rpc = (name: string, args: Json) => PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>
const rpc: Rpc = (name, args) => (supabaseService.rpc as unknown as Rpc).call(supabaseService, name, args)
const object = (value: unknown): Json => value && typeof value === 'object' && !Array.isArray(value) ? value as Json : {}

/** Går vidare med det som har väntat. Körs av kundautomationen. Varje begäran är för sig. */
export async function releaseWaitingNewBusiness(input: { limit?: number } = {}) {
  const claimed = await rpc('gridex_claim_waiting_new_business_v1', { p_limit: input.limit ?? 20 })
  if (claimed.error) throw Object.assign(new Error(claimed.error.message, { cause: claimed.error }), { code: claimed.error.code })
  const results: Array<{ id: string; status: string }> = []
  for (const row of (Array.isArray(claimed.data) ? claimed.data : []).map(object)) {
    const id = String(row.id), companyId = String(row.companyId)
    const scope = { p_company_id: companyId, p_waiting_id: id }
    try {
      const { data, error } = await rpc('gridex_release_waiting_new_business_v1', scope)
      if (error) throw new Error(error.message)
      const released = object(data)
      let status = String(released.status)
      if (status === 'done' && released.continuation) {
        const failure = await continueReleasedWebsiteApplication(companyId, object(released.continuation)).then(() => null, (reason: unknown) => reason)
        if (failure) {
          console.error('[waiting-new-business] application continuation failed', { id, companyId, error: failure instanceof Error ? failure.message : 'unknown' })
          status = 'continuation_failed'
        }
        const finished = await rpc('gridex_finish_waiting_continuation_v1', { ...scope, p_error: failure ? 'application_continuation_failed' : null })
        if (finished.error) throw new Error(finished.error.message)
      }
      results.push({ id, status })
    } catch (error) {
      // Lånet av raden går ut av sig självt, och nästa körning tar den igen.
      console.error('[waiting-new-business] release failed', { id, companyId, error: error instanceof Error ? error.message : 'unknown' })
      results.push({ id, status: 'error' })
    }
  }
  return { processed: results.length, results }
}
