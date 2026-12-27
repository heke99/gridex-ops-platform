// NY.54, R5.20, PROV.A14, B.Q3: vägen från en hållen fils CONTRL-plan till exakt en köad CONTRL.
// Mottagningen köar svaret själv när adressens ägare är entydig (queueHeldFileContrl). Annars
// beslutar en behörig person när felet är rättat (releaseHeldPackagingContrl). Båda föder samma
// skyddade tekniska original utan juridisk part och utan affärseffekt. Därefter gäller den
// befintliga kvittensmotorn, den tekniska rutten och utkorgen med alla deras spärrar.
// Planens egna, granskade bytes köas. Ingenting sänds här: utkorgen sänder som vanligt.
import { createHash } from 'node:crypto'
import { buildAckDraftForSource } from '@/lib/ediel/ack'
import { isInterchangeFile } from '@/lib/ediel/ack/interchangeFile'
import { captureEdielTechnicalSyntaxAckEvidence, readEdielTechnicalSourceEndpoint, recordEdielTechnicalSyntaxDecision } from '@/lib/ediel/ack/technicalSyntaxAuthority'
import { segmentComposite } from '@/lib/ediel/core/edifactTokenizer'
import { INBOUND_SERVICE_CHECK_MODES, withActiveInboundServiceRejections } from '@/lib/ediel/core/inboundServiceChecks'
import { createCanonicalAckMessage } from '@/lib/ediel/core/kernel'
import { parseInterchange, splitInterchangePerMessage } from '@/lib/ediel/core/parsedInterchange'
import { validateEdifactSyntax } from '@/lib/ediel/core/syntaxValidator'
import { getEdielMessageById } from '@/lib/ediel/db'
import { createOutboxItem } from '@/lib/ediel/outbox/createOutboxItem'
import { requiresUtiltsPackagingReview } from '@/lib/ediel/operations/scenarios166'
import { assertEdielTenantActor } from '@/lib/ediel/services/authorization'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { normalizeEdifactMessageCode, parseEdifactPayload } from '@/lib/inbound-mail/edielEmailParser'
import { extractPhysicalEdifactCandidate, readRetainedImapMime } from '@/lib/inbound-mail/edielMailboxPoller.part-1'
import { findInterchangeReferenceReuse, SAME_MAIL_DEADLINE } from '@/lib/inbound-mail/interchangeReferenceReuse'
import { supabaseService } from '@/lib/supabase/service'

const sha256 = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex')
type Row = Record<string, unknown>
const record = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}
const text = (value: unknown): string | null => typeof value === 'string' && value ? value : null

export class HeldPackagingContrlError extends Error {
  constructor(readonly code: string, cause?: unknown) { super(code, { cause }) }
}
const stop = (code: string, cause?: unknown): never => { throw new HeldPackagingContrlError(code, cause) }

export type HeldPackagingContrl = {
  inboundEmailMessageId: string
  environment: 'test' | 'production'
  receivedAt: string | null
  senderEdielId: string
  receiverEdielId: string
  interchangeReference: string | null
  outcome: 'positive' | 'negative'
  rejectingDefectIds: string[]
  planSha256: string
  /** Den köade kvittensen, när beslutet är taget och CONTRL har skapats. */
  queued: { ackMessageId: string; outboxStatus: string | null; decidedAt: string | null } | null
  released: boolean
}

type Rpc = (name: 'ediel_admit_held_file_v1' | 'gridex_release_held_packaging_contrl_v1' | 'gridex_read_held_packaging_originals_v1', args: Row) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
const rpc: Rpc = (name, args) => (supabaseService.rpc as unknown as Rpc).call(supabaseService, name, args)

/** Bara olänkade filer som hålls kan läsas den här vägen. */
async function readHeld(inboundEmailMessageId: string | null, limit: number): Promise<Row[]> {
  const { data, error } = await rpc('gridex_read_held_packaging_originals_v1', { p_inbound_email_message_id: inboundEmailMessageId, p_limit: limit })
  if (error) throw error
  if (!Array.isArray(data)) throw new Error('held_packaging_read_invalid')
  return data as Row[]
}

type RetainedPlan = { row: Row; environment: 'test' | 'production'; plan: Row; planPayload: string; planSha256: string; original: string }

