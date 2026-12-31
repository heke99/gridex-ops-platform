import { createHash, randomUUID } from 'node:crypto'
import { createCustomerDataTask } from '@/lib/customers/dataTasks'
import { findGridOwnerManualContact } from '@/lib/customer-operations/manualGridOwnerSendGuards'
import { resolveManualRecipient } from '@/lib/customer-operations/requestMissingFacilityInformationCore'
import { resolveManualOperationsMailbox } from '@/lib/email/manualOperationsMailbox'
import { addBusinessDays } from '@/lib/ediel/rules/calendar/sfs1930_173'
import { param } from '@/lib/ediel/rules/registry'
import { assertOutboundAllowed, OutboundFrozenError } from '@/lib/platform/outboundFreeze'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { tenantInsert, tenantSelect, tenantUpdate } from '@/lib/supabase/tenantQuery'
import { addCalendarDays, stockholmDateForInstant, stockholmLocalToUtc } from '@/lib/time/stockholm'
import { buildProposal, type Level } from './fileProposal'
import { renderMeteringValuesMail, type Resolution, type Span } from './mailText'
import { readMeteringFile, type MailAttachment } from './readFile'
import { classifyRejection } from './rejection'
import { billApprovedMailValues } from './billing'
import { addCaseEvent, SUPPLEMENT_ACTIONS, meteringMailRpc, meteringMailSendingEnabled, optionalMeteringMailRpc, readCase, updateCase, type CaseRow, type ProposalRecord } from './store'

type Row = Record<string, unknown>
type Candidate = { company_id: string; request_id: string; environment: string | null; answer_id: string | null; answer_family: string | null
  answer_raw: string | null; at: string | null; sent_at: string; request: Row }
type Coverage = { complete: boolean; edielComplete: boolean; missing: Array<[string, string]> }

const record = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}
const text = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null
const CHANNEL = 'facility_information_request'
const REMINDER_DAYS = [5, 10] as const
const FINAL_DAYS = 15

const ACTIONS: Record<string, string> = {
  ratta_uppgift: 'Rätta uppgiften hos oss och markera ärendet som löst. Då begärs värdena igen. Inget mejl har skickats.',
  las_nej: 'Läs nätägarens svar. Avgör sedan om våra uppgifter ska rättas eller om värdena ska begäras via mejl.',
  foresla_mejl: 'Nätägaren har inte svarat i tid. Begär värdena via mejl.',
  adress_saknas: 'Nätägaren har ingen kontrollerad mejladress. Fyll i och kontrollera adressen, så skickas begäran.',
  brevlada_saknas: 'Bolaget har ingen kontrollerad brevlåda att skicka från. Lägg in den, så skickas begäran.',
  utskick_avstangt: 'Mejl till nätägaren är avstängt för bolaget. Mejlet är förberett och skickas när en superadmin slår på det.',
  forsta_mejlet: 'Bolagets första mejl av det här slaget väntar på godkännande. Bolagets utsedda ägare läser och godkänner det under Byten och flyttar.',
  utskick_pausat: 'Utskick är pausat för bolaget. Mejlet skickas när pausen är över.',
  testmiljo: 'Begäran hör till testmiljön. Inget mejl skickas till nätägaren.',
  uppgift_saknas: 'Anläggnings-id eller nätägare saknas på anläggningen. Fyll i det först.',
  leveransfel: 'Mejlet kunde inte levereras. Kontrollera nätägarens adress och välj sedan Begär via mejl igen.',
  oklar_leverans: 'Det går inte att se om mejlet kom fram. Kontrollera med nätägaren innan något skickas igen.',
  granska_varden: 'Granska värdena från nätägarens mejl och godkänn eller avvisa dem.',
  las_svar: 'Nätägaren har svarat, men svaret har inga värden som kan läsas in. Läs svaret. Välj Be om det som saknas om värdena fortfarande behövs.',
  svar_hos_plattform: 'Ett svar har kommit men avsändaren eller filen måste först kontrolleras av plattformens personal.',
  inget_mejlsvar: 'Nätägaren har inte svarat på mejlen. Ring nätägaren.',
}
const BLOCKS: Record<string, string> = {
  interna_utkast: 'Bolaget gör bara interna utkast till fakturor. Inget mejl skickas till nätägaren.',
  skyddad_kund: 'Kunden har skyddade uppgifter. Begär värdena via er rutin för skyddade kunder. Inget mejl skickas.',
  leverans_saknas: 'Vi har ingen pågående leverans till kunden för hela perioden. Kontrollera leveransen. Inget mejl skickas.',
  kunden_angrat: 'Kunden har ångrat avtalet. Inget mejl skickas. Lös ärendet om inget mer ska göras.',
  natagare_andrad: 'Nätägaren eller kunden för anläggningen har ändrats. Kontrollera uppgifterna. Inget mejl skickas.',
  behandling_begransad: 'Kundens uppgifter får inte användas för utskick just nu. Inget mejl skickas.',
}

/** Den exakta perioden för begäran: ögonblick från månadsflödet, annars hela svenska dygn till och med slutdatum. */
export function requestPeriod(request: Row): { start: string; end: string; resolution: Resolution } | null {
  const payload = record(request.request_payload)
  const resolution = (['month', 'day', 'hour', 'quarter_hour'] as const).find(value => value === payload.requested_resolution) ?? 'month'
  const exact = [text(payload.requested_period_start), text(payload.requested_period_end)]
  if (exact.every(value => value?.includes('T') && Number.isFinite(Date.parse(value)))) {
    const [start, end] = exact.map(value => new Date(value!).toISOString())
    return end > start ? { start, end, resolution } : null
  }
  const from = text(request.requested_period_start), to = text(request.requested_period_end)
  if (!from || !to || !/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || to < from) return null
  const midnight = (date: string) => { const [year, month, day] = date.split('-').map(Number); return stockholmLocalToUtc({ year, month, day }).toISOString() }
  return { start: midnight(from), end: midnight(addCalendarDays(to, 1)), resolution }
}

