import { readEdielBusinessExpectations, expireEdielBusinessExpectations } from '@/lib/ediel/businessExpectations'
import { supabaseService } from '@/lib/supabase/service'
import { EDIEL_PROCESS_PROJECTION_LIMIT, readEdielProcessNextActions, type EdielProcessNextAction } from './processNextAction'
import {readEdielMeteringMethodExpectations,expireEdielMeteringMethodExpectations} from '@/lib/ediel/meteringMethodExpectations'
import type {EdielBusinessExpectation} from '@/lib/ediel/businessExpectations'

type Watch = 'business' | 'metering_method'
/** Vilka bolag och miljöer som har något att bevaka, i en fråga. Utan den ställdes åtta frågor per bolag även när inget väntade. */
async function watchedScopes(companyIds: string[]): Promise<Set<string>> {
  if (companyIds.length === 0) return new Set()
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (name: 'gridex_ediel_expectation_scopes_v1', args: { p_company_ids: string[] }) =>
    PromiseLike<{ data: Array<{ company_id: string; environment: string; watch: Watch }> | null; error: { message: string } | null }>
  const { data, error } = await rpc('gridex_ediel_expectation_scopes_v1', { p_company_ids: companyIds })
  if (error) throw error
  if (!Array.isArray(data)) throw new Error('ediel_expectation_sweep_scopes_invalid')
  return new Set(data.map(row => `${row.company_id}:${row.environment}:${row.watch}`))
}

/** Sweep only the automation actor's accepted memberships. Each operation
 * repeats authorization in the source-owner RPC; a clock never sends a message. */
export async function sweepEdielBusinessExpectations(input: { actorUserId: string; limit?: number }) {
  if (!input.actorUserId) throw new Error('ediel_expectation_sweep_actor_required')
  const limit = Math.min(Math.max(Math.floor(input.limit ?? 100), 1), 100)
  const memberships = await supabaseService.from('company_memberships').select('company_id')
    .eq('user_id', input.actorUserId).eq('status', 'active').eq('is_active', true)
    .not('accepted_at', 'is', null).order('company_id', { ascending: true }).limit(201)
  if (memberships.error) throw memberships.error
  const companies = [...new Set((memberships.data ?? []).flatMap(row => typeof row.company_id === 'string' ? [row.company_id] : []))]
  // Do not silently visit only an arbitrary prefix of a larger actor scope.
  if (companies.length > 200) throw new Error('ediel_expectation_sweep_scope_limit')
  const watched = await watchedScopes(companies)
  const result = { scopes: 0, observed: 0, manualReview: 0, fulfilled: 0, rejected: 0,
    nextActions: [] as Array<{companyId:string;environment:'test'|'production';decision:EdielProcessNextAction}>,
    blocked: [] as Array<{ companyId: string; environment: 'test' | 'production'; operation: 'read' | 'expire' | 'project'; reason: string; sourceMessageIds?: string[] }> }
  for (const companyId of companies) {
    for (const environment of ['test', 'production'] as const) {
      const scope = { actorUserId: input.actorUserId, companyId, environment, limit }
      const observations=new Map<string,EdielBusinessExpectation>()
      let visited=false
      for(const owner of [{watch:'business' as Watch,read:readEdielBusinessExpectations,expire:expireEdielBusinessExpectations},
        {watch:'metering_method' as Watch,read:readEdielMeteringMethodExpectations,expire:expireEdielMeteringMethodExpectations}]) {
       if(!watched.has(`${companyId}:${environment}:${owner.watch}`)) { visited = true; continue } // Kontrollerad: inget väntar.
       let operation: 'read' | 'expire' = 'read'
       try {
        // Each source owner reconciles its own committed responses and calendar.
        // Failure in one independent watch does not suppress the other sweep.
        await owner.read(scope)
        operation = 'expire'
        const rows = await owner.expire(scope)
        visited=true
        for(const row of rows)observations.set(row.id,row)
       } catch (error) {
        result.blocked.push({ companyId, environment, operation,
          reason: error instanceof Error ? error.message : typeof error === 'object' && error !== null && 'message' in error ? String(error.message) : 'ediel_expectation_sweep_failed' })
       }
      }
      if(visited) {
        const rows=[...observations.values()]
        result.scopes += 1
        result.observed += rows.length
        result.manualReview += rows.filter(row => row.status === 'manual_review').length
        result.fulfilled += rows.filter(row => row.status === 'fulfilled').length
        result.rejected += rows.filter(row => row.status === 'rejected').length
        const sourceIds = [...new Set(rows.flatMap(row => typeof row.source_message_id === 'string' ? [row.source_message_id] : []))]
        const evaluatedAt = new Date().toISOString()
        for (let start = 0; start < sourceIds.length; start += EDIEL_PROCESS_PROJECTION_LIMIT) {
          const messageIds = sourceIds.slice(start, start + EDIEL_PROCESS_PROJECTION_LIMIT)
          try {
            // Project the owner observations without granting the scheduler authority to review or send.
            const decisions = await readEdielProcessNextActions({
              ...scope, messageIds, evaluatedAt, access: { canRead: true, canReview: false, canPrepare: false },
            })
            for (const decision of decisions.values()) result.nextActions.push({ companyId, environment, decision })
          } catch (error) {
            result.blocked.push({ companyId, environment, operation: 'project', sourceMessageIds: messageIds,
              reason: error instanceof Error ? error.message : typeof error === 'object' && error !== null && 'message' in error ? String(error.message) : 'ediel_expectation_sweep_failed' })
          }
        }
      }
    }
  }
  return result
}
