// J01 (R44.3 rad 119). Faktiska tider för de tekniska stegen 1.13–1.19 i samma normala
// leverantörsbyte, sparade per bolag och prövade med T24 i observeSwitch. Källa: EU24
// art. 3, 12 och tabell III.1 (r443/overgangar.jsonl:1). Ingen Z04L-bevakning, KQ7 eller
// mottagningstid ersätter ett steg, och Z03LK prövas aldrig automatiskt.
import { randomUUID } from 'node:crypto'
import { observeSwitch, type SwitchScope } from '@/lib/ediel/operations/switchDeadlines'
import { isBusinessDay, KALENDER_FORSTA_AR, KALENDER_SISTA_AR } from '@/lib/ediel/rules/calendar/sfs1930_173'
import { tenantInsert, tenantSelect } from '@/lib/supabase/tenantQuery'
import { stockholmDateForInstant } from '@/lib/time/stockholm'

export const T24_STEPS = [13, 14, 15, 16, 17, 18, 19] as const

/**
 * Arbetsdagskällan som processen sparar: registrets enda vardagskalender (lag 1930:173 2 §,
 * helgdagar enligt lag 1989:253), samma som Ediel-fristerna använder. Den avgör bara dagar
 * inom tabellens år; en dag utanför tabellen är inte styrkt och bytet utreds.
 */
export const T24_WORKING_DAY_SOURCE =
  `Lag (1930:173) 2 § och lag (1989:253); lib/ediel/rules/calendar/sfs1930_173 ${KALENDER_FORSTA_AR}-${KALENDER_SISTA_AR}`

/** Varje stegs svenska kalenderdag är en vardag enligt den sparade källan. Annars, eller vid okänd källa, ej styrkt. */
function stepsOnWorkingDays(source: string | null, steps: ReadonlyArray<{ occurred_at: string }>): boolean {
  if (source !== T24_WORKING_DAY_SOURCE || !steps.length) return false
  try {
    return steps.every(step => isBusinessDay(stockholmDateForInstant(step.occurred_at)))
  } catch {
    return false
  }
}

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
 * Saknad process, saknat steg, fel ordning, onormalt byte, Z03LK och ett steg som inte ligger
 * på en vardag enligt den sparade kalenderkällan (eller utanför kalenderns år) ger investigate. Resultatet är en intern observation som aldrig skickar något.
 */
export async function observeSwitchT24(companyId: string, processId: string) {
  const process = await tenantSelect(companyId, 'ediel_switch_t24_processes',
    'id,environment,switch_request_id,point_id,legal_sender_id,legal_receiver_id,original_message_id,li,request,normal_process,working_day_source')
    .eq('id', processId).maybeSingle()
  if (process.error) throw process.error
  const row = process.data as unknown as ProcessRow | null
  if (!row) return { rule: 'T24' as const, status: 'investigate' as const, date: null, canSend: false as const,
    grantAccess: false as const, externalCode: null, workingDayVerified: false, missingSteps: [...T24_STEPS], steps: [] as StepRow[] }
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
  const workingDayVerified = stepsOnWorkingDays(row.working_day_source, recorded)
  const observation = observeSwitch(scope, {
    rule: 'T24', request: row.request as 'Z03L' | 'Z03LK', normal: row.normal_process === true,
    workingDayVerified,
    steps: recorded.map(step => ({ ...scope, step: step.step, at: step.occurred_at, reference: step.reference })),
  })
  return {
    ...observation,
    workingDayVerified,
    missingSteps: T24_STEPS.filter(step => !recorded.some(row => row.step === step)),
    // Klockslaget för varje händelse visas som det sparades.
    steps: recorded,
  }
}

type SwitchRow = { id: string; request_type: string | null; metering_point_id: string | null; outbound_z03_message_id: string | null }
type MessageRow = { id: string; environment: string; direction: string; message_family: string | null; message_code: string | null
  switch_request_id: string | null; sender_ediel_id: string | null; receiver_ediel_id: string | null; intent_id: string | null }
type IntentRow = { id: string; supplier_switch_request_id: string | null; ediel_message_id: string | null; transaction_reference: string | null
  payload: unknown }