async function openCase(input: { companyId: string; requestId: string; request: Row; environment: string | null; decision: CaseRow['decision']; reason: string }): Promise<CaseRow | null> {
  const period = requestPeriod(input.request)
  if (!period) return null
  return meteringMailRpc<CaseRow>('gridex_metering_mail_open_case_v1', { p_company_id: input.companyId, p_data_request_id: input.requestId, p_start: period.start, p_end: period.end,
    p_resolution: period.resolution, p_environment: input.environment === 'production' ? 'production' : 'test', p_decision: input.decision, p_reason: input.reason })
}

async function registerCandidate(candidate: Candidate, now: Date): Promise<'case' | 'waiting' | 'no_period'> {
  const base = { companyId: candidate.company_id, requestId: candidate.request_id, request: candidate.request, environment: candidate.environment }
  if (!candidate.answer_id) {
    const deadline = addBusinessDays(stockholmDateForInstant(candidate.sent_at), param('E73-INTERN-SVARSFRIST', 'langd', candidate.sent_at))
    if (stockholmDateForInstant(now) <= deadline) return 'waiting'
    const row = await openCase({ ...base, decision: 'inget_svar', reason: 'Nätägaren har inte svarat på begäran.' })
    if (!row) return 'no_period'
    await addCaseEvent(row, `tyst:${candidate.request_id}`, 'begart', 'Nätägaren svarade inte i tid.')
    if (row.decision === 'inget_svar' && !row.action_code) await updateCase(row, { action_code: 'foresla_mejl', action_text: ACTIONS.foresla_mejl })
    return 'case'
  }
  // En fil som inte godkändes är vårt nej till svaret, inte nätägarens nej till begäran.
  const ownFile = candidate.answer_family === 'FIL'
  const rejection = ownFile ? { decision: 'mejla' as const, reason: '' } : classifyRejection({ family: candidate.answer_family, raw: candidate.answer_raw })
  const reason = ownFile ? 'Nätägaren svarade, men värdena i filen kunde inte godkännas.' : `Nätägaren nekade. ${rejection.reason}`
  let row = await openCase({ ...base, decision: rejection.decision, reason })
  if (!row) return 'no_period'
  // Statusen på begäran och ärendet sparas före händelsen. Avbryts körningen görs samma steg om.
  if (!ownFile) await meteringMailRpc('gridex_metering_mail_mark_refused_v1', { p_company_id: row.company_id, p_case_id: row.id, p_data_request_id: candidate.request_id, p_reason: reason })
  const mailed = row.mail_requested_at !== null || await hasDeliveredMail(row)
  const coverage = row.status === 'lost' ? await readCoverage(row) : null
  if (!mailed && !coverage?.complete) {
    const action = rejection.decision === 'ratta_forst' ? 'ratta_uppgift' : rejection.decision === 'oklart' ? 'las_nej' : null
    row = await updateCase(row, { data_request_id: candidate.request_id, status: action ? 'behover_atgard' : 'pagar', step: 'nekat', decision: rejection.decision,
      reason_text: reason, action_code: action, action_text: action ? ACTIONS[action] : null, resolved_at: null, resolved_by: null, resolution_note: null })
  }
  await addCaseEvent(row, `nej:${candidate.answer_id}`, 'nekat', reason, candidate.at)
  return 'case'
}

const readCoverage = (row: CaseRow) => meteringMailRpc<Coverage>('gridex_metering_mail_coverage_v1', { p_company_id: row.company_id, p_case_id: row.id })

async function outboxRows(row: CaseRow): Promise<Row[]> {
  if (!row.information_request_id) return []
  const { data, error } = await tenantSelect(row.company_id, 'manual_email_outbox', 'id,status,delivery_status,sent_at,created_at,updated_at,last_error_code,blocked_reason,idempotency_key').eq('request_id', row.information_request_id).order('created_at', { ascending: true })
  if (error) throw error
  return (data ?? []) as unknown as Row[]
}
const hasDeliveredMail = async (row: CaseRow) => (await outboxRows(row)).some(mail => ['queued', 'sending', 'sent', 'delivery_uncertain'].includes(String(mail.status)))

async function stopQueuedMail(row: CaseRow): Promise<number> {
  if (!row.information_request_id) return 0
  const { data, error } = await tenantUpdate(row.company_id, 'manual_email_outbox', { status: 'failed', last_error_code: 'metering_case_stopped', next_attempt_at: null, updated_at: new Date().toISOString() })
    .eq('request_id', row.information_request_id).in('status', ['queued', 'blocked_tenant_state']).select('id')
  if (error) throw error
  const stopped = ((data ?? []) as unknown as Array<{ id: string }>).map(mail => mail.id)
  await closeApprovalTasks(row.company_id, stopped)
  return stopped.length
}

/** Mejlet skickas aldrig. Då finns inget kvar för ägaren att godkänna, och uppgiften får inte ligga kvar. */
async function closeApprovalTasks(companyId: string, outboxIds: string[]): Promise<void> {
  if (!outboxIds.length) return
  const now = new Date().toISOString()
  const { error } = await tenantUpdate(companyId, 'customer_operation_tasks', { status: 'cancelled', resolved_at: now, updated_at: now })
    .eq('task_type', 'first_mail_approval').in('metadata->>outboxId', outboxIds).not('status', 'in', '(completed,done,cancelled)')
  if (error) throw error
}

/** Mejlet kan ha stoppats i databasen när värden godkändes, eller i ett svep som avbröts innan uppgiften stängdes. */
async function closeLeftoverApprovalTasks(companyId: string): Promise<void> {
  for (let after: string | null = null; ;) {
    let query = tenantSelect(companyId, 'customer_operation_tasks', 'id,metadata').eq('task_type', 'first_mail_approval').not('status', 'in', '(completed,done,cancelled)')
    if (after) query = query.gt('id', after)
    const { data, error } = await query.order('id', { ascending: true }).limit(100)
    if (error) throw error
    const tasks = (data ?? []) as unknown as Array<{ id: string; metadata: unknown }>
    if (!tasks.length) return
    const outboxIds = tasks.map(task => text(record(task.metadata).outboxId)).filter((id): id is string => id !== null)
    if (outboxIds.length) {
      const stopped = await tenantSelect(companyId, 'manual_email_outbox', 'id').in('id', outboxIds).eq('status', 'failed').eq('last_error_code', 'metering_case_stopped')
      if (stopped.error) throw stopped.error
      await closeApprovalTasks(companyId, ((stopped.data ?? []) as unknown as Array<{ id: string }>).map(mail => mail.id))
    }
    after = tasks[tasks.length - 1].id
  }
}

