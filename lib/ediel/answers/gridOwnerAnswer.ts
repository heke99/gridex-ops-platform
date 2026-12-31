// Ägarbeslut 2026-12-31: "Svara nätägaren". Rätten och valet prövas i databasen med den inloggades egen session.
// Kvittensen skapas av samma mottagningsflöde och samma automatik som i dag. Här finns inget eget sändsätt.
import type { SupabaseClient } from '@supabase/supabase-js'
import { readAllRows } from '@/lib/db/completeRead'
import { mapWithConcurrency } from '@/lib/performance/mapWithConcurrency'
import { searchCustomersAndPoints } from '@/lib/customers/pointSearch'
import { protectedCustomerIds } from '@/lib/customers/protectedIdentity'
import { RESTRICTED_CUSTOMER_LABEL } from '@/lib/customers/protectedCustomerMask'
import { resolveConfiguredEdielAutomationActorId } from '@/lib/ediel/automationActor'
import { getEdielMessageById } from '@/lib/ediel/db'
import { processInboundEdielMessage } from '@/lib/ediel/flows/inboundProcessing'
import { receivedAnswerLines, type AnswerLine } from '@/lib/ediel/prodat/receivedOwnFacts'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { isUuid } from '@/lib/validation/uuid'

export type AnswerChoice = { line: number; choice: 'match' | 'refuse' | 'elsewhere'; reason: string | null; switchId: string | null; note: string | null; at: string }
export type AnswerView = {
  taskId: string; companyId: string; companyName: string; messageId: string; code: string; environment: string; receivedAt: string; dueAt: string | null; taskStatus: string
  openLines: number[]; contrlMissing: boolean; obstacle: string | null; mayAnswer: boolean; answerers: string[]; choices: AnswerChoice[]
  answers: { id: string; family: string; outcome: string | null; status: string; at: string }[]
}
export type SwitchOption = { id: string; label: string; same: string[]; differs: string[] }
export type SearchHit = { key: string; label: string; company: string | null; switches: SwitchOption[] }
export type AnswerPage = {
  lines: (AnswerLine & { hits: SearchHit[]; switches: SwitchOption[] })[]
  sender: { edielId: string | null; name: string | null; email: string | null; phone: string | null }
}
export type Reader = { isPlatformAdmin: boolean; canReadCustomer: boolean }
type Client = Pick<SupabaseClient, 'from' | 'rpc'>
type Row = Record<string, unknown>

const OPEN_SWITCHES = ['queued', 'submitted', 'accepted', 'completed', 'cancellation_requested', 'cancellation_sent', 'manual_followup_required', 'prepared']
const text = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : null
const rows = async (read: PromiseLike<{ data: unknown; error: unknown }>): Promise<Row[]> => {
  const { data, error } = await read
  if (error || !Array.isArray(data)) throw new Error('ediel_answer_read_failed', { cause: error })
  return data as Row[]
}

export async function readAnswerView(client: Client, taskId: string): Promise<AnswerView | null> {
  if (!isUuid(taskId)) return null
  const { data, error } = await client.rpc('gridex_ediel_answer_view_v1' as never, { p_task: taskId } as never)
  if (error) throw new Error('ediel_answer_view_unavailable', { cause: error })
  const view = data as unknown as AnswerView | null
  if (view && (view.taskId !== taskId || !Array.isArray(view.openLines))) throw new Error('ediel_answer_view_unavailable')
  return view
}

/** Uppgiften som svaret hör till, för länken från meddelandet. */
export async function readAnswerTaskId(companyId: string, messageId: string): Promise<string | null> {
  const { data, error } = await tenantSelect(companyId, 'customer_operation_tasks', 'id').eq('task_type', 'ediel_answer_review').eq('metadata->>edielMessageId', messageId).maybeSingle()
  if (error) throw error
  return (data as unknown as { id: string } | null)?.id ?? null
}

async function ownMessage(view: AnswerView): Promise<EdielMessageRow> {
  const message = await getEdielMessageById(view.messageId)
  if (!message || message.company_id !== view.companyId) throw new Error('ediel_answer_message_not_in_company')
  return message
}