/** Planen och originalet måste vara exakt de bytes som hölls. Allt annat stoppar. */
function readRetainedPlan(row: Row): RetainedPlan {
  const plan = record(row.plan)
  const planPayload = text(plan.rawPayload), planSha256 = text(plan.rawPayloadSha256), sourceSha256 = text(plan.sourceSha256)
  if (row.company_id !== null || plan.status !== 'planned' || plan.sent !== false
    || (row.environment !== 'test' && row.environment !== 'production') || plan.environment !== row.environment
    || !planPayload || !planSha256 || !sourceSha256 || sha256(planPayload) !== planSha256) return stop('packaging_release_plan_changed')
  const mime = readRetainedImapMime(row)
  if (mime.kind === 'unverified') return stop('packaging_release_original_unavailable')
  const projections = [row.raw_edifact_payload, row.body_text, mime.kind === 'verified' ? mime.mime.rawEdifactPayload : null, row.raw_email,
    ...(Array.isArray(row.attachments) ? row.attachments as unknown[] : [])]
  const original = projections.map(value => extractPhysicalEdifactCandidate(text(value))).find(value => value !== null && sha256(value) === sourceSha256)
  const reusedReference = plan.outcome === 'negative' && Array.isArray(plan.rejectingDefectIds) && plan.rejectingDefectIds.includes('A-UNB-DUBBLETT')
  if (!original || !(requiresUtiltsPackagingReview(original) || isInterchangeFile(original) || reusedReference)) return stop('packaging_release_original_unavailable')
  return { row, environment: row.environment, plan, planPayload, planSha256, original }
}

const REFUSALS: ReadonlyArray<readonly [string, string]> = [
  ['packaging_release_plan_changed', 'packaging_release_plan_changed'], ['packaging_release_invalid', 'packaging_release_invalid'],
  ['ediel_technical_ack_current_actor_required', 'packaging_release_forbidden'],
  // Den tekniska mottagaradressen tillhör inget eller flera bolag. Bolaget gissas aldrig.
  ['ediel_technical_intake_birth_required', 'packaging_release_endpoint_not_unique'],
  ['ediel_technical_intake_original_custody_required', 'packaging_release_custody_unproven'],
  ['ediel_technical_intake_physical_original_exists', 'packaging_release_original_already_received'],
]

type Queued = { result: 'queued' | 'already_queued'; ackMessageId: string; companyId: string }

/** Mottagningens eget svar på en hållen fil: planens bytes, från adressens entydiga ägare. Säker att köra om. */
export async function queueHeldFileContrl(input: { inboundEmailMessageId: string; actorUserId: string; checkTime?: () => void }): Promise<Queued> {
  return queueRetainedPlan({ ...input, createdBy: 'inbound_held_file' }, null, args => rpc('ediel_admit_held_file_v1', args))
}

/** Filens första besvarade meddelande avgör dess familj, precis som i databasen. En CONTRL besvaras aldrig. */
export function answeredFileIdentity<T extends { messageFamily: string; messageCode: string | null; rawPayload: string }>(parsed: T): T {
  const first = splitInterchangePerMessage(parseInterchange(parsed.rawPayload)).map(raw => parseEdifactPayload(raw)).find(post => post.messageFamily !== 'CONTRL')
  // Tolkningen skiljer ut en UTILTS-ERR. I UNH är familjen UTILTS.
  return first ? { ...parsed, messageFamily: first.messageFamily === 'UTILTS_ERR' ? 'UTILTS' : first.messageFamily, messageCode: first.messageCode } : parsed
}

/**
 * Köar den hållna planens CONTRL efter en behörig persons beslut. Säker att köra om: samma
 * beslut, samma tekniska original och samma kvittens återanvänds. En redan köad eller sänd
 * kvittens ändras inte.
 */
export async function releaseHeldPackagingContrl(input: {
  inboundEmailMessageId: string; expectedPlanSha256: string; decisionNote: string; actorUserId: string
}): Promise<Queued> {
  return queueRetainedPlan({ ...input, createdBy: 'held_packaging_release' }, input.expectedPlanSha256,
    args => rpc('gridex_release_held_packaging_contrl_v1', { ...args, p_decision_note: input.decisionNote }))
}