/** Stoppar just det mejl som väntade när läget lästes. Har ägaren hunnit släppa det svarar funktionen nej. */
async function stopHeldMail(row: CaseRow, outboxId: string): Promise<boolean> {
  const { data, error } = await tenantUpdate(row.company_id, 'manual_email_outbox', { status: 'failed', last_error_code: 'metering_case_stopped', next_attempt_at: null, updated_at: new Date().toISOString() })
    .eq('id', outboxId).eq('request_id', row.information_request_id!).eq('status', 'blocked_tenant_state').in('blocked_reason', [...FIRST_MAIL_STOPS]).select('id')
  if (error) throw error
  if (data?.length !== 1) return false
  await closeApprovalTasks(row.company_id, [outboxId])
  return true
}

async function closeInformationRequest(row: CaseRow, status: 'completed' | 'cancelled') {
  if (!row.information_request_id) return
  const now = new Date().toISOString()
  const { error } = await tenantUpdate(row.company_id, 'grid_owner_information_requests', { status, dispatch_status: status === 'completed' ? 'completed' : 'skipped', next_follow_up_at: null, updated_at: now, ...(status === 'completed' ? { completed_at: now } : {}) })
    .eq('id', row.information_request_id).not('status', 'in', '(completed,cancelled)')
  if (error) throw error
}

/** Ärendet är klart eller har stoppats: inget köat mejl får ligga kvar. Tål att köras flera gånger. */
export async function closeCaseMail(row: CaseRow, status: 'completed' | 'cancelled'): Promise<void> {
  const stopped = await stopQueuedMail(row)
  await closeInformationRequest(row, status)
  if (stopped) await addCaseEvent(row, `stoppat:${randomUUID()}`, 'klart', 'Ett mejl som väntade på att skickas stoppades.')
}

const LIMIT_REASONS = new Set(['document_text_limit', 'document_unit_limit', 'document_unit_text_limit', 'document_cell_limit', 'document_numeric_precision', 'document_numeric_display_ambiguous', 'document_archive_expansion_limit', 'document_worker_timeout'])

/** Svar läses från den befintliga mejlmottagningen. Filen blir ett förslag. Databasen avgör sedan om det kan godkännas automatiskt. */
async function readReplies(row: CaseRow): Promise<CaseRow> {
  if (!row.information_request_id) return row
  const columns = 'id,company_id,received_at,attachments,extracted_payload,correlation_evidence'
  const [matched, held, unplaced, seen] = await Promise.all([
    tenantSelect(row.company_id, 'manual_inbound_messages', columns).eq('request_id', row.information_request_id).order('received_at', { ascending: true }).limit(200),
    tenantDb(row.company_id).unscoped().from('manual_inbound_messages').select(columns).is('company_id', null).eq('correlation_evidence->unverified_candidate->>requestId', row.information_request_id)
      .eq('correlation_evidence->unverified_candidate->>companyId', row.company_id).order('received_at', { ascending: true }).limit(20),
    // Svaret nämner vårt ärende men filen gick inte att para ihop, till exempel för att den gäller en annan anläggning. Innehållet läses aldrig här.
    tenantDb(row.company_id).unscoped().from('manual_inbound_messages').select('id,company_id,received_at').is('company_id', null).eq('mailbox_company_id', row.company_id)
      .contains('correlation_evidence', { header_request_ids: [row.information_request_id] }).order('received_at', { ascending: true }).limit(20),
    tenantSelect(row.company_id, 'metering_request_case_events', 'source_key').eq('case_id', row.id),
  ])
  for (const result of [matched, held, unplaced, seen]) if (result.error) throw result.error
  const done = new Set(((seen.data ?? []) as unknown as Array<{ source_key: string }>).map(event => event.source_key))
  let current = row
  const heldIds = new Set((held.data ?? []).map(message => message.id))
  for (const message of [...(matched.data ?? []), ...(held.data ?? []), ...(unplaced.data ?? []).filter(item => !heldIds.has(item.id))] as unknown as Row[]) {
    const id = String(message.id)
    if (done.has(`svar:${id}`)) continue
    const own = message.company_id === row.company_id
    if (!own && done.has(`hos_plattform:${id}`)) continue
    const reasons = record(message.correlation_evidence).source_review_reasons
    // Ett stort svar från rätt avsändare får läsas om filen själv namnger vår anläggning. Övriga svar granskas av plattformen.
    // Mottagningen märker alltid ett brev med en för stor fil som ofullständigt; det är samma orsak, inte en till.
    const tooLarge = !own && heldIds.has(id) && Array.isArray(reasons) && reasons.some(reason => LIMIT_REASONS.has(String(reason)))
      && reasons.every(reason => LIMIT_REASONS.has(String(reason)) || reason === 'manual_reply_structure_incomplete') && record(message.extracted_payload).mime_requires_review !== true
    const credible = own ? record(message.extracted_payload).sender_credible === true : tooLarge
    const outcome = credible ? await storeProposals(current, message, !own) : 0
    if (!own && !outcome) {
      current = await updateCase(current, { status: 'behover_atgard', step: 'svar', action_code: 'svar_hos_plattform', action_text: ACTIONS.svar_hos_plattform })
      await addCaseEvent(current, `hos_plattform:${id}`, 'svar', 'Ett svar har kommit och kontrolleras av plattformens personal.', text(message.received_at))
      continue
    }
    const action = outcome ? 'granska_varden' : 'las_svar'
    current = await updateCase(current, { status: 'behover_atgard', step: outcome ? 'granska' : 'svar', action_code: action, action_text: ACTIONS[action], resolved_at: null })
    await addCaseEvent(current, `svar:${id}`, 'svar', outcome ? 'Nätägaren svarade med värden i en fil.' : 'Nätägaren svarade på mejlet.', text(message.received_at))
  }
  return current
}