/** Bolagets egna öppna byten, med vad som är lika och vad som skiljer. RLS och skyddade kunder gäller som vanligt. */
async function ownSwitches(client: Client, view: AnswerView, reader: Reader, facts: Pick<AnswerLine, 'point' | 'reference' | 'start'>, sender: string | null, only?: { points?: string[]; reference?: string }): Promise<SwitchOption[]> {
  let query = client.from('supplier_switch_requests')
    .select('id,customer_id,metering_point_id,requested_start_date,confirmed_start_date,rff_li_reference,grid_owner_ediel_id')
    .eq('company_id', view.companyId).in('status', OPEN_SWITCHES)
  if (only?.points) query = query.in('metering_point_id', only.points)
  if (only?.reference) query = query.eq('rff_li_reference', only.reference)
  const switches = await rows(query.order('created_at', { ascending: false }).limit(100))
  if (!switches.length) return []
  const ids = (key: string) => [...new Set(switches.map(row => String(row[key])))]
  const [points, customers, hidden] = await Promise.all([
    rows(client.from('metering_points').select('id,meter_point_id,ediel_metering_point_id').eq('company_id', view.companyId).in('id', ids('metering_point_id'))),
    reader.canReadCustomer ? rows(client.from('customers').select('id,full_name,company_name,customer_number').eq('company_id', view.companyId).in('id', ids('customer_id'))) : [],
    protectedCustomerIds(view.companyId),
  ])
  const pointOf = new Map(points.map(row => [row.id, text(row.ediel_metering_point_id) ?? text(row.meter_point_id)])), customerOf = new Map(customers.map(row => [row.id, row]))
  return switches.map((row): SwitchOption => {
    const customer = customerOf.get(row.customer_id), point = pointOf.get(row.metering_point_id) ?? null, start = text(row.confirmed_start_date) ?? text(row.requested_start_date)
    const same: string[] = [], differs: string[] = []
    const compare = (name: string, received: string | null, own: string | null) => {
      if (!received) return
      if (own === received) same.push(name)
      else differs.push(`${name}: meddelandet har ${received}, bytet har ${own ?? 'inget'}`)
    }
    compare('Anläggnings-id', facts.point, point); compare('Ärendereferens', facts.reference, text(row.rff_li_reference))
    compare('Datum', facts.start, start?.slice(0, 10) ?? null); compare('Nätägare', sender, text(row.grid_owner_ediel_id))
    const name = !reader.canReadCustomer ? null : hidden.has(String(row.customer_id)) ? RESTRICTED_CUSTOMER_LABEL : text(customer?.company_name) ?? text(customer?.full_name) ?? 'Namn saknas'
    return { id: String(row.id), label: [name, reader.canReadCustomer ? text(customer?.customer_number) : null, point ?? 'Anläggnings-id saknas', start ? `start ${start.slice(0, 10)}` : null].filter(Boolean).join(' · '), same, differs }
  }).sort((left, right) => right.same.length - left.same.length)
}

