// J01 (R44.3 rad 119). Faktiska tider för de tekniska stegen 1.13–1.19 i samma normala
// leverantörsbyte, sparade per bolag och prövade med T24 i observeSwitch. Källa: EU24
// art. 3, 12 och tabell III.1 (r443/overgangar.jsonl:1). Ingen Z04L-bevakning, KQ7 eller
// mottagningstid ersätter ett steg, och Z03LK prövas aldrig automatiskt.
import { randomUUID } from 'node:crypto'
import { observeSwitch, type SwitchScope } from '@/lib/ediel/operations/switchDeadlines'
import { tenantInsert, tenantSelect } from '@/lib/supabase/tenantQuery'

export const T24_STEPS = [13, 14, 15, 16, 17, 18, 19] as const

export type SwitchT24ProcessInput = {
  companyId: string
  environment: 'test' | 'production'
  switchRequestId: string
  pointId: string
  legalSenderId: string
  legalReceiverId: string
  originalMessageId: string
  li: string
  request: 'Z03L' | 'Z03LK'
  normalProcess: boolean
  workingDaySource: string | null
  actorUserId: string | null
}

export async function recordSwitchT24Process(input: SwitchT24ProcessInput): Promise<string> {
  const id = randomUUID()
  const { error } = await tenantInsert(input.companyId, 'ediel_switch_t24_processes', {
    id, environment: input.environment, switch_request_id: input.switchRequestId, point_id: input.pointId,
    legal_sender_id: input.legalSenderId, legal_receiver_id: input.legalReceiverId,
    original_message_id: input.originalMessageId, li: input.li, request: input.request,
    normal_process: input.normalProcess, working_day_source: input.workingDaySource, created_by: input.actorUserId,
  })
  if (error) throw error
  return id
}

/** Sparar ett stegs faktiska tid oförändrad. Ett steg sparas en gång och ändras aldrig. */
export async function recordSwitchT24Step(input: {
  companyId: string; processId: string; step: number; occurredAt: string; reference: string; source: string; actorUserId: string | null
}): Promise<string> {
  if (!(T24_STEPS as readonly number[]).includes(input.step)) throw new Error('switch_t24_step_invalid')
  const id = randomUUID()
  const { error } = await tenantInsert(input.companyId, 'ediel_switch_t24_steps', {
    id, process_id: input.processId, step: input.step, occurred_at: input.occurredAt,
    reference: input.reference, source: input.source, recorded_by: input.actorUserId,
  })
  if (error) throw error
  return id
}

type ProcessRow = {
  id: string; environment: string; switch_request_id: string; point_id: string; legal_sender_id: string
  legal_receiver_id: string; original_message_id: string; li: string; request: string; normal_process: boolean
  working_day_source: string | null
}
type StepRow = { step: number; occurred_at: string; reference: string }

/**
 * T24 för en sparad process i bolaget. Stegen läses bara ur samma bolag och process.
 * Saknad process, saknat steg, fel ordning, ej styrkt arbetsdag, onormalt byte och Z03LK
 * ger status investigate. Resultatet är en intern observation som aldrig skickar något.
 */
export async function observeSwitchT24(companyId: string, processId: string) {
  const process = await tenantSelect(companyId, 'ediel_switch_t24_processes',
    'id,environment,switch_request_id,point_id,legal_sender_id,legal_receiver_id,original_message_id,li,request,normal_process,working_day_source')
    .eq('id', processId).maybeSingle()
  if (process.error) throw process.error
  const row = process.data as unknown as ProcessRow | null
  if (!row) return { rule: 'T24' as const, status: 'investigate' as const, date: null, canSend: false as const,
    grantAccess: false as const, externalCode: null, missingSteps: [...T24_STEPS], steps: [] as StepRow[] }
  const steps = await tenantSelect(companyId, 'ediel_switch_t24_steps', 'step,occurred_at,reference')
    .eq('process_id', processId).order('step', { ascending: true })
  if (steps.error) throw steps.error
  const recorded = ((steps.data ?? []) as unknown as StepRow[]).map(step => ({ ...step, step: Number(step.step) }))
    .sort((a, b) => a.step - b.step)
  const scope: SwitchScope = {
    companyId, environment: row.environment as SwitchScope['environment'], switchRequestId: row.switch_request_id,
    pointId: row.point_id, legalSenderId: row.legal_sender_id, legalReceiverId: row.legal_receiver_id,
    originalMessageId: row.original_message_id, li: row.li, role: 'DDQ',
  }
  const observation = observeSwitch(scope, {
    rule: 'T24', request: row.request as 'Z03L' | 'Z03LK', normal: row.normal_process === true,
    workingDayVerified: typeof row.working_day_source === 'string' && row.working_day_source.trim().length > 0,
    steps: recorded.map(step => ({ ...scope, step: step.step, at: step.occurred_at, reference: step.reference })),
  })
  return {
    ...observation,
    missingSteps: T24_STEPS.filter(step => !recorded.some(row => row.step === step)),
    // Klockslaget för varje händelse visas som det sparades.
    steps: recorded,
  }
}