async function facilityIds(row: CaseRow): Promise<{ ids: string[]; gridArea: string | null; production: boolean }> {
  const { data, error } = await tenantSelect(row.company_id, 'metering_points', 'metering_point_id,meter_point_id,ediel_metering_point_id,grid_area_code,product_direction,measurement_type').eq('id', row.metering_point_id).maybeSingle()
  if (error) throw error
  const point = record(data)
  return { ids: [...new Set([point.ediel_metering_point_id, point.meter_point_id, point.metering_point_id].map(text).filter((id): id is string => Boolean(id)))], gridArea: text(point.grid_area_code),
    production: (point.product_direction ?? point.measurement_type) === 'production' }
}

/** Vad anläggningen brukar ligga på, så att en orimlig nivå syns innan någon godkänner. */
async function usualLevel(row: CaseRow, point: { production: boolean }): Promise<Level> {
  const months = await meteringMailRpc<Array<{ meteringPointId: string; source: string; kwh: string; from: string; to: string }>>('gridex_metering_mail_value_sources_v1', { p_company_id: row.company_id, p_customer_id: row.customer_id })
  const start = Date.parse(row.period_start), end = Date.parse(row.period_end)
  const earlier = months.filter(month => month.meteringPointId === row.metering_point_id && month.source !== 'mejl' && (Date.parse(month.to) <= start || Date.parse(month.from) >= end))
  const days = earlier.reduce((sum, month) => sum + (Date.parse(month.to) - Date.parse(month.from)) / 86_400_000, 0)
  if (days >= 7) return { perDay: earlier.reduce((sum, month) => sum + Number(month.kwh), 0) / days, from: 'values' }
  if (point.production) return null
  const annual = Number(await optionalMeteringMailRpc<number | string>('gridex_metering_mail_annual_v1', { p_company_id: row.company_id, p_customer_id: row.customer_id, p_metering_point_id: row.metering_point_id }) ?? 0)
  return annual > 0 ? { perDay: annual / 365, from: 'annual' } : null
}

/** Antal filer som gav ett förslag. Med mustName krävs att filen själv namnger anläggningen. */
async function storeProposals(row: CaseRow, message: Row, mustName: boolean): Promise<number> {
  const point = await facilityIds(row), { ids } = point, level = await usualLevel(row, point)
  let proposals = 0
  for (const raw of Array.isArray(message.attachments) ? message.attachments : []) {
    const item = record(raw)
    if (item.sourceRole !== 'attachment' || typeof item.contentBase64 !== 'string' || typeof item.sha256 !== 'string') continue
    const file: MailAttachment = { mimePart: typeof item.mimePart === 'number' ? item.mimePart : null, filename: text(item.filename) ?? 'bilaga', contentType: text(item.contentType) ?? '', sha256: item.sha256, contentBase64: item.contentBase64 }
    const read = await readMeteringFile(file)
    const proposal = read.kind === 'table' ? buildProposal({ tables: read.tables, facilityIds: ids, periodStart: row.period_start, periodEnd: row.period_end, resolution: row.resolution, production: point.production, level })
      : { rows: [], issues: [{ severity: 'stopp' as const, text: read.reason }] }
    if (mustName && (!proposal.rows.length || proposal.issues.some(issue => /vilken anläggning|andra anläggningar|saknar anläggnings-id/.test(issue.text)))) continue
    const usable = proposal.rows.length > 0 && !proposal.issues.some(issue => issue.severity === 'stopp')
    const stored = await tenantInsert(row.company_id, 'metering_mail_proposals', { company_id: row.company_id, case_id: row.id, inbound_message_id: message.id, mime_part: file.mimePart,
      file_name: file.filename.slice(0, 200), file_sha256: file.sha256, status: usable ? 'forslag' : 'kan_inte_anvandas', value_rows: usable ? proposal.rows : [],
      rows_hash: createHash('sha256').update(JSON.stringify(proposal.rows)).digest('hex'), issues: proposal.issues })
    if (stored.error && stored.error.code !== '23505') throw stored.error
    if (usable) proposals += 1
  }
  return proposals
}

const rowsHash = (rows: ProposalRecord['value_rows']) => createHash('sha256').update(JSON.stringify(rows.map(({ start, end, kwh }) => ({ start, end, kwh })))).digest('hex')

/** Alla kontroller görs om i databasen. Stämmer allt sparas värdena utan granskning, annars säger ärendet varför en person måste titta. */
async function approveAutomatically(row: CaseRow): Promise<CaseRow> {
  const { data, error } = await tenantSelect(row.company_id, 'metering_mail_proposals', 'id,value_rows').eq('case_id', row.id).eq('status', 'forslag').order('created_at', { ascending: false }).limit(1)
  if (error) throw error
  const [proposal] = (data ?? []) as unknown as Array<Pick<ProposalRecord, 'id' | 'value_rows'>>
  if (!proposal) return row
  const result = await optionalMeteringMailRpc<{ approved: boolean; reason: string | null }>('gridex_metering_mail_auto_approve_v1', { p_company_id: row.company_id, p_proposal_id: proposal.id, p_rows_hash: rowsHash(proposal.value_rows) })
  if (result?.approved) return await readCase(row.company_id, row.id) ?? row
  return result?.reason ? wait(row, 'granska_varden', 'granska', `Värdena gick inte att godkänna automatiskt. ${result.reason} Granska värdena och godkänn eller avvisa dem.`) : row
}

async function wait(row: CaseRow, action: string, step?: CaseRow['step'], description = ACTIONS[action]): Promise<CaseRow> {
  return updateCase(row, { status: 'behover_atgard', ...(step ? { step } : {}), action_code: action, action_text: description })
}