async function queueRetainedPlan(input: { inboundEmailMessageId: string; actorUserId: string; createdBy: string; checkTime?: () => void }, expectedPlanSha256: string | null,
  admit: (args: Row) => PromiseLike<{ data: unknown; error: { message?: string } | null }>): Promise<Queued> {
  const { checkTime } = input
  checkTime?.()
  const [held] = await readHeld(input.inboundEmailMessageId, 1)
  if (!held) return stop('packaging_release_plan_changed')
  checkTime?.()
  const retained = readRetainedPlan(held)
  if (expectedPlanSha256 !== null && retained.planSha256 !== expectedPlanSha256) return stop('packaging_release_plan_changed')
  const parsed = answeredFileIdentity(parseEdifactPayload(retained.original))

  // Utfallet prövas om med dagens regler innan något sparas. Avviker det gäller inte beslutet planen.
  const reuse = await findInterchangeReferenceReuse({ inboundEmailMessageId: input.inboundEmailMessageId, environment: retained.environment,
    senderEdielId: parsed.senderEdielId, interchangeReference: parsed.interchangeReference, requireSuccessfulRead: true, allowUnindexedSource: true, checkTime })
    .catch((cause: unknown) => {
      if (cause === SAME_MAIL_DEADLINE) throw cause
      return stop('packaging_release_reuse_unproven', cause)
    })
  checkTime?.()
  const outcome = retained.plan.outcome === 'positive' ? 'positive' : 'negative'
  // TR.37: en positiv plan för ett original med inledande nollor gjordes innan regeln gällde. Den är
  // bolagets svar på det utbytet och står kvar; en nyare plan är redan negativ. Allt annat prövas som i dag.
  const modes = outcome === 'positive' ? { ...INBOUND_SERVICE_CHECK_MODES, 'A-NUM-NOLLOR': 'logg' as const } : INBOUND_SERVICE_CHECK_MODES
  const assess = (message: EdielMessageRow) => withActiveInboundServiceRejections(
    validateEdifactSyntax({ ...message, status: 'received', syntax_check_status: 'not_checked', validation_report: {}, failure_reason: null }), retained.original, modes, reuse)
  const preview = assess({ id: input.inboundEmailMessageId, company_id: null, direction: 'inbound', message_standard: 'edifact', message_family: parsed.messageFamily,
    message_code: parsed.messageCode, environment: retained.environment, raw_payload: retained.original, message_received_at: text(retained.row.received_at) } as unknown as EdielMessageRow)
  if (preview.grammarQualification === 'unavailable' || preview.ok !== (outcome === 'positive')) return stop('packaging_release_outcome_changed')

  checkTime?.()
  const released = await admit({
    p_inbound_email_message_id: input.inboundEmailMessageId, p_expected_plan_sha256: retained.planSha256, p_actor_user_id: input.actorUserId,
    p_parse: { message_family: parsed.messageFamily, message_code: normalizeEdifactMessageCode(parsed.messageFamily, parsed.messageCode),
      interchange_reference: parsed.interchangeReference, transaction_reference: parsed.transactionReference,
      sender_ediel_id: parsed.senderEdielId, sender_sub_address: parsed.senderSubAddress, receiver_ediel_id: parsed.receiverEdielId,
      receiver_sub_address: parsed.receiverSubAddress, application_reference: parsed.applicationReference, parsed_payload: parsed, raw_payload: retained.original },
  })
  if (released.error) return stop(REFUSALS.find(([code]) => released.error?.message?.includes(code))?.[1] ?? 'packaging_release_not_saved', released.error)
  const receipt = record(released.data)
  const sourceId = text(receipt.sourceMessageId), companyId = text(receipt.companyId)
  if (!sourceId || !companyId || receipt.outcome !== outcome) return stop('packaging_release_not_saved')

  // Beslutet är sparat. Avbryts något härifrån fortsätter en omkörning från samma original.
  checkTime?.()
  const source = await getEdielMessageById(sourceId)
  if (!source || source.company_id !== null || source.raw_payload !== retained.original) return stop('packaging_release_source_mismatch')
  checkTime?.()
  const endpoint = await readEdielTechnicalSourceEndpoint(sourceId, { actorUserId: input.actorUserId, phase: 'prepare' })
  if (!endpoint || endpoint.companyId !== companyId
    || endpoint.environment !== retained.environment || endpoint.sourceHash !== sha256(retained.original)) return stop('packaging_release_source_mismatch')
  checkTime?.()
  await assertEdielTenantActor({ companyId, actorUserId: input.actorUserId, permission: 'communication.write' })
  checkTime?.()
  const syntax = assess(source)
  if (syntax.ok !== (outcome === 'positive')) return stop('packaging_release_outcome_changed')
  const execution = { actorUserId: input.actorUserId, phase: 'prepare' } as const
  checkTime?.()
  await recordEdielTechnicalSyntaxDecision({ companyId, sourceMessageId: sourceId, sourceHash: endpoint.sourceHash,
    syntaxDecision: syntax.ok ? 'accepted' : 'rejected', reasonCodes: syntax.issues.filter(issue => issue.severity === 'error').map(issue => issue.code), execution })
  checkTime?.()
  await captureEdielTechnicalSyntaxAckEvidence(companyId, sourceId, execution)

  checkTime?.()
  const envelope = parseInterchange(retained.planPayload)
  const interchangeReference = envelope.unb ? segmentComposite(envelope.unb, 5, envelope.una)[0] : null
  if (!interchangeReference || envelope.messages.length !== 1) return stop('packaging_release_plan_changed')
  const draft = buildAckDraftForSource({ actorUserId: input.actorUserId, sourceMessage: source, ackFamily: 'CONTRL', outcome })
  const generated = { generatedInterchangeReference: interchangeReference, generatedMessageReference: '1' }
  checkTime?.()
  const ack = await createCanonicalAckMessage({ actorUserId: input.actorUserId, sourceMessage: source, ackFamily: 'CONTRL', outcome,
    draft: { ...draft, rawPayload: retained.planPayload, interchangeReference, parsedPayload: { ...draft.parsedPayload, ...generated },
      validationReport: { ...draft.validationReport, ...generated, heldPlanSha256: retained.planSha256 } } })
  if (ack.raw_payload !== retained.planPayload) return stop('packaging_release_ack_conflict')
  checkTime?.()
  const before = await readQueued(companyId, ack.id)
  checkTime?.()
  await createOutboxItem({ actorUserId: input.actorUserId, message: ack, sourceMessageId: sourceId, status: 'queued', queueOnlyIfInserted: true,
    payload: { createdBy: input.createdBy, ackFamily: 'CONTRL', outcome, sourceMessageId: sourceId, inboundEmailMessageId: input.inboundEmailMessageId } })
  return { result: before === null ? 'queued' : 'already_queued', ackMessageId: ack.id, companyId }
}

