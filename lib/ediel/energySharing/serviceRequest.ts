// Energidelning januari till mars 2027 (r4456: D26, SV.10, NY.04): begäran sänds som Z13V med S17
// för ett tjänsteuppdrag som handläggaren har kopplat till ett delningsärende. Databasen avgör
// (gridex_energy_sharing_request_state_v1). Här prövas underlaget igen mot regelregistret och
// förmågespärren, och startdagens svep sänder de begäranden som har väntat.
import { z } from 'zod'
import { resolveCanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import { resolveApplicationReferenceForProcess } from '@/lib/ediel/intent/applicationReferencePolicy'
import type { ServicePermissionOriginBasis } from '@/lib/ediel/services/permissionOrigin'
import { stockholmDateForInstant } from '@/lib/time/stockholm'
import { loadCompanyEnergySharingActivation } from './companyActivation'
import { energySharingStartWindow } from './startWindow'

const requestSchema = z.object({
  status: z.literal('authorized'), caseId: z.string().uuid(), environment: z.enum(['test', 'production']),
  dgiEdielId: z.string().min(1), installationDirection: z.enum(['E17', 'E18', 'E19']),
})
export type EnergySharingRequest = Pick<z.infer<typeof requestSchema>, 'caseId' | 'installationDirection'>

/** Fält 302 har fast normaltid (UTC+1) hela året. */
const f302Day = (instant: string) => new Date(new Date(instant).getTime() + 3_600_000).toISOString().slice(0, 10)

export async function reviewEnergySharingRequest(gate: unknown, basis: ServicePermissionOriginBasis, now = new Date()):
Promise<{ status: 'held', missing: string[], sendDay?: string } | { status: 'authorized', request: EnergySharingRequest }> {
  const request = requestSchema.parse(gate)
  const day = stockholmDateForInstant(now)
  const missing: string[] = []
  if (basis.mode !== 'V') missing.push('energy_sharing_link_scope_mismatch')
  if (basis.requestedMethod !== 'Z04') missing.push('energy_sharing_quarter_metering_required')
  // Beviset gäller bolagets eget Ediel-id och miljö.
  if (request.environment !== basis.environment || request.dgiEdielId !== basis.legalSenderId) missing.push('energy_sharing_activation_required')
  const windows = basis.objects.map(object => energySharingStartWindow({ start: f302Day(object.reportStart!), day, networkStart: basis.requestTiming?.networkStart ?? null }))
  const waiting = windows.find(window => window.result === 'wait')
  if (windows.some(window => window.result === 'outside')) missing.push('energy_sharing_start_outside_window')
  if (waiting) missing.push('energy_sharing_waiting_for_start_day')
  if (missing.length) return { status: 'held', missing, ...(waiting ? { sendDay: waiting.sendDay! } : {}) }
  // Samma förmågespärr som S-läget (sMode.ts). Den kastar utan bolagets gällande bevis.
  resolveCanonicalEdielPolicy({
    family: 'PRODAT', messageCode: 'Z13', direction: 'outbound', referenceDate: day,
    requestedCapability: 'energy_sharing', subtypeOrReasonCode: 'S17', applicationReference: resolveApplicationReferenceForProcess('metering_permission'),
    capabilityActivation: await loadCompanyEnergySharingActivation({ companyId: basis.companyId, environment: basis.environment, admissionDate: day }),
    mode: basis.environment === 'production' ? 'send' : 'catalog_evidence',
  })
  return { status: 'authorized', request: { caseId: request.caseId, installationDirection: request.installationDirection } }
}

export type DueEnergySharingRequest = { company_id: string, assignment_id: string, assignment_version: number }
export type EnergySharingStartDayDeps = {
  /** Automationsaktören. Saknas den sänds ingenting; sidan visar då att begäran kan sändas i dag. */
  actorUserId: () => string | null
  listDue: (environment: 'test' | 'production') => Promise<readonly DueEnergySharingRequest[]>
  request: (input: { providerCompanyId: string, assignmentId: string, actorUserId: string, expectedVersion: number }) => Promise<{ status: string, missing?: string[] }>
}

/** Startdagens svep: provar väntande kopplingar igen. Ett fel stoppar inte de övriga. */
export async function runEnergySharingStartDay(deps: EnergySharingStartDayDeps, environments: readonly ('test' | 'production')[]) {
  const runs: { companyId: string, assignmentId: string, status: string }[] = []
  const actorUserId = deps.actorUserId()
  if (!actorUserId) return { skipped: 'automation_actor_missing' as const, runs }
  for (const environment of environments) {
    for (const due of await deps.listDue(environment)) {
      const run = { companyId: due.company_id, assignmentId: due.assignment_id }
      try {
        const result = await deps.request({ providerCompanyId: due.company_id, assignmentId: due.assignment_id, actorUserId, expectedVersion: Number(due.assignment_version) })
        runs.push({ ...run, status: result.status })
      } catch (error) {
        // Orsaken stannar i serverloggen. Begäran ligger kvar och visas som "kan sändas i dag".
        console.warn('[energy-sharing] Begäran kunde inte sändas på startdagen', due.assignment_id, error instanceof Error ? error.message : (error as { code?: string } | null)?.code)
        runs.push({ ...run, status: 'failed' })
      }
    }
  }
  return { skipped: null, runs }
}

/** Cron-ingången. */
export async function runDefaultEnergySharingStartDay(environments: readonly ('test' | 'production')[]) {
  const [{ supabaseService }, { configuredEdielAutomationActorId }] = await Promise.all([import('@/lib/supabase/service'), import('@/lib/ediel/automationActor')])
  return runEnergySharingStartDay({
    actorUserId: () => { try { return configuredEdielAutomationActorId() } catch { return null } },
    listDue: async environment => {
      const { data, error } = await supabaseService.rpc('gridex_energy_sharing_due_requests_v1' as never, { p_environment: environment, p_limit: 50 } as never)
      if (error) throw error
      return (data ?? []) as unknown as DueEnergySharingRequest[]
    },
    // Flödet laddas först när det finns något att sända.
    request: async input => (await import('@/lib/ediel/flows/prodatServicePermission')).prepareAndQueueServicePermissionZ13(input),
  }, environments)
}
