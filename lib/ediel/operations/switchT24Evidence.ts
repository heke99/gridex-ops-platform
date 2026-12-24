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
export function stepsOnWorkingDays(source: string | null, steps: ReadonlyArray<{ occurred_at: string }>): boolean {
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

/**
 * Sparar ett stegs faktiska tid oförändrad. Ett steg sparas en gång och ändras aldrig. En
 * felregistrering rättas med en ny rad som pekar på den gamla och har ett skäl. Utan tid utgår uppgiften.
 */
export async function recordSwitchT24Step(input: {
  companyId: string; processId: string; step: number; occurredAt: string | null; reference: string; source: string; actorUserId: string | null
  corrects?: { stepId: string; reason: string }
}): Promise<string> {
  if (!(T24_STEPS as readonly number[]).includes(input.step) || (input.occurredAt === null && !input.corrects)) throw new Error('switch_t24_step_invalid')
  const id = randomUUID()
  const { error } = await tenantInsert(input.companyId, 'ediel_switch_t24_steps', {
    id, process_id: input.processId, step: input.step, occurred_at: input.occurredAt,
    reference: input.reference, source: input.source, recorded_by: input.actorUserId,
    ...(input.corrects ? { corrects_step_id: input.corrects.stepId, correction_reason: input.corrects.reason } : {}),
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
/** Alla registrerade rader. `current` är falskt för en rad som har rättats. Tiden är null när uppgiften har utgått. */
export type SwitchT24Registration = { id: string; step: number; occurred_at: string | null; reference: string; source: string
  corrects_step_id: string | null; correction_reason: string | null; current: boolean }
const PROCESS_COLUMNS = 'id,environment,switch_request_id,point_id,legal_sender_id,legal_receiver_id,original_message_id,li,request,normal_process,working_day_source'

const processScope = (companyId: string, row: Omit<ProcessRow, 'id' | 'request' | 'normal_process' | 'working_day_source'>): SwitchScope => ({
  companyId, environment: row.environment as SwitchScope['environment'], switchRequestId: row.switch_request_id,
  pointId: row.point_id, legalSenderId: row.legal_sender_id, legalReceiverId: row.legal_receiver_id,
  originalMessageId: row.original_message_id, li: row.li, role: 'DDQ',
})

/** Processens registreringar i samma bolag, även de rättade, i ordning per steg. */
async function readRegistrations(companyId: string, processId: string): Promise<SwitchT24Registration[]> {
  const found = await tenantSelect(companyId, 'ediel_switch_t24_steps', 'id,step,occurred_at,reference,source,corrects_step_id,correction_reason')
    .eq('process_id', processId).order('recorded_at', { ascending: true })
  if (found.error) throw found.error
  const rows = (found.data ?? []) as unknown as Omit<SwitchT24Registration, 'current'>[]
  const corrected = new Set(rows.map(row => row.corrects_step_id))
  return rows.map(row => ({ ...row, step: Number(row.step), current: !corrected.has(row.id) }))
    .sort((a, b) => a.step - b.step || Number(a.current) - Number(b.current))
}
/** Gällande tid per steg. En rättad eller utgången uppgift räknas inte. */
const currentSteps = (rows: readonly SwitchT24Registration[]): StepRow[] => rows.flatMap(row =>
  row.current && row.occurred_at !== null ? [{ step: row.step, occurred_at: row.occurred_at, reference: row.reference }] : [])

/**
 * T24 för en sparad process i bolaget. Stegen läses bara ur samma bolag och process.
 * Saknad process, saknat steg, fel ordning, onormalt byte, Z03LK och ett steg som inte ligger
 * på en vardag enligt den sparade kalenderkällan (eller utanför kalenderns år) ger investigate. Resultatet är en intern observation som aldrig skickar något.
 */
export async function observeSwitchT24(companyId: string, processId: string) {
  const process = await tenantSelect(companyId, 'ediel_switch_t24_processes', PROCESS_COLUMNS).eq('id', processId).maybeSingle()
  if (process.error) throw process.error
  const row = process.data as unknown as ProcessRow | null
  if (!row) return { rule: 'T24' as const, status: 'investigate' as const, date: null, canSend: false as const,
    grantAccess: false as const, externalCode: null, workingDayVerified: false, missingSteps: [...T24_STEPS], steps: [] as StepRow[], registrations: [] as SwitchT24Registration[] }
  const registrations = await readRegistrations(companyId, processId)
  const recorded = currentSteps(registrations)
  const scope = processScope(companyId, row)
  // Kunden (1.16) och bytesdagen (1.18, 1.19) kan ligga långt efter de 24 timmarna. Den dagen ska
  // inte dölja att ett annat steg är sent.
  const begun = recorded.find(step => step.step === 13)?.occurred_at
  const workingDayVerified = stepsOnWorkingDays(row.working_day_source, recorded.filter(step =>
    step.step <= 15 || step.step === 17 || (begun && Date.parse(step.occurred_at) <= Date.parse(begun) + 24 * 3600_000)))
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
    registrations,
  }
}

type SwitchRow = { id: string; request_type: string | null; metering_point_id: string | null; outbound_z03_message_id: string | null }
type MessageRow = { id: string; environment: string; direction: string; message_family: string | null; message_code: string | null
  switch_request_id: string | null; sender_ediel_id: string | null; receiver_ediel_id: string | null; intent_id: string | null }
type IntentRow = { id: string; supplier_switch_request_id: string | null; ediel_message_id: string | null; transaction_reference: string | null
  payload: unknown }

export const SWITCH_T24_ORIGINAL_CHANGED = 'switch_t24_original_changed'
type OwnZ03 = { switchRequestId: string; requestType: string | null; pointId: string; message: MessageRow & { sender_ediel_id: string; receiver_ediel_id: string; intent_id: string } }

/** Bytesärendets gällande eget utskickade Z03 i samma bolag, eller null. */
async function readOwnZ03(companyId: string, switchRequestId: string): Promise<OwnZ03 | null> {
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
  return { switchRequestId: request.id, requestType: request.request_type, pointId: request.metering_point_id, message: message as OwnZ03['message'] }
}

/**
 * Den sparade processen för just detta Z03. Ett rättat Z03 i samma ärende är en ny begäran med
 * egna tider, så stegen för det avvisade meddelandet räknas aldrig för det nya.
 */
async function readStoredProcess(companyId: string, own: OwnZ03): Promise<ProcessRow | null> {
  const stored = await tenantSelect(companyId, 'ediel_switch_t24_processes', PROCESS_COLUMNS).eq('environment', own.message.environment)
    .eq('switch_request_id', own.switchRequestId).eq('original_message_id', own.message.id).maybeSingle()
  if (stored.error) throw stored.error
  return stored.data as unknown as ProcessRow | null
}

async function deriveProcess(companyId: string, own: OwnZ03): Promise<Omit<SwitchT24ProcessInput, 'actorUserId'> | null> {
  const { message } = own
  const intentRead = await tenantSelect(companyId, 'ediel_message_intents', 'id,supplier_switch_request_id,ediel_message_id,transaction_reference,payload')
    .eq('id', message.intent_id).maybeSingle()
  if (intentRead.error) throw intentRead.error
  const intent = intentRead.data as unknown as IntentRow | null
  const payload = intent?.payload && typeof intent.payload === 'object' ? intent.payload as Record<string, unknown> : {}
  const request = payload.transactionSubtype === 'L' ? 'Z03L' : payload.transactionSubtype === 'LK' ? 'Z03LK' : null
  if (!intent || intent.supplier_switch_request_id !== own.switchRequestId || intent.ediel_message_id !== message.id
    || !intent.transaction_reference || !request) return null
  return {
    companyId, environment: message.environment as 'test' | 'production', switchRequestId: own.switchRequestId, pointId: own.pointId,
    legalSenderId: message.sender_ediel_id, legalReceiverId: message.receiver_ediel_id, originalMessageId: message.id,
    li: intent.transaction_reference, request, normalProcess: request === 'Z03L' && own.requestType === 'switch',
    workingDaySource: T24_WORKING_DAY_SOURCE,
  }
}

/**
 * J01: processen för bolagets eget utskickade Z03 i bytesärendet. Den härleds ur det sparade
 * ärendet, originalmeddelandet och dess intent i samma bolag och skapas en gång per ärende och Z03.
 * Ingen tid för något steg härleds här: de registreras med egen källa. Tiderna som systemet
 * självt har sett läses av switchT24Watch.
 * Arbetsdagen avgörs av T24_WORKING_DAY_SOURCE, som sparas på processen. Returnerar null när
 * inget eget Z03L/Z03LK finns. `originalMessageId` är det Z03 som användaren såg: har bytet fått
 * ett nytt sedan dess registreras inget.
 */
export async function ensureSwitchT24Process(companyId: string, switchRequestId: string, originalMessageId: string, actorUserId: string | null): Promise<string | null> {
  const own = await readOwnZ03(companyId, switchRequestId)
  if (!own) return null
  if (own.message.id !== originalMessageId) throw new Error(SWITCH_T24_ORIGINAL_CHANGED)
  const existing = await readStoredProcess(companyId, own)
  if (existing) return existing.id
  const derived = await deriveProcess(companyId, own)
  if (!derived) return null
  try {
    return await recordSwitchT24Process({ ...derived, actorUserId })
  } catch (error) {
    // Samtidig registrering: den första processen gäller.
    const again = await readStoredProcess(companyId, own).catch(() => null)
    if (again) return again.id
    throw error
  }
}

export type SwitchT24Case = { scope: SwitchScope; request: 'Z03L' | 'Z03LK'; normal: boolean; workingDaySource: string | null; registered: StepRow[] }

/** Bytet och dess registrerade steg för ett visst utskickat Z03. Läser bara. */
export async function readSwitchT24Case(companyId: string, switchRequestId: string, originalMessageId: string): Promise<SwitchT24Case | null> {
  const own = await readOwnZ03(companyId, switchRequestId)
  if (own?.message.id !== originalMessageId) return null
  const stored = await readStoredProcess(companyId, own)
  if (stored) {
    return { scope: processScope(companyId, stored), request: stored.request as SwitchT24Case['request'], normal: stored.normal_process === true,
      workingDaySource: stored.working_day_source, registered: currentSteps(await readRegistrations(companyId, stored.id)) }
  }
  const derived = await deriveProcess(companyId, own)
  if (!derived) return null
  const { request, normalProcess, workingDaySource, ...identity } = derived
  return { scope: { ...identity, role: 'DDQ' }, request, normal: normalProcess, workingDaySource, registered: [] }
}

/** De registrerade stegen för bytesärendets gällande Z03, eller null när inget är registrerat. */
export async function observeSwitchT24ForSwitch(companyId: string, switchRequestId: string) {
  const own = await readOwnZ03(companyId, switchRequestId)
  const row = own && await readStoredProcess(companyId, own)
  if (!row) return null
  return { processId: row.id, request: row.request, normalProcess: row.normal_process === true,
    workingDaySource: row.working_day_source, ...await observeSwitchT24(companyId, row.id) }
}