async function readQueued(companyId: string, ackMessageId: string): Promise<string | null> {
  const { data, error } = await supabaseService.from('ediel_outbox').select('status').eq('company_id', companyId).eq('ediel_message_id', ackMessageId).limit(1)
  if (error) throw error
  return text(((data ?? []) as Row[])[0]?.status)
}

/** De hållna utbytena, för plattformens lista. Meddelandeinnehåll och kunduppgifter lämnas aldrig ut. */
export async function listHeldPackagingContrls(limit = 50): Promise<HeldPackagingContrl[]> {
  return (await readHeld(null, limit)).flatMap((row): HeldPackagingContrl[] => {
    const plan = record(row.plan), release = record(row.release), ack = record(row.ack)
    const planSha256 = text(plan.rawPayloadSha256), ackMessageId = text(ack.id)
    if (plan.status !== 'planned' || !planSha256 || (row.environment !== 'test' && row.environment !== 'production')) return []
    // Kvittensen vänder UNB: planens mottagare är originalets avsändare.
    return [{ inboundEmailMessageId: String(row.id), environment: row.environment, receivedAt: text(row.received_at),
      senderEdielId: String(record(plan.receiver).id ?? ''), receiverEdielId: String(record(plan.sender).id ?? ''), interchangeReference: text(row.interchange_reference),
      outcome: plan.outcome === 'positive' ? 'positive' : 'negative', rejectingDefectIds: Array.isArray(plan.rejectingDefectIds) ? plan.rejectingDefectIds.map(String) : [],
      planSha256, released: Boolean(text(release.source_message_id)),
      queued: ackMessageId ? { ackMessageId, outboxStatus: text(ack.outboxStatus), decidedAt: text(release.decided_at) ?? text(ack.createdAt) } : null }]
  })
}

const FEEDBACK: Readonly<Record<string, string>> = {
  queued: 'Kvittensen är köad. Utkorgen sänder den när alla sändspärrar är godkända.',
  already_queued: 'Kvittensen var redan köad. Ingen ny har skapats.',
  packaging_release_plan_changed: 'Planen eller originalet har ändrats. Läs listan på nytt.',
  packaging_release_invalid: 'Skriv en motivering på minst fem tecken.',
  packaging_release_forbidden: 'Du måste vara aktiv medlem med skrivrätt för kommunikation i bolaget som äger mottagaradressen.',
  packaging_release_endpoint_not_unique: 'Mottagaradressen tillhör inget eller flera bolag. Kvittensen köades inte och bolaget gissas aldrig.',
  packaging_release_custody_unproven: 'Originalets obrutna kedja kunde inte styrkas. Kvittensen köades inte.',
  packaging_release_original_already_received: 'Samma utbyte är redan mottaget som ett annat original. Kontrollera det först.',
  packaging_release_original_unavailable: 'Originalet kunde inte läsas eller verifieras.',
  packaging_release_outcome_changed: 'Dagens regler ger ett annat utfall än planen. Kvittensen köades inte.',
  packaging_release_reuse_unproven: 'Det gick inte att kontrollera om utbytesreferensen redan har använts.',
}
export function heldPackagingFeedback(code: string | null | undefined): string | null {
  if (!code) return null
  return Object.hasOwn(FEEDBACK, code) ? FEEDBACK[code] : 'Kvittensen kunde inte bekräftas som köad. Läs listan innan du försöker igen.'
}