async function ensureInformationRequest(row: CaseRow, values: { from: string; replyTo: string; email: string; contactId: string | null }): Promise<{ row: CaseRow; caseReference: string }> {
  const find = () => tenantSelect(row.company_id, 'grid_owner_information_requests', 'id,case_reference').eq('request_type', 'metering_values_request').eq('metadata->>metering_case_id', row.id).maybeSingle()
  let existing = await find()
  if (existing.error) throw existing.error
  if (!existing.data) {
    const id = randomUUID()
    const created = await tenantInsert(row.company_id, 'grid_owner_information_requests', { id, company_id: row.company_id, customer_id: row.customer_id, customer_site_id: row.customer_site_id, grid_owner_id: row.grid_owner_id,
      request_type: 'metering_values_request', channel: 'manual_email', status: 'ready_to_send_manual_email', case_reference: `GX-FIR-${id.replaceAll('-', '').toUpperCase()}`, requires_poa: false,
      requested_fields: ['metering_values'], recipient_email: values.email, recipient_contact_channel_id: values.contactId, from_email: values.from, reply_to: values.replyTo,
      metadata: { metering_case_id: row.id, data_request_id: row.data_request_id, channel_type: CHANNEL }, created_by: row.mail_requested_by })
    if (created.error && created.error.code !== '23505') throw created.error
    existing = await find()
    if (existing.error) throw existing.error
  }
  const stored = record(existing.data)
  if (!text(stored.id) || !text(stored.case_reference)) throw new Error('metering_mail_information_request_missing')
  return { row: await updateCase(row, { information_request_id: String(stored.id) }), caseReference: String(stored.case_reference) }
}

/** Mejlspärren släpper ett nytt utskick först när en namngiven person har granskat svaret. Samma uppgift som när andra svar granskas. */
async function recordReviewedReply(row: CaseRow, actorUserId: string, at: string): Promise<void> {
  const found = await tenantSelect(row.company_id, 'grid_owner_information_requests', 'id,metadata,updated_at').eq('id', row.information_request_id!).single()
  if (found.error) throw found.error
  const request = found.data as unknown as { metadata: Record<string, unknown> | null; updated_at: string | null }, metadata = request.metadata ?? {}
  let update = tenantUpdate(row.company_id, 'grid_owner_information_requests', { updated_at: at, metadata: { ...metadata, counterparty_reply: { ...(metadata.counterparty_reply as Record<string, unknown> | undefined),
    requires_review: false, reviewed_at: at, reviewed_by: actorUserId, resolution_note: 'Svaret är granskat. Nätägaren får frågan om det som saknas.' } } }).eq('id', row.information_request_id!)
  update = request.updated_at ? update.eq('updated_at', request.updated_at) : update.is('updated_at', null)
  const saved = await update.select('id').maybeSingle()
  if (saved.error) throw saved.error
  if (!saved.data) throw new Error('metering_mail_supplement_unavailable')
}

async function dispatch(input: CaseRow, kind: 'request' | 'supplement' | 'reminder' | 'last_reminder', key: string): Promise<CaseRow> {
  let row = input
  const step = kind === 'request' ? undefined : 'mejlat' as const
  if (!row.grid_owner_id || !row.customer_site_id) return wait(row, 'uppgift_saknas', step)
  const { ids, gridArea } = await facilityIds(row)
  if (!ids.length) return wait(row, 'uppgift_saknas', step)
  const contact = await findGridOwnerManualContact({ companyId: row.company_id, gridOwnerId: row.grid_owner_id, channelType: CHANNEL })
  if (!contact) {
    await createCustomerDataTask({ companyId: row.company_id, customerId: row.customer_id, customerSiteId: row.customer_site_id, meteringPointId: row.metering_point_id, taskType: 'grid_owner_review_required', priority: 'high',
      description: 'Fyll i och kontrollera nätägarens mejladress. En begäran om mätvärden väntar på den.', matchDescription: true, requirePersisted: true })
    return wait(row, 'adress_saknas', step)
  }
  const mailbox = await resolveManualOperationsMailbox({ companyId: row.company_id, channelType: CHANNEL })
  if (!mailbox) return wait(row, 'brevlada_saknas', step)
  const replyTo = mailbox.replyToEmail ?? mailbox.fromEmail
  const prepared = await ensureInformationRequest(row, { from: mailbox.fromEmail, replyTo, email: contact.email, contactId: contact.contactChannelId })
  row = prepared.row
  if (!await meteringMailSendingEnabled(row.company_id)) return wait(row, 'utskick_avstangt', step)
  const recipient = resolveManualRecipient(contact)
  const to = recipient.selected_to_email
  if (!to || row.environment !== 'production' && recipient.resolution_mode !== 'safe_recipient_override') return wait(row, 'testmiljo', step)
  try { await assertOutboundAllowed({ companyId: row.company_id, channel: 'manual_email' }) } catch (error) { if (!(error instanceof OutboundFrozenError)) throw error; return wait(row, 'utskick_pausat', step) }
  const company = await tenantDb(row.company_id).unscoped().from('companies').select('name,legal_name,org_number').eq('id', row.company_id).maybeSingle()
  if (company.error) throw company.error
  const mail = renderMeteringValuesMail({ kind, caseReference: prepared.caseReference, companyName: text(company.data?.legal_name) ?? text(company.data?.name) ?? 'Elleverantören', organizationNumber: text(company.data?.org_number),
    facilityId: ids[0], gridArea, period: [row.period_start, row.period_end], resolution: row.resolution, missing: (await readCoverage(row)).missing as Span[], replyTo })
  const now = new Date().toISOString()
  const first = kind === 'request' || kind === 'supplement'
  if (first) {
    // Mejlkedjan flyttar ärendet till väntar på svar när mejlet har gått. Efter ett stoppat försök behövs samma utgångsläge.
    let ready = tenantUpdate(row.company_id, 'grid_owner_information_requests', { status: 'manual_email_queued', dispatch_status: 'queued', last_error_code: null, last_error_message: null, dispatch_error_code: null, dispatch_error_message: null,
      recipient_email: contact.email, recipient_contact_channel_id: contact.contactChannelId, updated_at: now, ...(kind === 'supplement' ? { completed_at: null } : {}) }).eq('id', row.information_request_id!)
    if (kind === 'request') ready = ready.is('sent_at', null)
    const saved = await ready.select('id')
    if (saved.error) throw saved.error
    // Begäran har redan gått. Då får inget nytt mejl läggas i kön. Nästa svep läser läget på nytt.
    if (saved.data?.length !== 1) return row
  }
  const queued = await tenantInsert(row.company_id, 'manual_email_outbox', { company_id: row.company_id, request_id: row.information_request_id, to_email: to, actual_recipient_email: to, from_email: mailbox.fromEmail, reply_to: replyTo,
    subject: mail.subject, body_text: mail.bodyText, body_html: mail.bodyHtml, attachments: [], status: 'queued', provider: 'resend', idempotency_key: key, provider_idempotency_key: key, external_delivery: true, next_attempt_at: now, queued_at: now,
    recipient_resolution: { ...recipient, contact_channel_type: CHANNEL, metering_case_id: row.id, ...(first ? {} : { follow_up_kind: 'reminder' }) } })
  if (queued.error && queued.error.code !== '23505') {
    if (queued.error.code === '23514') return wait(row, 'uppgift_saknas', step, 'Nätägaren för anläggningen är inte kontrollerad. Kontrollera nätägaren, så skickas begäran.')
    throw queued.error
  }
  return updateCase(row, { status: first ? 'pagar' : 'vantar_pa_svar', action_code: null, action_text: null, ...(first ? { supplement_requested_at: null } : {}) })
}

