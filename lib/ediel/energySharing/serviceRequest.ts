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
  dgiEdielId: z.string().min(1), startDate: z.string(), installationDirection: z.enum(['E17', 'E18', 'E19']),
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
  // Databasen har jämfört ärendets start med uppdragets. Begäran måste bära samma dag.
  if (basis.objects.some(object => f302Day(object.reportStart!) !== request.startDate)) missing.push('energy_sharing_case_start_mismatch')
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
type Environment = 'test' | 'production'
type StartDayIssue = 'ediel_automation_actor_unavailable' | 'energy_sharing_request_failed'
const ISSUE_SUMMARY: Record<StartDayIssue, string> = {
  ediel_automation_actor_unavailable: 'Begäran om mätvärden för energidelning sändes inte på startdagen: Ediels automationsaktör är inte konfigurerad.',
  energy_sharing_request_failed: 'Begäran om mätvärden för energidelning kunde inte sändas på startdagen. Kontrollera att automationsaktören är aktiv i bolaget och får begära mätvärden, och sänd begäran manuellt.',
}
export type EnergySharingStartDayDeps = {
  /** Automationsaktören. Saknas den sänds ingenting, och varje bolag som väntar får ett larm. */
  actorUserId: () => string | null
  listDue: (environment: Environment) => Promise<readonly DueEnergySharingRequest[]>
  request: (input: { providerCompanyId: string, assignmentId: string, actorUserId: string, expectedVersion: number }) => Promise<{ status: string, missing?: string[] }>
  /** Sparar varför begäran hölls, eller null när den gick iväg. Sidan visar orsaken. */
  record: (due: DueEnergySharingRequest, hold: string[] | null) => Promise<void>
  /** Larmar bolagen i `issues`. Utan problem stängs de öppna larmen. */
  alarm: (environment: Environment, issues: readonly { companyId: string, reason: StartDayIssue }[]) => Promise<void>
}

/** Startdagens svep: provar väntande kopplingar igen. Ett fel stoppar inte de övriga. */
export async function runEnergySharingStartDay(deps: EnergySharingStartDayDeps, environments: readonly Environment[]) {
  const runs: { companyId: string, assignmentId: string, status: string, missing?: string[] }[] = []
  let failedWrites = 0
  const write = async (action: Promise<void>) => { try { await action } catch (error) { failedWrites += 1; warn('Utfallet kunde inte sparas', error) } }
  const actorUserId = deps.actorUserId()
  for (const environment of environments) {
    const issues = new Map<string, StartDayIssue>()
    for (const due of await deps.listDue(environment)) {
      const run = { companyId: due.company_id, assignmentId: due.assignment_id }
      if (!actorUserId) { issues.set(due.company_id, 'ediel_automation_actor_unavailable'); continue }
      try {
        const result = await deps.request({ providerCompanyId: due.company_id, assignmentId: due.assignment_id, actorUserId, expectedVersion: Number(due.assignment_version) })
        const hold = result.status === 'held' ? result.missing ?? [] : null
        runs.push({ ...run, status: result.status, ...(hold ? { missing: hold } : {}) })
        await write(deps.record(due, hold))
      } catch (error) {
        // Orsaken stannar i serverloggen. Begäran ligger kvar och bolaget får ett larm.
        warn(`Begäran kunde inte sändas på startdagen ${due.assignment_id}`, error)
        issues.set(due.company_id, 'energy_sharing_request_failed')
        runs.push({ ...run, status: 'failed' })
        await write(deps.record(due, ['energy_sharing_request_failed']))
      }
    }
    await write(deps.alarm(environment, [...issues].map(([companyId, reason]) => ({ companyId, reason }))))
  }
  return { skipped: actorUserId ? null : 'automation_actor_missing' as const, runs, failedWrites }
}
const warn = (text: string, error: unknown) => console.warn(`[energy-sharing] ${text}`, error instanceof Error ? error.message : (error as { code?: string } | null)?.code)

/** Cron-ingången. */
export async function runDefaultEnergySharingStartDay(environments: readonly Environment[]) {
  const [{ supabaseService }, { configuredEdielAutomationActorId }] = await Promise.all([import('@/lib/supabase/service'), import('@/lib/ediel/automationActor')])
  const rpc = async (name: string, args: Record<string, unknown>) => {
    const { data, error } = await supabaseService.rpc(name as never, args as never)
    if (error) throw error
    return data as unknown
  }
  return runEnergySharingStartDay({
    actorUserId: () => { try { return configuredEdielAutomationActorId() } catch { return null } },
    listDue: async environment => (await rpc('gridex_energy_sharing_due_requests_v1', { p_environment: environment, p_limit: 50 }) ?? []) as DueEnergySharingRequest[],
    // Flödet laddas först när det finns något att sända.
    request: async input => (await import('@/lib/ediel/flows/prodatServicePermission')).prepareAndQueueServicePermissionZ13(input),
    record: async (due, hold) => { await rpc('gridex_energy_sharing_record_attempt_v1', { p_company_id: due.company_id, p_assignment_id: due.assignment_id, p_hold: hold }) },
    alarm: async (environment, issues) => {
      const at = new Date().toISOString(), kind = { p_environment: environment, p_alarm_kind: 'energy_sharing_start_day' }
      for (const { companyId, reason } of issues) {
        await rpc('gridex_raise_ediel_drift_alarm_v1', { ...kind, p_company_id: companyId, p_alarm_key: reason, p_severity: 'critical', p_summary: ISSUE_SUMMARY[reason], p_details: { reason }, p_raised_at: at })
      }
      if (!issues.length) await rpc('gridex_resolve_ediel_drift_alarms_v1', { ...kind, p_active_keys: [], p_resolved_at: at })
    },
  }, environments)
}