/**
 * J01: processen för bolagets eget utskickade Z03 i bytesärendet. Den härleds ur det sparade
 * ärendet, originalmeddelandet och dess intent i samma bolag och skapas en gång per ärende.
 * Ingen tid för något steg härleds: källan anger inte vilken händelse i det svenska flödet som
 * är steg 1.13–1.19 (VD01-113, Z03-EU-MAPPING-SCOPE), så stegen registreras med egen källa.
 * Arbetsdagen avgörs av T24_WORKING_DAY_SOURCE, som sparas på processen. Returnerar null när
 * inget eget Z03L/Z03LK finns.
 */
export async function ensureSwitchT24Process(companyId: string, switchRequestId: string, actorUserId: string | null): Promise<string | null> {
  const found = await tenantSelect(companyId, 'supplier_switch_requests', 'id,request_type,metering_point_id,outbound_z03_message_id')
    .eq('id', switchRequestId).maybeSingle()
  if (found.error) throw found.error
  const request = found.data as unknown as SwitchRow | null
  if (!request?.outbound_z03_message_id || !request.metering_point_id) return null
  const original = await tenantSelect(companyId, 'ediel_messages',
    'id,environment,direction,message_family,message_code,switch_request_id,sender_ediel_id,receiver_ediel_id,intent_id')
    .eq('id', request.outbound_z03_message_id).maybeSingle()
  if (original.error) throw original.error
  const message = original.data as unknown as MessageRow | null
  if (!message || message.direction !== 'outbound' || message.message_family !== 'PRODAT' || message.message_code !== 'Z03'
    || message.switch_request_id !== request.id || !['test', 'production'].includes(message.environment)
    || !message.sender_ediel_id || !message.receiver_ediel_id || !message.intent_id) return null
  const existing = await tenantSelect(companyId, 'ediel_switch_t24_processes', 'id')
    .eq('environment', message.environment).eq('switch_request_id', request.id).maybeSingle()
  if (existing.error) throw existing.error
  if (existing.data) return (existing.data as unknown as { id: string }).id
  const intentRead = await tenantSelect(companyId, 'ediel_message_intents', 'id,supplier_switch_request_id,ediel_message_id,transaction_reference,payload')
    .eq('id', message.intent_id).maybeSingle()
  if (intentRead.error) throw intentRead.error
  const intent = intentRead.data as unknown as IntentRow | null
  const payload = intent?.payload && typeof intent.payload === 'object' ? intent.payload as Record<string, unknown> : {}
  const request_ = payload.transactionSubtype === 'L' ? 'Z03L' : payload.transactionSubtype === 'LK' ? 'Z03LK' : null
  if (!intent || intent.supplier_switch_request_id !== request.id || intent.ediel_message_id !== message.id
    || !intent.transaction_reference || !request_) return null
  try {
    return await recordSwitchT24Process({
      companyId, environment: message.environment as 'test' | 'production', switchRequestId: request.id, pointId: request.metering_point_id,
      legalSenderId: message.sender_ediel_id, legalReceiverId: message.receiver_ediel_id, originalMessageId: message.id,
      li: intent.transaction_reference, request: request_, normalProcess: request_ === 'Z03L' && request.request_type === 'switch',
      workingDaySource: T24_WORKING_DAY_SOURCE, actorUserId,
    })
  } catch (error) {
    // Samtidig registrering: den första processen gäller.
    const again = await tenantSelect(companyId, 'ediel_switch_t24_processes', 'id')
      .eq('environment', message.environment).eq('switch_request_id', request.id).maybeSingle()
    if (again.data) return (again.data as unknown as { id: string }).id
    throw error
  }
}

/** T24-observationen för bytesärendet, eller null när bolaget inte har något eget Z03 för det. */
export async function observeSwitchT24ForSwitch(companyId: string, switchRequestId: string) {
  const found = await tenantSelect(companyId, 'ediel_switch_t24_processes', 'id,request,normal_process,working_day_source')
    .eq('switch_request_id', switchRequestId).limit(2)
  if (found.error) throw found.error
  const rows = (found.data ?? []) as unknown as { id: string; request: string; normal_process: boolean; working_day_source: string | null }[]
  if (rows.length !== 1) return null
  return { processId: rows[0].id, request: rows[0].request, normalProcess: rows[0].normal_process === true,
    workingDaySource: rows[0].working_day_source, ...await observeSwitchT24(companyId, rows[0].id) }
}