const STOPPED_BEFORE_SENDING = new Set(['metering_case_stopped', 'outbox_guard_rejected', 'grid_owner_contact_missing', 'manual_follow_up_no_longer_waiting'])

/** Nästa steg för ett öppet ärende. Varje steg läser läget på nytt, så en omkörning skickar aldrig dubbelt. */
// Orsakerna sätts av den gemensamma spärren för bolagets första mejl. I båda fallen har mejlet inte lämnats till mejltjänsten.
const FIRST_MAIL_HOLD = 'first_mail_owner_consent_required'
const FIRST_MAIL_STOPS = new Set([FIRST_MAIL_HOLD, 'mail_delivery_unverified'])

/** Har bolaget skickat ett mejl av samma slag efter att det här mejlet skapades? */
async function firstMailSentAfter(row: CaseRow, createdAt: string): Promise<boolean> {
  const { data, error } = await tenantSelect(row.company_id, 'manual_email_outbox', 'id').not('recipient_resolution->>metering_case_id', 'is', null).eq('status', 'sent').gt('sent_at', createdAt).limit(1)
  if (error) throw error
  return Boolean(data?.length)
}

export async function advanceCase(input: CaseRow, now = new Date()): Promise<CaseRow> {
  let row = input
  if (row.status === 'lost') return row
  const block = await meteringMailRpc<string | null>('gridex_metering_mail_block_v1', { p_company_id: row.company_id, p_case_id: row.id })
  if (block === 'varden_finns' && !row.reopened_at) {
    const coverage = await readCoverage(row)
    await closeCaseMail(row, 'completed')
    const note = coverage.edielComplete ? 'Värdena kom från nätägaren på vanligt sätt.' : 'Alla värden finns.'
    await addCaseEvent(row, `klart:${row.updated_at}`, 'klart', note)
    return updateCase(row, { status: 'lost', step: 'klart', resolved_at: now.toISOString(), resolution_note: note, action_code: null, action_text: null })
  }
  if (block === 'begaran_stoppad' && !row.mail_requested_at && !row.reopened_at) {
    await closeCaseMail(row, 'cancelled')
    await addCaseEvent(row, `klart:${row.updated_at}`, 'klart', 'Begäran har stoppats.')
    return updateCase(row, { status: 'lost', step: 'klart', resolved_at: now.toISOString(), resolution_note: 'Begäran har stoppats.', action_code: null, action_text: null })
  }
  row = await readReplies(row)
  if (row.step === 'granska') row = await approveAutomatically(row)
  if (row.status === 'lost') return row
  if (block) {
    await stopQueuedMail(row)
    return BLOCKS[block] && row.step !== 'granska' ? updateCase(row, { status: 'behover_atgard', action_code: block, action_text: BLOCKS[block] }) : row
  }
  if (row.step === 'svar' || row.step === 'granska') { await stopQueuedMail(row); return row }
  if (row.reopened_at && (!row.mail_requested_at || row.mail_requested_at < row.reopened_at)) return row
  if (row.decision !== 'mejla' && !row.mail_requested_at) {
    // Ett hinder som har försvunnit får inte ligga kvar som uppgift.
    const action = row.decision === 'ratta_forst' ? 'ratta_uppgift' : row.decision === 'inget_svar' ? 'foresla_mejl' : 'las_nej'
    return updateCase(row, { status: 'behover_atgard', action_code: action, action_text: ACTIONS[action] })
  }

  const mails = await outboxRows(row)
  const base = `metering-values:${row.id}`
  const requests = mails.filter(mail => !String(mail.idempotency_key).includes(':paminnelse:')), last = requests.at(-1)
  const allReminders = mails.filter(mail => String(mail.idempotency_key).includes(':paminnelse:'))
  // Efter en komplettering börjar påminnelserna om. Bara de som gick efter den senaste begäran räknas.
  const reminders = last ? mails.slice(mails.indexOf(last) + 1).filter(mail => allReminders.includes(mail)) : []
  const next = requests.some(mail => mail.status === 'sent') ? 'supplement' as const : 'request' as const
  if (row.supplement_requested_at) return dispatch(row, next, `${base}:komplettering:${Date.parse(row.supplement_requested_at)}`)
  if (!last) return dispatch(row, 'request', base)
  if (['queued', 'sending', 'blocked_tenant_state'].includes(String(last.status))) {
    if (last.status !== 'sending' && !await meteringMailSendingEnabled(row.company_id)) { await stopQueuedMail(row); return wait(row, 'utskick_avstangt') }
    if (last.status === 'blocked_tenant_state') {
      // Ja:et gäller ett bestämt mejl. Mejl som låg i kön innan det skickades släpps inte, så de görs om.
      if (FIRST_MAIL_STOPS.has(String(last.blocked_reason)) && await firstMailSentAfter(row, String(last.created_at))) {
        return await stopHeldMail(row, String(last.id)) ? dispatch(row, next, `${base}:${requests.length}`) : row
      }
      return wait(row, last.blocked_reason === FIRST_MAIL_HOLD ? 'forsta_mejlet' : 'utskick_pausat')
    }
    return updateCase(row, { status: 'pagar', action_code: null, action_text: null })
  }
  if (last.status === 'delivery_uncertain') return wait(row, 'oklar_leverans', 'mejlat')
  const failed = last.status === 'failed' || ['bounced', 'suppressed', 'complained', 'failed'].includes(String(last.delivery_status))
  if (failed) {
    const retry = STOPPED_BEFORE_SENDING.has(String(last.last_error_code)) || Boolean(row.mail_requested_at && row.mail_requested_at > String(last.updated_at))
    return retry ? dispatch(row, next, `${base}:${requests.length}`) : wait(row, 'leveransfel', 'mejlat')
  }

  const sentAt = text(last.sent_at)
  if (!sentAt) return row
  await addCaseEvent(row, `mejlat:${String(last.id)}`, 'mejlat', 'Begäran skickades till nätägaren via mejl.', sentAt)
  for (const mail of reminders) if (mail.status === 'sent') await addCaseEvent(row, `mejlat:${String(mail.id)}`, 'mejlat', 'En påminnelse skickades till nätägaren.', text(mail.sent_at))
  const today = stockholmDateForInstant(now), due = (days: number) => today >= addBusinessDays(stockholmDateForInstant(sentAt), days)
  if (due(FINAL_DAYS)) {
    if (row.action_code !== 'inget_mejlsvar') {
      await stopQueuedMail(row)
      await createCustomerDataTask({ companyId: row.company_id, customerId: row.customer_id, customerSiteId: row.customer_site_id, meteringPointId: row.metering_point_id, taskType: 'contact_grid_owner', priority: 'high',
        description: 'Nätägaren har inte svarat på våra mejl om mätvärden. Ring nätägaren.', matchDescription: true, requirePersisted: true })
      await addCaseEvent(row, `inget_mejlsvar:${String(last.id)}`, 'mejlat', 'Nätägaren har inte svarat trots påminnelser.')
    }
    return wait(row, 'inget_mejlsvar', 'mejlat')
  }
  const live = reminders.filter(mail => !(mail.status === 'failed' && STOPPED_BEFORE_SENDING.has(String(mail.last_error_code))))
  const wanted = REMINDER_DAYS.filter(due).length
  // En i taget: har körningen stått still skickas inte två påminnelser samma dag.
  const newest = live.at(-1), spaced = !newest || newest.status === 'sent' && today >= addBusinessDays(stockholmDateForInstant(String(newest.sent_at)), 3)
  if (live.length < wanted && spaced) return dispatch({ ...row, step: 'mejlat' }, live.length ? 'last_reminder' : 'reminder', `${base}:paminnelse:${allReminders.length + 1}`)
  return updateCase(row, { status: 'vantar_pa_svar', step: 'mejlat', action_code: null, action_text: null })
}