/** Superadmin söker i alla bolag. Alla andra söker bara i bolaget som meddelandet var ställt till. */
export async function searchAnswerPoints(client: Client, view: AnswerView, reader: Reader, query: string, line?: Pick<AnswerLine, 'point' | 'reference' | 'start'>): Promise<{ hits: SearchHit[]; more: boolean }> {
  const sender = text((await ownMessage(view)).sender_ediel_id), facts = line ?? { point: null, reference: null, start: null }
  const companies = reader.isPlatformAdmin
    ? (await readAllRows<Row>((from, to) => client.from('companies').select('id,name').order('id').range(from, to))).map(row => ({ id: String(row.id), name: text(row.name) ?? 'Bolag utan namn' }))
    : [{ id: view.companyId, name: view.companyName }]
  const found = await mapWithConcurrency(companies, 4, async company => ({ company, ...await searchCustomersAndPoints(client, {
    companyId: company.id, query, mode: 'customer_or_point', canReadCustomer: reader.canReadCustomer, protectedIds: await protectedCustomerIds(company.id),
  }) }))
  const own = found.find(item => item.company.id === view.companyId)?.options ?? [], ownPoints = own.flatMap(option => option.meteringPointId ? [option.meteringPointId] : [])
  const [byPoint, byReference] = await Promise.all([
    ownPoints.length ? client.from('supplier_switch_requests').select('id,metering_point_id').eq('company_id', view.companyId).in('metering_point_id', ownPoints).limit(200) : { data: [], error: null },
    ownSwitches(client, view, reader, facts, sender, { reference: query.trim() }),
  ])
  if (byPoint.error) throw new Error('ediel_answer_read_failed')
  const pointOfSwitch = new Map(((byPoint.data ?? []) as Row[]).map(row => [String(row.id), row.metering_point_id]))
  const switches = ownPoints.length ? await ownSwitches(client, view, reader, facts, sender, { points: ownPoints }) : []
  const hits = found.flatMap(({ company, options }) => options.map((option): SearchHit => ({ key: `${company.id}:${option.key}`, label: option.label,
    company: company.id === view.companyId ? null : company.name,
    switches: company.id === view.companyId ? switches.filter(item => option.meteringPointId && pointOfSwitch.get(item.id) === option.meteringPointId) : [] })))
  if (byReference.length) hits.unshift({ key: `reference:${query}`, label: `Ärendereferens ${query.trim()}`, company: null, switches: byReference })
  return { hits: hits.sort((left, right) => Number(left.company !== null) - Number(right.company !== null)), more: found.some(item => item.more) }
}

export async function readAnswerPage(client: Client, view: AnswerView, reader: Reader): Promise<AnswerPage> {
  const message = await ownMessage(view), edielId = text(message.sender_ediel_id)
  const [lines, owners] = await Promise.all([
    receivedAnswerLines(message, view.openLines),
    edielId ? rows(client.from('grid_owners').select('company_id,name,contact_email,email,contact_phone,phone').eq('ediel_id', edielId).eq('environment', view.environment)
      .or(`company_id.is.null,company_id.eq.${view.companyId}`).limit(10)) : [],
  ])
  const owner = owners.find(row => row.company_id === view.companyId) ?? owners[0]
  return {
    sender: { edielId, name: text(owner?.name), email: text(owner?.contact_email) ?? text(owner?.email), phone: text(owner?.contact_phone) ?? text(owner?.phone) },
    lines: await mapWithConcurrency(lines, reader.isPlatformAdmin ? 1 : 4, async line => {
      const [search, closest] = await Promise.all([
        line.point ? searchAnswerPoints(client, view, reader, line.point, line) : { hits: [] },
        ['Z04', 'Z05'].includes(view.code) ? ownSwitches(client, view, reader, line, edielId) : [],
      ])
      const chosen = view.choices.find(choice => choice.line === line.line)?.switchId
      return { ...line, hits: search.hits, switches: closest.filter((item, index) => item.id === chosen || index < 5 && item.same.some(name => name === 'Anläggnings-id' || name === 'Ärendereferens') || index < 3) }
    }),
  }
}

export type AnswerInput = { line: number; choice: 'match' | 'refuse'; reason?: string; switchId?: string }
export type AnswerOutcome = { ok: boolean; message: string }

const MESSAGES: [RegExp, string][] = [
  [/ediel_answer_elsewhere/, 'Nätägaren har fått svar på annat sätt. Inget nytt svar skickades.'],
  [/ediel_answer_switch_mismatch/, 'Det valda bytet stämmer inte med meddelandet. Inget skickades. Kontrollera anläggningen och ärendereferensen.'],
  [/ediel_answer_forbidden|permission denied/, 'Du får inte svara på det här meddelandet.'],
  [/ediel_answer_not_certain/, 'Reglerna ger inget entydigt svar på det här meddelandet. Inget skickades. Kontakta nätägaren.'],
  [/ediel_answer_lines_changed/, 'Raderna har ändrats sedan sidan lästes in. Inget skickades. Läs in sidan igen.'],
  [/ediel_answer_switch_not_in_company/, 'Bytet är inte öppet eller hör inte till bolaget som fick meddelandet. Inget skickades.'],
  [/ediel_answer_reason_not_allowed/, 'Reglerna tillåter inte den orsaken för det här meddelandet. Inget skickades.'],
  [/ediel_answer_channel_unknown/, 'Det går inte att avgöra säkert hur svaret ska skickas. Inget skickades. Kontakta nätägaren.'],
  [/ediel_answer_note_required/, 'Skriv hur och när nätägaren fick svaret, minst 10 tecken.'],
]
const refused = (error: { message?: string }): AnswerOutcome => ({ ok: false, message: MESSAGES.find(([pattern]) => pattern.test(error.message ?? ''))?.[1] ?? 'Det gick inte att spara svaret. Inget skickades. Försök igen.' })
const call = (client: Client, name: string, args: Record<string, unknown>) => client.rpc(name as never, args as never) as unknown as PromiseLike<{ data: unknown; error: { message?: string } | null }>