const postpone = (candidate: Candidate, unreadable: boolean) => meteringMailRpc<number | null>('gridex_metering_mail_defer_v1', { p_company_id: candidate.company_id, p_data_request_id: candidate.request_id,
  p_source_key: candidate.answer_id ? `nej:${candidate.answer_id}` : 'tyst', p_unreadable: unreadable })

/** En begäran som inte gick att behandla väntar och får efter några försök en uppgift, så att den inte tar platsen för andra. */
async function defer(candidate: Candidate, unreadable: boolean): Promise<void> {
  const attempts = await postpone(candidate, unreadable)
  const customerId = text(candidate.request.customer_id)
  if (!customerId || !unreadable && (attempts ?? 0) < 3) return
  await createCustomerDataTask({ companyId: candidate.company_id, customerId, customerSiteId: text(candidate.request.site_id), meteringPointId: text(candidate.request.metering_point_id), taskType: 'grid_owner_review_required', priority: 'high',
    description: unreadable ? 'En begäran om mätvärden saknar en tydlig period. Gör en ny begäran med start- och slutdatum.' : 'En begäran om mätvärden gick inte att följa upp automatiskt. Kontrollera begäran hos kunden.', matchDescription: true, requirePersisted: true })
}

export type MeteringMailSweepResult = { found: number; cases: number; advanced: number; unreadablePeriods: number; errors: string[] }

export async function runMeteringMailSweep(input: { limit?: number; now?: Date } = {}): Promise<MeteringMailSweepResult> {
  const limit = Math.min(Math.max(input.limit ?? 25, 1), 100), now = input.now ?? new Date()
  const result: MeteringMailSweepResult = { found: 0, cases: 0, advanced: 0, unreadablePeriods: 0, errors: [] }
  const candidates = await meteringMailRpc<Candidate[]>('gridex_metering_mail_candidates_v1', { p_limit: limit })
  result.found = candidates.length
  for (const candidate of candidates) {
    try {
      const outcome = await registerCandidate(candidate, now)
      if (outcome === 'case') result.cases += 1
      // Fristen har inte gått ut än. Begäran prövas igen senare och tar inte platsen för andra.
      if (outcome === 'waiting') await postpone(candidate, false)
      if (outcome === 'no_period') { result.unreadablePeriods += 1; await defer(candidate, true) }
    } catch (error) {
      await defer(candidate, false).catch((failed: unknown) => { result.errors.push(`uppskjuten begäran ${candidate.request_id}: ${failed instanceof Error ? failed.message : 'okänt fel'}`) })
      result.errors.push(`begäran ${candidate.request_id}: ${error instanceof Error ? error.message : 'okänt fel'}`) }
  }
  // Äldst kontrollerade först, så att alla bolag och ärenden får sin tur.
  for (const { id, company_id } of await meteringMailRpc<Array<{ id: string; company_id: string }>>('gridex_metering_mail_open_cases_v1', { p_limit: limit * 4 })) {
    try {
      const row = await readCase(company_id, id)
      if (row) { await advanceCase(row, now); result.advanced += 1 }
    } catch (error) { result.errors.push(`ärende ${id}: ${error instanceof Error ? error.message : 'okänt fel'}`) }
    const checked = await tenantUpdate(company_id, 'metering_request_cases', { checked_at: new Date().toISOString() }).eq('id', id)
    if (checked.error) result.errors.push(`ärende ${id}: ${checked.error.message}`)
  }
  try {
    for (const { company_id } of await meteringMailRpc<Array<{ company_id: string }>>('gridex_metering_mail_case_companies_v1', {})) {
      try { await closeLeftoverApprovalTasks(company_id) } catch (error) { result.errors.push(`uppgifter för stoppade mejl ${company_id}: ${error instanceof Error ? error.message : 'okänt fel'}`) }
    }
  } catch (error) { result.errors.push(`uppgifter för stoppade mejl: ${error instanceof Error ? error.message : 'okänt fel'}`) }
  // Även värden som en person har godkänt efter en avvikelse.
  try { await billApprovedMailValues() } catch (error) { result.errors.push(`värden till fakturaunderlaget: ${error instanceof Error ? error.message : 'okänt fel'}`) }
  try { await meteringMailRpc<number>('gridex_metering_mail_close_rejected_files_v1', {}) } catch (error) { result.errors.push(`avvisade filer: ${error instanceof Error ? error.message : 'okänt fel'}`) }
  if (result.errors.length) console.error('[metering-cases] sweep had failures', { count: result.errors.length, first: result.errors.slice(0, 5) })
  return result
}

/** Miljön som begäran faktiskt skickades i. Går den inte att visa räknas begäran som test och inget mejl går. */
async function sentEnvironment(companyId: string, dataRequestId: string): Promise<string | null> {
  const outbound = await tenantSelect(companyId, 'outbound_requests', 'id').eq('source_type', 'grid_owner_data_request').eq('source_id', dataRequestId).limit(50)
  if (outbound.error) throw outbound.error
  const sent = () => tenantSelect(companyId, 'ediel_messages', 'environment').eq('direction', 'outbound').eq('message_code', 'E73')
  const ids = ((outbound.data ?? []) as unknown as Array<{ id: string }>).map(row => row.id), none = Promise.resolve({ data: [], error: null })
  const found = await Promise.all([sent().eq('grid_owner_data_request_id', dataRequestId).limit(50), ids.length ? sent().in('outbound_request_id', ids).limit(50) : none])
  const seen = new Set<string>()
  for (const { data, error } of found) {
    if (error) throw error
    for (const row of (data ?? []) as unknown as Array<{ environment: string }>) seen.add(row.environment)
  }
  return seen.size === 1 ? [...seen][0] : null
}

/** Handläggarens val "Begär via mejl", för ett ärende eller direkt för en begäran. Behörigheten har prövats av anroparen. */
export async function requestMeteringValuesByMail(input: { companyId: string; actorUserId: string; caseId?: string; dataRequestId?: string; supplement?: boolean }): Promise<{ caseId: string; message: string }> {
  if (await meteringMailRpc<boolean>('gridex_metering_mail_internal_drafts_v1', { p_company_id: input.companyId })) throw new Error('metering_mail_internal_drafts')
  let row = input.caseId ? await readCase(input.companyId, input.caseId) : null
  if (!row && input.dataRequestId) {
    const found = await tenantSelect(input.companyId, 'grid_owner_data_requests', '*').eq('id', input.dataRequestId).eq('request_scope', 'meter_values').maybeSingle()
    if (found.error) throw found.error
    if (found.data) {
      const request = record(found.data)
      row = await openCase({ companyId: input.companyId, requestId: input.dataRequestId, request, environment: await sentEnvironment(input.companyId, input.dataRequestId), decision: 'handlaggare', reason: 'En medarbetare valde att begära värdena via mejl.' })
      if (!row) throw new Error('Begäran saknar en tydlig period.')
    }
  }
  if (!row) throw new Error('Ärendet hittades inte.')
  if (row.status === 'lost') throw new Error('Ärendet är löst. Öppna det igen först.')
  const mails = await outboxRows(row)
  if (input.supplement) {
    if (!SUPPLEMENT_ACTIONS.has(String(row.action_code)) || !mails.some(mail => mail.status === 'sent')) throw new Error('metering_mail_supplement_unavailable')
    const at = new Date().toISOString()
    await recordReviewedReply(row, input.actorUserId, at)
    row = await updateCase(row, { supplement_requested_at: at, mail_requested_at: at, mail_requested_by: input.actorUserId, status: 'pagar', step: 'mejlat', action_code: null, action_text: null })
    await addCaseEvent(row, `komplettering:${at}`, 'mejlat', 'En medarbetare bad nätägaren om det som saknas.', at, input.actorUserId)
    row = await advanceCase(row)
    return { caseId: row.id, message: row.action_text ?? 'Begäran om det som saknas är klar att skickas.' }
  }
  const active = mails.find(mail => ['queued', 'sending', 'sent', 'delivery_uncertain', 'blocked_tenant_state'].includes(String(mail.status)) && !['bounced', 'suppressed', 'complained', 'failed'].includes(String(mail.delivery_status)))
  if (active) return { caseId: row.id, message: active.status === 'sent' ? 'Ett mejl är redan skickat för perioden. Inget nytt mejl skickas.' : 'Ett mejl för perioden väntar redan.' }
  const at = new Date().toISOString()
  row = await updateCase(row, { mail_requested_at: at, mail_requested_by: input.actorUserId, step: row.step === 'svar' || row.step === 'granska' || row.step === 'klart' ? 'begart' : row.step })
  await addCaseEvent(row, `valt_mejl:${at}`, row.step, 'En medarbetare valde att begära värdena via mejl.', at, input.actorUserId)
  row = await advanceCase(row)
  return { caseId: row.id, message: row.action_text ?? 'Begäran är klar att skickas till nätägaren.' }
}