/** Kör den ordinarie prövningen och läser vad som faktiskt hände. Bara ett köat svar räknas som svar. */
async function runAndRead(client: Client, view: AnswerView): Promise<AnswerOutcome> {
  let failed = false
  try { await processInboundEdielMessage({ actorUserId: await resolveConfiguredEdielAutomationActorId(), edielMessageId: view.messageId }) } catch { failed = true }
  const after = await readAnswerView(client, view.taskId)
  if (!after) throw new Error('ediel_answer_view_unavailable')
  const added = after.answers.filter(answer => answer.family === 'APERAK' && !view.answers.some(before => before.id === answer.id))
  if (!after.openLines.length && !after.contrlMissing) return { ok: true, message: added.length ? 'Svaret till nätägaren är klart och skickas via Ediel.' : 'Nätägaren har redan fått svar. Inget nytt svar skickades.' }
  if (added.length) return { ok: true, message: `Ett svar är klart för en del av anläggningarna. ${after.openLines.length} saknar fortfarande svar.` }
  return { ok: false, message: failed ? 'Prövningen kunde inte slutföras. Inget svar skickades. Uppgiften är kvar.' : 'Systemet kan fortfarande inte svara. Inget svar skickades. Nedan ser du vad som skiljer.' }
}

export async function sendAnswer(client: Client, taskId: string, choices: readonly AnswerInput[]): Promise<AnswerOutcome> {
  const view = await readAnswerView(client, taskId)
  if (!view) return refused({ message: 'ediel_answer_forbidden' })
  const refusals = choices.filter(choice => choice.choice === 'refuse')
  if (refusals.length && view.openLines.length) {
    const lines = await receivedAnswerLines(await ownMessage(view), view.openLines)
    if (refusals.some(choice => !lines.find(line => line.line === choice.line)?.refusals.some(reason => reason === choice.reason))) return refused({ message: 'ediel_answer_reason_not_allowed' })
  }
  const { data, error } = await call(client, 'gridex_choose_ediel_answer_v1', { p_task: taskId, p_choices: [...choices].sort((left, right) => left.line - right.line) })
  if (error) return refused(error)
  if (data === 'answered') return { ok: true, message: 'Nätägaren har redan fått svar. Inget nytt svar skickades.' }
  return runAndRead(client, view)
}

export async function checkAnswerAgain(client: Client, taskId: string): Promise<AnswerOutcome> {
  const view = await readAnswerView(client, taskId)
  if (!view) return refused({ message: 'ediel_answer_forbidden' })
  const { error } = await call(client, 'gridex_check_ediel_answer_v1', { p_task: taskId })
  return error ? refused(error) : runAndRead(client, view)
}

export async function answeredElsewhere(client: Client, taskId: string, note: string): Promise<AnswerOutcome> {
  const { data, error } = await call(client, 'gridex_ediel_answered_elsewhere_v1', { p_task: taskId, p_note: note })
  if (error) return refused(error)
  if (data === 'closed') return { ok: false, message: 'Uppgiften är redan stängd. Din nya anteckning sparades inte.' }
  if (data !== 'saved') return { ok: false, message: 'Det gick inte att bekräfta att anteckningen sparades. Läs in sidan igen.' }
  return { ok: true, message: 'Uppgiften är stängd. Din anteckning är sparad.' }
}
