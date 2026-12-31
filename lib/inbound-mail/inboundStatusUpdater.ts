import { applicationReview } from '@/lib/ediel/lastResort/applicationReview'
import {assignedProdat311Unanswerable,createAssignedProdatHeaderNegativeSource,observeAssignedProdatHeaderNegativeField} from '@/lib/inbound-mail/prodatAssignedHeaderRejectionIntake'
import {PRODAT_MAX_BYTES} from '@/lib/ediel/prodat/prodatLargeMessage'
import { hasProdatSubtypeProblem } from '@/lib/ediel/prodat/prodatSubtypeProblem'
import { classifyCanonicalInboundAck } from '@/lib/ediel/ack/inboundAckOutcome'
import { buildInboundCanonicalIdentity, findInboundDuplicateByCanonicalIdentity } from '@/lib/ediel/core/dedupe'
import { admitUnattributedTechnicalSource, recordInboundReception, requireFirstReception } from '@/lib/ediel/inbound/receptions'
import { assertEdielTenantActor } from '@/lib/ediel/services/authorization'
import { receivedUtiltsHasCanonicalMeteringWriter } from '@/lib/ediel/utilts/inboundBusinessOutcome'
import { stockholmBusinessDate } from '@/lib/ediel/core/executionContext'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { inboundEnvironmentGateReport, type InboundEnvironmentGate } from '@/lib/ediel/inbound/environmentGate'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { supabaseService } from '@/lib/supabase/service'
import { resolveAssignedSupplyBirthProfile } from '@/lib/inbound-mail/assignedSupplyBirthProfile'
import { resolveNormalSwitchBirthProfile } from '@/lib/inbound-mail/normalSwitchBirthProfile'
import { resolveCustomerSourceBirthProfile } from '@/lib/inbound-mail/customerSourceBirthProfile'
import { resolveCustomerSourceFgBirthProfile } from '@/lib/inbound-mail/customerSourceFgBirthProfile'
import { resolveMeterChangeSourceBirthProfile } from '@/lib/inbound-mail/meterChangeSourceBirthProfile'
import { resolveSupplierDataBirthProfile } from '@/lib/inbound-mail/supplierDataBirthProfile'
import { resolveBilateralSwitchBirthProfile } from '@/lib/inbound-mail/bilateralSwitchBirthProfile'
import {captureBilateralSwitchBirthResources,resolveBilateralSwitchBirthResources} from '@/lib/inbound-mail/bilateralSwitchBirthResources'
import { resolveRejectedBilateralSwitchBirthProfile } from '@/lib/inbound-mail/rejectedBilateralSwitchBirthProfile'
import {resolveRejectedZ04HRequiredFieldBirthProfile} from '@/lib/inbound-mail/rejectedZ04HRequiredFieldBirthProfile'
import { closeZ14ReminderOnArrival } from '@/lib/inbound-mail/inboundOverdueMonitor'
import { resolveSupplyEndBirthProfile } from '@/lib/inbound-mail/supplyEndBirthProfile'
import { resolveCancellationBirthProfile } from '@/lib/inbound-mail/cancellationBirthProfile'
import type { ParsedEdifactEnvelope } from '@/lib/inbound-mail/edielEmailParser'
import { normalizeEdifactMessageCode } from '@/lib/inbound-mail/edielEmailParser'
import type { InboundEntityMatch } from '@/lib/inbound-mail/inboundMatcher'
import { uniqueMatchedRow } from '@/lib/inbound-mail/uniqueMatchedRow'
import { createInboundMailTask } from '@/lib/inbound-mail/inboundTaskFactory'
import { tenantResolutionForStorage, type InboundTenantResolution } from '@/lib/ediel/tenant/resolveInboundTenant'
import type { Database } from '@/supabase/database.types'
import { segmentComposite, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { evidenceHash, isEvidenceRecord, isEvidenceUuid } from '@/lib/ediel/utilts/durableSourceDiscovery'
import { parseSourceReceiptInstant } from '@/lib/ediel/utilts/receivedSourceInventory'

/** UTILTS whose actual wire lacks the mandatory BGM segment (parsed code
 * UTILTS_UNKNOWN). Observation only selects the SQL-owned syntax-negative birth;
 * it grants no rule pack, business attribution, APERAK or repair of the wire. */
export function observeMissingBgmSyntaxNegative(parsed: Pick<ParsedEdifactEnvelope, 'messageFamily' | 'messageCode' | 'rawPayload'>): boolean {
  const raw = parsed.rawPayload
  const family = parsed.messageFamily
  if ((family !== 'UTILTS' && family !== 'PRODAT') || parsedMessageCode(parsed as ParsedEdifactEnvelope) !== `${family}_UNKNOWN`) return false
  if (typeof raw !== 'string' || Buffer.byteLength(raw, 'utf8') > PRODAT_MAX_BYTES) return false
  try {
    const { segments, una } = tokenizeEdifact(raw)
    const count = (tag: string) => segments.filter(row => row.tag === tag).length
    if (['UNB', 'UNH', 'UNT', 'UNZ'].some(tag => count(tag) !== 1) || count('BGM') !== 0) return false
    const unh = segments.find(row => row.tag === 'UNH')!
    return segments.indexOf(unh) === 1 && segmentComposite(unh, 2, una)[0] === family
  } catch {
    return false
  }
}

type BirthRpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>

function birthRefusalReason(error: unknown): string | null {
  const message = error && typeof error === 'object' ? (error as { message?: unknown }).message : null
  return typeof message === 'string' ? message.slice(0, 200) : null
}

/** Payload-free DB/runtime error for logs: code + truncated message only.
 * details/hint (and any other field) can carry raw wire bytes and are never logged. */
function safeDbError(error: unknown): { code: string | null; message: string | null } {
  return { code: postgresErrorCode(error), message: birthRefusalReason(error) }
}

/** Structured, payload-free log for a check-constraint (23514) refusal at birth. */
function logInboundBirthCheckRefusal(input: { error: unknown; stage: string; messageFamily: string | null; messageCode: string | null; inboundEmailMessageId: string; interchangeReference: string | null }) {
  if (postgresErrorCode(input.error) !== '23514') return
  console.warn('[inbound-mail] ediel_message_birth_check_refused', {
    code: '23514', reason: birthRefusalReason(input.error), stage: input.stage, messageFamily: input.messageFamily,
    messageCode: input.messageCode, inboundEmailMessageId: input.inboundEmailMessageId, interchangeReference: input.interchangeReference,
  })
}

/** SQL owns retained mail/parse custody, current actor, source UUID and the
 * one-use receipt. Caller fields cannot add a BGM, rule pack or business link. */
export async function createMissingBgmSyntaxNegativeSource(input: { companyId: string; environment: 'test' | 'production'; actorUserId: string
  inboundEmailMessageId: string; parseResultId: string; rawPayload: string; interchangeReference: string | null; messageFamily: 'UTILTS' | 'PRODAT' }): Promise<string> {
  const { companyId, environment, actorUserId, inboundEmailMessageId, parseResultId, rawPayload } = input
  if (!isEvidenceUuid(companyId) || !isEvidenceUuid(actorUserId) || !isEvidenceUuid(inboundEmailMessageId) || !isEvidenceUuid(parseResultId)
    || !['test', 'production'].includes(environment)) throw new Error('ediel_utilts_syntax_negative_scope_required')
  const hash = evidenceHash(rawPayload)
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as BirthRpc
  const { data, error } = await rpc('ediel_create_utilts_syntax_negative_v1', { p_company_id: companyId, p_environment: environment,
    p_actor_user_id: actorUserId, p_inbound_email_message_id: inboundEmailMessageId, p_parse_result_id: parseResultId,
    p_expected_raw_payload: rawPayload, p_expected_payload_hash: hash })
  if (error) {
    logInboundBirthCheckRefusal({ error, stage: 'syntax_negative_birth', messageFamily: input.messageFamily, messageCode: `${input.messageFamily}_UNKNOWN`,
      inboundEmailMessageId, interchangeReference: input.interchangeReference })
    throw error
  }
  if (!isEvidenceRecord(data) || data.version !== 1 || data.disposition !== `${input.messageFamily.toLowerCase()}_syntax_negative` || data.permanentNegative !== true
    || data.authorizesBusinessEffect !== false || data.missingSegment !== 'BGM' || data.companyId !== companyId || data.environment !== environment
    || !isEvidenceUuid(data.sourceMessageId) || data.sourcePayloadHash !== hash || data.inboundEmailMessageId !== inboundEmailMessageId
    || data.parseResultId !== parseResultId || parseSourceReceiptInstant(data.sourceReceivedAt) === null) throw new Error('ediel_utilts_syntax_negative_birth_required')
  return data.sourceMessageId
}

function nowIso(): string {
  return new Date().toISOString()
}

function parsedMessageCode(parsed: ParsedEdifactEnvelope): string {
  return normalizeEdifactMessageCode(parsed.messageFamily, parsed.messageCode)
}

function postgresErrorCode(error: unknown): string | null {
  if (!error || typeof error !== 'object' || !('code' in error)) return null
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' ? code : null
}

function postgresErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  if (!error || typeof error !== 'object') return String(error ?? '')
  const candidate = error as { message?: unknown; details?: unknown; hint?: unknown }
  return [candidate.message, candidate.details, candidate.hint]
    .filter((value): value is string => typeof value === 'string' && value.length > 0)
    .join(' ')
}

function isPostgresUniqueViolation(error: unknown): boolean {
  return postgresErrorCode(error) === '23505'
}

function isUnsafeBatch7aTransactionConflict(error: unknown): boolean {
  return postgresErrorMessage(error).includes('ux_ediel_batch7a_inbound_transaction')
}

async function findExistingInboundEdielMessageByCanonicalIdentity(input: {
  companyId: string; environment: 'test' | 'production'; inboundEmailMessageId?: string | null; parsed: ParsedEdifactEnvelope; oneOfSeveral?: boolean
}): Promise<EdielMessageRow | null> {
  if (input.inboundEmailMessageId) {
    let query=supabaseService.from('ediel_messages').select('*').eq('company_id',input.companyId).eq('direction','inbound').eq('environment',input.environment).eq('inbound_email_message_id',input.inboundEmailMessageId)
    query=input.parsed.receiverEdielId?query.eq('receiver_ediel_id',input.parsed.receiverEdielId):query.is('receiver_ediel_id',null)
    query=input.parsed.applicationReference?query.eq('application_reference',input.parsed.applicationReference):query.is('application_reference',null)
    // Steg 8: one original per UNH; a mail may hold several, told apart by UNH/0062.
    query=input.parsed.transactionReference?query.eq('transaction_reference',input.parsed.transactionReference):query.is('transaction_reference',null)
    const {data,error}=await query.limit(2)
    if(error)throw error
    if((data??[]).length>1)throw new Error('ediel_inbound_duplicate_identity_ambiguous')
    if(data?.[0])return data[0] as EdielMessageRow
  }
  return findInboundDuplicateByCanonicalIdentity(buildInboundCanonicalIdentity({companyId:input.companyId,environment:input.environment,senderEdielId:input.parsed.senderEdielId,receiverEdielId:input.parsed.receiverEdielId,applicationReference:input.parsed.applicationReference,interchangeReference:input.parsed.interchangeReference,transactionReference:input.parsed.transactionReference,externalReference:input.parsed.bgmReference}),...(input.oneOfSeveral?[{oneOfSeveral:true}]:[]))
}
function assertSameInboundSource(row:EdielMessageRow,input:{companyId:string;environment:'test'|'production';parsed:ParsedEdifactEnvelope}):void {
  if(row.company_id!==input.companyId||row.environment!==input.environment||row.direction!=='inbound'||row.message_standard!=='edifact'
    ||row.message_family!==input.parsed.messageFamily||row.message_code!==parsedMessageCode(input.parsed)||row.raw_payload!==input.parsed.rawPayload
    ||(row.receiver_ediel_id??null)!==(input.parsed.receiverEdielId??null)||(row.application_reference??null)!==(input.parsed.applicationReference??null))throw new Error('canonical_inbound_duplicate_scope_or_original_conflict')
}

function isNegativeContrL(parsed: ParsedEdifactEnvelope): boolean {
  return parsed.messageFamily === 'CONTRL' && parsed.segments.some((segment) => /(^|\+)UCI\+[^']*\+7(\+|$)/.test(segment))
}

function isNegativeAperak(parsed: ParsedEdifactEnvelope): boolean {
  return parsed.messageFamily === 'APERAK' && classifyCanonicalInboundAck(parsed).outcome === 'negative'
}

function isPositiveAperak(parsed: ParsedEdifactEnvelope): boolean {
  return parsed.messageFamily === 'APERAK' && classifyCanonicalInboundAck(parsed).outcome === 'positive'
}

function isInvalidAperak(parsed: ParsedEdifactEnvelope): boolean {
  return parsed.messageFamily === 'APERAK' && classifyCanonicalInboundAck(parsed).outcome === 'invalid'
}

function eventMessageForParsed(parsed: ParsedEdifactEnvelope): string {
  if (parsed.messageFamily === 'CONTRL') return isNegativeContrL(parsed) ? 'Negativ CONTRL mottagen.' : 'Positiv CONTRL mottagen.'
  if (parsed.messageFamily === 'APERAK') return isInvalidAperak(parsed) ? 'Ogiltig APERAK mottagen.' : isNegativeAperak(parsed) ? 'Negativ APERAK mottagen.' : 'Positiv APERAK mottagen.'
  if (parsed.messageFamily === 'UTILTS_ERR') return 'UTILTS_ERR mottagen.'
  if (parsed.messageFamily === 'PRODAT') return `PRODAT ${parsed.messageCode ?? ''} mottagen.`.trim()
  if (parsed.messageFamily === 'UTILTS') return `UTILTS ${parsed.messageCode ?? ''} mottagen.`.trim()
  return 'Inkommande Ediel-meddelande mottaget.'
}

function statusForInboundEdielMessage(parsed: ParsedEdifactEnvelope): string {
  if (isNegativeContrL(parsed) || isNegativeAperak(parsed) || isInvalidAperak(parsed) || parsed.messageFamily === 'UTILTS_ERR') return 'failed'
  return 'received'
}

function ackColumnsForParsed(parsed: ParsedEdifactEnvelope): Record<string, unknown> {
  if (parsed.messageFamily === 'CONTRL') {
    return {
      contrl_status: isNegativeContrL(parsed) ? 'rejected' : 'accepted',
      syntax_check_status: isNegativeContrL(parsed) ? 'failed' : 'ok',
      ack_outcome: isNegativeContrL(parsed) ? 'negative' : 'positive',
      failed_at: isNegativeContrL(parsed) ? nowIso() : null,
      acknowledged_at: isNegativeContrL(parsed) ? null : nowIso(),
      failure_reason: isNegativeContrL(parsed) ? 'Negativ CONTRL mottagen via inbound mail engine.' : null,
    }
  }

  if (parsed.messageFamily === 'APERAK') {
    const classification = classifyCanonicalInboundAck(parsed)
    const positive = classification.outcome === 'positive'
    return {
      aperak_status: positive ? 'accepted' : 'rejected',
      // En ogiltig APERAK är inte bedömd: 'failed' skulle läsas som ett avslag.
      functional_check_status: classification.outcome === 'invalid' ? 'not_checked' : positive ? 'ok' : 'failed',
      ack_outcome: classification.outcome === 'invalid' ? null : classification.outcome,
      failed_at: positive ? null : nowIso(),
      acknowledged_at: positive ? nowIso() : null,
      failure_reason: classification.outcome === 'invalid' ? classification.reason : positive ? null : 'Negativ APERAK mottagen via inbound mail engine.',
    }
  }

  if (parsed.messageFamily === 'UTILTS_ERR') {
    return {
      utilts_err_status: 'received',
      functional_check_status: 'failed',
      ack_outcome: 'negative',
      failed_at: nowIso(),
      failure_reason: 'UTILTS_ERR mottagen via inbound mail engine.',
    }
  }

  return {}
}

function payloadForInbound(input: {
  parsed: ParsedEdifactEnvelope
  outboundMatch?: InboundEntityMatch | null
  meteringPointMatch?: InboundEntityMatch | null
  inboundEmailMessageId?: string | null
  parseResultId?: string | null
}): Record<string, unknown> {
  return {
    inboundEmailMessageId: input.inboundEmailMessageId ?? null,
    parseResultId: input.parseResultId ?? null,
    inboundFamily: input.parsed.messageFamily,
    inboundCode: parsedMessageCode(input.parsed),
    interchangeReference: input.parsed.interchangeReference,
    transactionReference: input.parsed.transactionReference,
    bgmReference: input.parsed.bgmReference,
    references: input.parsed.references,
    parties: input.parsed.parties,
    dates: input.parsed.dates,
    quantities: input.parsed.quantities,
    errorCodes: input.parsed.errorCodes,
    freeText: input.parsed.freeText,
    outboundMatch: input.outboundMatch ?? null,
    meteringPointMatch: input.meteringPointMatch ?? null,
  }
}

function tenantResolutionStatus(status: 'unassigned' | 'ambiguous'): 'tenant_unresolved' | 'tenant_ambiguous' {
  return status === 'ambiguous' ? 'tenant_ambiguous' : 'tenant_unresolved'
}

function tenantResolutionPayload(resolution?: InboundTenantResolution | null): Record<string, unknown> | null {
  return resolution ? tenantResolutionForStorage(resolution) : null
}

function mergeTenantResolutionIntoPayload(
  payload: Record<string, unknown>,
  resolution?: InboundTenantResolution | null,
): Record<string, unknown> {
  const stored = tenantResolutionPayload(resolution)
  return stored ? { ...payload, tenantResolution: stored } : payload
}

function matchedOutboundRow(match: InboundEntityMatch): Record<string, unknown> {
  return uniqueMatchedRow(match)
}

function matchedContext(input: { outboundMatch: InboundEntityMatch; meteringPointMatch: InboundEntityMatch }) {
  const outbound = matchedOutboundRow(input.outboundMatch)
  const metering = uniqueMatchedRow(input.meteringPointMatch)
  return {
    customerId: typeof outbound.customer_id === 'string' ? outbound.customer_id : typeof metering.customer_id === 'string' ? metering.customer_id : null,
    siteId: typeof outbound.site_id === 'string' ? outbound.site_id : typeof metering.site_id === 'string' ? metering.site_id : null,
    meteringPointId: typeof outbound.metering_point_id === 'string' ? outbound.metering_point_id : input.meteringPointMatch.status === 'matched' ? input.meteringPointMatch.entityId : null,
    gridOwnerId: typeof outbound.grid_owner_id === 'string' ? outbound.grid_owner_id : typeof metering.grid_owner_id === 'string' ? metering.grid_owner_id : null,
  }
}

async function updateInboundEmailStatusOnly(input: {
  inboundEmailMessageId?: string | null
  status: string
  matchStatus?: string | null
  errorMessage?: string | null
}) {
  if (!input.inboundEmailMessageId) return
  await supabaseService.from('inbound_email_messages').update({
    processing_status: input.status,
    match_status: input.matchStatus ?? undefined,
    error_message: input.errorMessage ?? null,
    updated_at: nowIso(),
  }).eq('id', input.inboundEmailMessageId)
}

export async function updateInboundEmailProcessingStatus(input: {
  inboundEmailMessageId: string
  companyId?: string | null
  status: string
  matchStatus?: string | null
  errorMessage?: string | null
  matchPayload?: Record<string, unknown>
}): Promise<void> {
  const { error } = await supabaseService
    .from('inbound_email_messages')
    .update({
      company_id: input.companyId ?? null,
      processing_status: input.status,
      match_status: input.matchStatus ?? undefined,
      error_message: input.errorMessage ?? null,
      match_payload: input.matchPayload ?? {},
      updated_at: nowIso(),
    })
    .eq('id', input.inboundEmailMessageId)

  if (error) throw error
}

export async function createParseResult(input: {
  firstId?: string
  inboundEmailMessageId: string
  companyId?: string | null
  parsed: ParsedEdifactEnvelope
  tenantResolution?: InboundTenantResolution | null
  recoveredSmime?: boolean
  /** Ombud-level envelope/service checks and the planned CONTRL (steg 8). */
  interchangeService?: Record<string, unknown> | null
}): Promise<string> {
  const { data, error } = await supabaseService
    .from('inbound_ediel_parse_results')
    .insert({
      ...(input.firstId ? { id: input.firstId } : {}),
      company_id: input.companyId ?? null,
      inbound_email_message_id: input.inboundEmailMessageId,
      message_family: input.parsed.messageFamily,
      message_code: parsedMessageCode(input.parsed),
      interchange_reference: input.parsed.interchangeReference,
      transaction_reference: input.parsed.transactionReference,
      sender_ediel_id: input.parsed.senderEdielId,
      sender_sub_address: input.parsed.senderSubAddress,
      receiver_ediel_id: input.parsed.receiverEdielId,
      receiver_sub_address: input.parsed.receiverSubAddress,
      application_reference: input.parsed.applicationReference,
      parse_status: 'parsed',
      parsed_payload: input.recoveredSmime ? { retainedSmimeRecovery: true }
        : mergeTenantResolutionIntoPayload(input.parsed as unknown as Record<string, unknown>, input.tenantResolution),
      validation_report: mergeTenantResolutionIntoPayload({ status: 'parsed_by_batch_7a1_engine',
        ...(input.interchangeService ? { interchangeService: input.interchangeService } : {}) }, input.tenantResolution),
      raw_payload: input.recoveredSmime ? null : input.parsed.rawPayload,
    })
    .select('id')
    .single()

  if (error) throw error
  return (data as { id: string }).id
}

// SQL compares the original and the physical receipt at PostgreSQL precision.
// Preserve the established millisecond format when no finer precision exists.
function physicalReceiptUtc(value: string): string {
  const micros = parseSourceReceiptInstant(value)
  if (micros === null) throw new Error('ediel_actual_inbound_receipt_clock_required')
  const instant = new Date(value)
  const remainder = micros - BigInt(instant.getTime()) * BigInt(1000)
  const utc = instant.toISOString()
  return remainder === BigInt(0) ? utc : utc.slice(0, -1) + String(remainder).padStart(3, '0') + 'Z'
}

type DuplicateReception = Readonly<{ receivedAt: string | null; verifiedOrder: boolean }>

type InboundEdielMessageInput = {
  duplicateReception?: DuplicateReception
  /** NY.54: filen hade flera meddelanden. Ett annat meddelande i samma fil är aldrig en tidigare mottagning av detta. */
  oneOfSeveral?: boolean
  companyId: string
  actorUserId?: string | null
  environment?: string | null
  inboundEmailMessageId: string
  parseResultId?: string | null
  parsed: ParsedEdifactEnvelope
  outboundMatch?: InboundEntityMatch | null
  meteringPointMatch?: InboundEntityMatch | null
  tenantResolution?: InboundTenantResolution | null
  /** S1 environment gate: stored on the original, suppresses S2 business effects. */
  inboundEnvironmentGate?: InboundEnvironmentGate | null
}

export async function createInboundEdielMessage(input: InboundEdielMessageInput): Promise<string | null> {
  return persistInboundEdielMessage(input, true)
}

async function persistInboundEdielMessage(input: InboundEdielMessageInput, answerHeader: boolean): Promise<string | null> {
  const actorUserId = input.actorUserId
  const parseResultId = actorUserId ? input.parseResultId : undefined
  if (!actorUserId || !parseResultId) throw new Error('ediel_real_reception_actor_and_parse_required')
  const companyId = input.companyId
  // Pin scalar scope before any await without reading optional source/match
  // inputs early. A denied actor still outranks a malformed scalar getter.
  let sourcePrincipal:
    | { ok: true; inboundEmailMessageId: string; environment: typeof input.environment }
    | { ok: false; error: unknown }
  try {
    sourcePrincipal = { ok: true, inboundEmailMessageId: input.inboundEmailMessageId, environment: input.environment }
  } catch (error) {
    sourcePrincipal = { ok: false, error }
  }
  await assertEdielTenantActor({ companyId, actorUserId, permission: 'communication.write' })
  if (!sourcePrincipal.ok) throw sourcePrincipal.error
  const { inboundEmailMessageId, environment } = sourcePrincipal
  const duplicate = input.duplicateReception
  if(answerHeader && duplicate === undefined && input.parsed.messageFamily==='PRODAT'&&observeAssignedProdatHeaderNegativeField(input.parsed.rawPayload)){
    if(environment!=='test'&&environment!=='production')throw new Error('ediel_inbound_duplicate_scope_required')
    try{
      return await createAssignedProdatHeaderNegativeSource({companyId,actorUserId,environment,inboundEmailMessageId,
        parseResultId,rawPayload:input.parsed.rawPayload})
    }catch(error){
      if(!assignedProdat311Unanswerable(input.parsed.rawPayload,error))throw error
      const edielMessageId=await persistInboundEdielMessage(input,false)
      if(edielMessageId)await createInboundMailTask({companyId,taskType:'ediel_prodat_311_unanswered',
        title:'Fält 311 är fel eller saknas i en mottagen PRODAT',
        description:'Rätt kod kan inte styrkas, för att bolaget saknar rollen som meddelandet är till för eller för att anvisningen för dagen saknas. Inget svar har skapats. Kontrollera bolagets roll och svara avsändaren.',
        metadata:{edielMessageId,inboundEmailMessageId,parseResultId},actorUserId})
      return edielMessageId
    }
  }
  if(observeMissingBgmSyntaxNegative(input.parsed)){
    if(environment!=='test'&&environment!=='production')throw new Error('ediel_inbound_duplicate_scope_required')
    return createMissingBgmSyntaxNegativeSource({companyId,actorUserId,environment,inboundEmailMessageId,
      parseResultId,rawPayload:input.parsed.rawPayload,interchangeReference:input.parsed.interchangeReference??null,
      messageFamily:input.parsed.messageFamily==='PRODAT'?'PRODAT':'UTILTS'})
  }
  const matchedOutboundRequestId =
    input.outboundMatch?.status === 'matched' && input.outboundMatch.entityType === 'outbound_request'
      ? input.outboundMatch.entityId
      : typeof uniqueMatchedRow(input.outboundMatch).outbound_request_id === 'string'
        ? uniqueMatchedRow(input.outboundMatch).outbound_request_id as string
        : null
  const matchedOutboundEdielMessageId =
    input.outboundMatch?.status === 'matched' && input.outboundMatch.entityType === 'ediel_message'
      ? input.outboundMatch.entityId
      : null
  const matchedMeteringPointId = input.meteringPointMatch?.status === 'matched' ? input.meteringPointMatch.entityId : null
  const matchedOutbound = uniqueMatchedRow(input.outboundMatch)
  const matchedMetering = uniqueMatchedRow(input.meteringPointMatch)

  const payload = payloadForInbound({
    parsed: input.parsed,
    outboundMatch: input.outboundMatch,
    meteringPointMatch: input.meteringPointMatch,
    inboundEmailMessageId: inboundEmailMessageId,
    parseResultId: parseResultId ?? null,
  })

  const normalizedEnvironment =
    environment === 'test' || environment === 'production' ? environment : null
  if(!normalizedEnvironment)throw new Error('ediel_inbound_duplicate_scope_required')
  const matchedOperationId =
    typeof matchedOutbound.operation_id === 'string' ? matchedOutbound.operation_id : null

  // The immutable reception owner reads this text selector from the original.
  // Bind it at birth to the same retained mail as the public UUID link.
  const receptionBirth: Pick<Database['public']['Tables']['ediel_messages']['Insert'], 'inbound_email_message_id' | 'mailbox_message_id'> = {
    inbound_email_message_id: inboundEmailMessageId,
    mailbox_message_id: inboundEmailMessageId,
  }
  const insertPayload = {
    company_id: companyId,
    environment: normalizedEnvironment,
    operation_id: matchedOperationId,
    direction: 'inbound',
    message_standard: 'edifact',
    message_family: input.parsed.messageFamily,
    message_code: parsedMessageCode(input.parsed),
    status: statusForInboundEdielMessage(input.parsed),
    sender_ediel_id: input.parsed.senderEdielId,
    sender_sub_address: input.parsed.senderSubAddress,
    receiver_ediel_id: input.parsed.receiverEdielId,
    receiver_sub_address: input.parsed.receiverSubAddress,
    parsed_unb_sender_ediel_id: input.parsed.senderEdielId,
    parsed_unb_receiver_ediel_id: input.parsed.receiverEdielId,
    resolved_company_id: companyId,
    interchange_reference: input.parsed.interchangeReference,
    transaction_reference: input.parsed.transactionReference,
    application_reference: input.parsed.applicationReference,
    external_reference: input.parsed.bgmReference,
    raw_payload: input.parsed.rawPayload,
    parsed_payload: mergeTenantResolutionIntoPayload(input.parsed as unknown as Record<string, unknown>, input.tenantResolution),
    validation_report: mergeTenantResolutionIntoPayload({ status: 'parsed_by_batch_7a1_inbound_mail_engine',
      ...inboundEnvironmentGateReport(input.inboundEnvironmentGate) }, input.tenantResolution),
    tenant_resolution_status: 'tenant_resolved',
    business_match_status:
      input.outboundMatch?.status === 'matched'
        ? 'matched'
        : input.meteringPointMatch?.status === 'matched'
          ? 'partially_matched'
          : 'business_unresolved',
    processing_status: input.outboundMatch?.status === 'matched' ? statusForInboundEdielMessage(input.parsed) : 'manual_review',
    ...receptionBirth,
    related_message_id: matchedOutboundEdielMessageId,
    outbound_request_id: matchedOutboundRequestId,
    metering_point_id: matchedMeteringPointId,
    customer_id: typeof matchedOutbound.customer_id === 'string'
      ? matchedOutbound.customer_id
      : typeof matchedMetering.customer_id === 'string'
        ? matchedMetering.customer_id
        : null,
    site_id: typeof matchedOutbound.site_id === 'string'
      ? matchedOutbound.site_id
      : typeof matchedMetering.site_id === 'string'
        ? matchedMetering.site_id
        : null,
    grid_owner_id: typeof matchedOutbound.grid_owner_id === 'string'
      ? matchedOutbound.grid_owner_id
      : typeof matchedMetering.grid_owner_id === 'string'
        ? matchedMetering.grid_owner_id
        : null,
    message_received_at: nowIso(),
    parsed_at: nowIso(),
    ...ackColumnsForParsed(input.parsed),
  }

  // Capture only scalar reference candidates before any subsequent source
  // awaits. Replay and non-H paths do not consume a failed optional snapshot.
  let bilateralResources: {ok:true;candidate:ReturnType<typeof captureBilateralSwitchBirthResources>} | {ok:false;error:unknown}
  try {
    bilateralResources={ok:true,candidate:input.parsed.messageFamily==='PRODAT'&&insertPayload.message_code==='Z04'&&insertPayload.metering_point_id===null
      ?captureBilateralSwitchBirthResources({companyId,outboundMatch:input.outboundMatch,meteringPointMatch:input.meteringPointMatch}):null}
  } catch(error) {bilateralResources={ok:false,error}}
  const observe=async(messageId:string)=>{
    const r=await recordInboundReception({companyId:companyId,messageId,actorUserId:actorUserId,inboundEmailMessageId:inboundEmailMessageId,parseResultId:parseResultId})
    requireFirstReception(r)
  }
  const existing = await findExistingInboundEdielMessageByCanonicalIdentity({companyId:companyId,environment:normalizedEnvironment,inboundEmailMessageId:inboundEmailMessageId,parsed:input.parsed,oneOfSeveral:input.oneOfSeveral})
  if (duplicate !== undefined) {
    // A held technical original may have no legal company. Only proven IMAP
    // order supports waiting for an earlier business original. Never insert a copy.
    if (!existing && !duplicate.verifiedOrder) return null
    const at = parseSourceReceiptInstant(duplicate.receivedAt)
    const original = parseSourceReceiptInstant(existing?.message_received_at)
    if (!existing || !existing.mailbox_message_id || existing.mailbox_message_id === inboundEmailMessageId ||
        existing.inbound_email_message_id !== existing.mailbox_message_id || existing.company_id !== companyId ||
        existing.environment !== normalizedEnvironment || original === null || at === null || original >= at) {
      throw new Error('inbound_duplicate_original_pending')
    }
  }
  if(existing){
    await observe(existing.id)
    assertSameInboundSource(existing,{companyId:companyId,environment:normalizedEnvironment,parsed:input.parsed})
    return existing.id
  }
  const {data:mailSource,error:mailSourceError}=await supabaseService.from('inbound_email_messages').select('id,company_id,environment,received_at').eq('id',inboundEmailMessageId).maybeSingle()
  if(mailSourceError)throw mailSourceError
  if(!mailSource||mailSource.id!==inboundEmailMessageId||(mailSource.company_id!==null&&mailSource.company_id!==companyId)||(mailSource.environment!==null&&mailSource.environment!==normalizedEnvironment)||typeof mailSource.received_at!=='string')throw new Error('ediel_actual_inbound_receipt_clock_required')
  insertPayload.message_received_at=physicalReceiptUtc(mailSource.received_at)
  if (input.parsed.messageFamily === 'PRODAT' && insertPayload.message_code === 'Z02') {
    const birthProfile = await resolveSupplierDataBirthProfile({ rawPayload: insertPayload.raw_payload, receivedAt: mailSource.received_at })
    if (birthProfile) Object.assign(insertPayload, birthProfile)
  }
  if (input.parsed.messageFamily === 'PRODAT' && insertPayload.message_code === 'Z04') {
    const ordinaryProfile = await resolveAssignedSupplyBirthProfile({ rawPayload: insertPayload.raw_payload, receivedAt: mailSource.received_at })
      ?? await resolveNormalSwitchBirthProfile({ rawPayload: insertPayload.raw_payload, receivedAt: mailSource.received_at })
    const bilateralProfile = ordinaryProfile===null
      ?await resolveBilateralSwitchBirthProfile({rawPayload:insertPayload.raw_payload,receivedAt:mailSource.received_at}):null
    const birthProfile = ordinaryProfile??bilateralProfile
      ?? await resolveRejectedBilateralSwitchBirthProfile({ rawPayload: insertPayload.raw_payload, receivedAt: mailSource.received_at })
      ?? await resolveRejectedZ04HRequiredFieldBirthProfile({rawPayload:insertPayload.raw_payload,receivedAt:mailSource.received_at})
    if (birthProfile) Object.assign(insertPayload, birthProfile)
    if(bilateralProfile&&insertPayload.metering_point_id===null){
      if(!bilateralResources.ok)throw bilateralResources.error
      const candidate=bilateralResources.candidate
      if(candidate&&candidate.requestId===insertPayload.outbound_request_id&&candidate.customerId===insertPayload.customer_id&&candidate.siteId===insertPayload.site_id){
        const resources=await resolveBilateralSwitchBirthResources({candidate,rawPayload:insertPayload.raw_payload,environment:normalizedEnvironment})
        if(resources)insertPayload.metering_point_id=resources.pointId
      }
    }
  }
  if (input.parsed.messageFamily === 'PRODAT' && insertPayload.message_code === 'Z05') {
    const ordinary = await resolveSupplyEndBirthProfile({ rawPayload: insertPayload.raw_payload, receivedAt: mailSource.received_at })
    const birthProfile = ordinary === null
      ? await resolveSupplyEndBirthProfile({ rawPayload: insertPayload.raw_payload, receivedAt: mailSource.received_at, purpose: 'rejected_identity' })
      : ordinary
    if (birthProfile) Object.assign(insertPayload, birthProfile)
  }
  if (input.parsed.messageFamily === 'PRODAT' && (insertPayload.message_code === 'Z04' || insertPayload.message_code === 'Z05' || insertPayload.message_code === 'Z15')) {
    const birthProfile = await resolveCancellationBirthProfile({ rawPayload: insertPayload.raw_payload, receivedAt: mailSource.received_at, messageCode: insertPayload.message_code })
    if (birthProfile) Object.assign(insertPayload, birthProfile)
  }
  if (input.parsed.messageFamily === 'PRODAT' && insertPayload.message_code === 'Z06') {
    const birthProfile = await resolveCustomerSourceBirthProfile({ rawPayload: insertPayload.raw_payload, receivedAt: mailSource.received_at })
      ?? await resolveCustomerSourceFgBirthProfile({ rawPayload: insertPayload.raw_payload, receivedAt: mailSource.received_at })
    if (birthProfile) Object.assign(insertPayload, birthProfile)
  }
  if (insertPayload.message_family === 'PRODAT' && insertPayload.message_code === 'Z10') {
    const birthProfile = await resolveMeterChangeSourceBirthProfile({ rawPayload: insertPayload.raw_payload, receivedAt: mailSource.received_at,
      applicationReference: insertPayload.application_reference, environment: insertPayload.environment })
    if (birthProfile) Object.assign(insertPayload, birthProfile)
  }
  if (input.parsed.messageFamily === 'PRODAT' && (insertPayload.message_code === 'Z14' || insertPayload.message_code === 'Z15')) {
    const { resolvePermissionReportingBirthProfile } = await import('@/lib/inbound-mail/permissionReportingBirthProfile')
    const birthProfile = await resolvePermissionReportingBirthProfile({ rawPayload: insertPayload.raw_payload, receivedAt: mailSource.received_at })
    if (birthProfile) Object.assign(insertPayload, birthProfile)
  }
  // Last: an original that the ordinary rules will reject, with a subtype no selector above accepted. Z10 has one profile.
  if (insertPayload.message_family === 'PRODAT' && (insertPayload.message_code !== 'Z10' || hasProdatSubtypeProblem(insertPayload.raw_payload))
    && !('canonical_rule_pack_id' in insertPayload)) {
    const { resolveRejectedOriginalBirthProfile } = await import('@/lib/inbound-mail/rejectedOriginalBirthProfile')
    const birthProfile = await resolveRejectedOriginalBirthProfile({ rawPayload: insertPayload.raw_payload, receivedAt: mailSource.received_at })
    if (birthProfile) Object.assign(insertPayload, birthProfile)
  }
  const result=await supabaseService.from('ediel_messages').insert(insertPayload).select('id').maybeSingle()

  if (result.error) {
    if (input.parsed.messageFamily === 'UTILTS' && result.error.code === 'P0U01') {
      throw new Error('INBOUND_UTILTS_SOURCE_CONFLICT', { cause: result.error })
    }
    if (
      input.parsed.messageFamily === 'PRODAT' &&
      result.error.code === '23514' &&
      [
        'immutable_ediel_payload_cannot_change',
        'immutable_ediel_received_context_cannot_change',
        'immutable_ediel_receipt_time_cannot_change',
        'received_ediel_context_cannot_be_backfilled',
      ].includes(result.error.message)
    ) {
      throw new Error('INBOUND_PRODAT_SOURCE_CONFLICT', { cause: result.error })
    }
    if (isPostgresUniqueViolation(result.error)) {
      const existingAfterConflict = await findExistingInboundEdielMessageByCanonicalIdentity({
        companyId: companyId,
        environment: normalizedEnvironment,
        inboundEmailMessageId: inboundEmailMessageId,
        parsed: input.parsed,
        oneOfSeveral: input.oneOfSeveral,
      })

      if (existingAfterConflict) {
        await observe(existingAfterConflict.id)
        assertSameInboundSource(existingAfterConflict,{companyId:companyId,environment:normalizedEnvironment,parsed:input.parsed})
        console.info('[inbound-mail] Inbound ediel_message fanns redan, återanvänder befintlig rad efter unique conflict.', {
          existingAfterConflict:existingAfterConflict.id,
          inboundEmailMessageId: inboundEmailMessageId,
          interchangeReference: input.parsed.interchangeReference,
        })
        return existingAfterConflict.id
      }

      if (isUnsafeBatch7aTransactionConflict(result.error)) {
        console.warn(
          '[inbound-mail] Inbound ediel_message blockerades av gammalt för grovt Batch 7A transaction-unique-index. Kör migration 20260604113000_fix_ediel_inbound_transaction_dedupe.sql och synka igen.',
          safeDbError(result.error),
        )
        return null
      }
    }

    logInboundBirthCheckRefusal({ error: result.error, stage: 'ediel_message_insert', messageFamily: input.parsed.messageFamily ?? null,
      messageCode: insertPayload.message_code ?? null, inboundEmailMessageId, interchangeReference: input.parsed.interchangeReference ?? null })
    // Payload-free: details/hint can carry the raw wire, so only code+message.
    if (postgresErrorCode(result.error) !== '23514') console.warn('[inbound-mail] Kunde inte skapa/uppdatera inbound ediel_message', {
      ...safeDbError(result.error), inboundEmailMessageId,
    })
    return null
  }

  const edielMessageId = (result.data as { id?: string } | null)?.id ?? null

  if (edielMessageId) {
    await observe(edielMessageId)
    await supabaseService.from('ediel_message_events').insert({
      company_id: companyId,
      ediel_message_id: edielMessageId,
      event_type: 'inbound_mail_processed',
      event_status: isNegativeContrL(input.parsed) || isNegativeAperak(input.parsed) || isInvalidAperak(input.parsed) || input.parsed.messageFamily === 'UTILTS_ERR' ? 'warning' : 'info',
      message: eventMessageForParsed(input.parsed),
      payload,
    })
  }

  return edielMessageId
}

export async function createUnresolvedInboundEdielMessage(input: {
  companyId?: string | null
  actorUserId?: string | null
  inboundEmailMessageId: string
  parseResultId?: string | null
  parsed: ParsedEdifactEnvelope
  tenantStatus: 'unassigned' | 'ambiguous'
  reasons: string[]
  candidates: string[]
  environment?: string | null
  tenantResolution?: InboundTenantResolution | null
}): Promise<string | null> {
  const payload = payloadForInbound({
    parsed: input.parsed,
    inboundEmailMessageId: input.inboundEmailMessageId,
    parseResultId: input.parseResultId ?? null,
  })
  const resolutionStatus = tenantResolutionStatus(input.tenantStatus)
  // Local attribution failure is not a protocol/object rejection. Only the
  // protected prospective custody producer may create this technical original.
  if (input.companyId || !input.actorUserId || !input.parseResultId ||
    !['test', 'production'].includes(input.environment ?? '') ||
    !['PRODAT', 'UTILTS'].includes(input.parsed.messageFamily)) return null

  let edielMessageId: string
  try {
    const admitted = await admitUnattributedTechnicalSource({
      actorUserId: input.actorUserId,
      inboundEmailMessageId: input.inboundEmailMessageId,
      parseResultId: input.parseResultId,
      rawPayload: input.parsed.rawPayload,
      environment: input.environment!,
    })
    edielMessageId = admitted.sourceMessageId
  } catch (error) {
    console.warn('[inbound-mail] Teknisk källa hålls utan säker originalauktoritet', safeDbError(error))
    return null
  }

  // The protected source is already committed. Retrying its birth cannot
  // repair a missing incident. Attempt each projection once and preserve the
  // mail's independent manual review even if either write is unconfirmed.
  async function confirmed(stage: 'incident' | 'event', write: () => PromiseLike<{ error: unknown }>) {
    try {
      const result = await write()
      if (result.error === null) return true
    } catch { /* Transport failures may contain raw mail. */ }
    console.warn('[inbound-mail] unresolved_projection_unconfirmed', { stage, edielMessageId })
    return false
  }

  const incident = await confirmed('incident', () => supabaseService.from('ediel_unresolved_items').insert({
    company_id: input.companyId ?? null,
    source_message_id: edielMessageId,
    environment: input.environment ?? null,
    raw_sender: input.parsed.senderEdielId,
    raw_receiver: input.parsed.receiverEdielId,
    raw_interchange_reference: input.parsed.interchangeReference,
    raw_message_type: input.parsed.messageFamily,
    parsed_sender_ediel_id: input.parsed.senderEdielId,
    parsed_receiver_ediel_id: input.parsed.receiverEdielId,
    parsed_subaddress: input.parsed.receiverSubAddress,
    message_family: input.parsed.messageFamily,
    message_code: parsedMessageCode(input.parsed),
    reason: input.reasons.join(' ') || 'Tenant kunde inte lösas säkert från UNB receiver.',
    issue_type: resolutionStatus,
    severity: input.tenantStatus === 'ambiguous' ? 'critical' : 'warning',
    extracted_identifiers: {
      senderEdielId: input.parsed.senderEdielId,
      receiverEdielId: input.parsed.receiverEdielId,
      receiverSubAddress: input.parsed.receiverSubAddress,
      applicationReference: input.parsed.applicationReference,
      interchangeReference: input.parsed.interchangeReference,
      bgmReference: input.parsed.bgmReference,
      inboundEmailMessageId: input.inboundEmailMessageId,
      parseResultId: input.parseResultId ?? null,
    },
    suggested_matches: input.candidates.map((companyId) => ({ companyId })),
    status: 'open',
  }))

  const event = await confirmed('event', () => supabaseService.from('ediel_message_events').insert({
    company_id: input.companyId ?? null,
    ediel_message_id: edielMessageId,
    event_type: 'manual_note',
    event_status: input.tenantStatus === 'ambiguous' ? 'error' : 'warning',
    message: 'Inbound Ediel-mail blockerades innan affärsuppdatering eftersom tenant inte kunde lösas säkert.',
    payload: {
      ...payload,
      tenantStatus: input.tenantStatus,
      reasons: input.reasons,
      candidates: input.candidates,
    },
  }))

  return incident && event ? edielMessageId : null
}

async function updateOutboundEdielAckState(input: {
  companyId: string
  outboundRequestId: string
  parsed: ParsedEdifactEnvelope
  inboundEdielMessageId?: string | null
  responsePayload: Record<string, unknown>
}): Promise<void> {
  const ackColumns = ackColumnsForParsed(input.parsed)
  if (Object.keys(ackColumns).length === 0) return

  const { data: outboundMessages, error } = await supabaseService
    .from('ediel_messages')
    .select('id')
    .eq('company_id', input.companyId)
    .eq('direction', 'outbound')
    .eq('outbound_request_id', input.outboundRequestId)
    .order('created_at', { ascending: false })
    .limit(5)

  if (error) {
    console.warn('[inbound-mail] Kunde inte läsa outbound ediel_messages för ACK-update', safeDbError(error))
    return
  }

  const messageIds = ((outboundMessages ?? []) as Array<{ id: string }>).map((row) => row.id)
  if (messageIds.length === 0) return

  const { error: updateError } = await supabaseService
    .from('ediel_messages')
    .update({
      ...ackColumns,
      related_message_id: input.inboundEdielMessageId ?? undefined,
      updated_at: nowIso(),
    })
    .eq('company_id', input.companyId)
    .eq('direction', 'outbound')
    .eq('outbound_request_id', input.outboundRequestId)
    .in('id', messageIds)

  if (updateError) console.warn('[inbound-mail] Kunde inte uppdatera outbound ediel_messages ACK-status', safeDbError(updateError))

  await supabaseService.from('ediel_message_events').insert(messageIds.map((id) => ({
    company_id: input.companyId,
    ediel_message_id: id,
    event_type: 'ack_received_via_inbound_mail',
    event_status: isNegativeContrL(input.parsed) || isNegativeAperak(input.parsed) || isInvalidAperak(input.parsed) || input.parsed.messageFamily === 'UTILTS_ERR' ? 'warning' : 'info',
    message: eventMessageForParsed(input.parsed),
    payload: input.responsePayload,
  })))
}

async function createAckProblemTask(input: {
  companyId: string
  parsed: ParsedEdifactEnvelope
  outboundMatch: InboundEntityMatch
  meteringPointMatch: InboundEntityMatch
  responsePayload: Record<string, unknown>
  title: string
  description: string
  taskType: string
  actorUserId?: string | null
}) {
  const context = matchedContext({ outboundMatch: input.outboundMatch, meteringPointMatch: input.meteringPointMatch })
  await createInboundMailTask({
    companyId: input.companyId,
    customerId: context.customerId,
    siteId: context.siteId,
    meteringPointId: context.meteringPointId,
    title: input.title,
    description: input.description,
    priority: 'urgent',
    taskType: input.taskType,
    metadata: {
      ...input.responsePayload,
      sourceId: input.outboundMatch.entityId ?? input.responsePayload.inboundEmailMessageId ?? input.parsed.interchangeReference ?? input.parsed.transactionReference ?? input.taskType,
      messageFamily: input.parsed.messageFamily,
      messageCode: parsedMessageCode(input.parsed),
      errorCodes: input.parsed.errorCodes,
      errorText: input.parsed.freeText,
      gridOwnerId: context.gridOwnerId,
    },
    actorUserId: input.actorUserId ?? null,
  })
}

type ScopedSelect = ReturnType<ReturnType<typeof supabaseService.from>['select']>

/** The canonical processor resolves a received message's policy on its admission date: the
 * Europe/Stockholm date of the stored reception time. Null when that time cannot be read. */
async function receivedAdmissionDate(companyId: string, edielMessageId: string | null | undefined): Promise<string | null> {
  if (!edielMessageId) return null
  const { data, error } = await (tenantDb(companyId).from('ediel_messages').select('message_received_at') as ScopedSelect)
    .eq('id', edielMessageId)
    .maybeSingle()
  const receivedAt = (data as { message_received_at?: unknown } | null)?.message_received_at
  if (error || typeof receivedAt !== 'string' || !Number.isFinite(Date.parse(receivedAt))) return null
  return stockholmBusinessDate(new Date(receivedAt))
}

/** The mail stage never writes metering values. E30/E66 values have one writer, the canonical
 * processor after storage (flows/utiltsDataRequest -> gridex_persist_utilts_consumption_v1), which
 * binds each series to its own period and resolution. A matched UTILTS without a canonical metering
 * writer (decided by its canonical policy, failing closed) is held with an operator task instead. */
async function holdUtiltsWithoutCanonicalMeteringWriter(input: {
  companyId: string
  parsed: ParsedEdifactEnvelope
  outboundMatch: InboundEntityMatch
  meteringPointMatch: InboundEntityMatch
  inboundEdielMessageId?: string | null
  responsePayload: Record<string, unknown>
  actorUserId?: string | null
}) {
  if (input.parsed.messageFamily !== 'UTILTS') return
  const messageCode = parsedMessageCode(input.parsed)
  // Fails closed: without a readable admission date there is no proven writer.
  const admissionDate = await receivedAdmissionDate(input.companyId, input.inboundEdielMessageId)
  if (admissionDate && receivedUtiltsHasCanonicalMeteringWriter({
    messageCode,
    applicationReference: input.parsed.applicationReference ?? null,
    referenceDate: admissionDate,
  })) return

  const context = matchedContext({ outboundMatch: input.outboundMatch, meteringPointMatch: input.meteringPointMatch })
  await createInboundMailTask({
    companyId: input.companyId,
    customerId: context.customerId,
    siteId: context.siteId,
    meteringPointId: context.meteringPointId,
    title: `UTILTS ${messageCode} hålls: inga mätvärden sparas`,
    description: `UTILTS ${messageCode} har ingen kanonisk skrivare för mätvärden. Meddelandet är sparat och behandlas av den kanoniska UTILTS-processen, men inga mätvärden har skrivits. Granska innehållet manuellt.`,
    priority: 'high',
    taskType: 'ediel_utilts_meter_value_review',
    metadata: {
      ...input.responsePayload,
      sourceId: input.inboundEdielMessageId ?? input.outboundMatch.entityId ?? input.parsed.interchangeReference ?? 'utilts_no_canonical_metering_writer',
      holdReason: 'utilts_no_canonical_metering_writer',
      messageCode,
      inboundEdielMessageId: input.inboundEdielMessageId ?? null,
      quantityCount: input.parsed.quantities.filter((item) => item.value !== null).length,
      outbound: matchedOutboundRow(input.outboundMatch),
    },
    actorUserId: input.actorUserId ?? null,
  })
}

export async function applySafeInboundStatusUpdate(input: {
  duplicateReception?: DuplicateReception
  oneOfSeveral?: boolean
  companyId: string
  environment?: string | null
  parsed: ParsedEdifactEnvelope
  outboundMatch: InboundEntityMatch
  meteringPointMatch: InboundEntityMatch
  inboundEmailMessageId?: string | null
  parseResultId?: string | null
  actorUserId?: string | null
  tenantResolution?: InboundTenantResolution | null
}): Promise<void> {
  // Steg 8: one ACK applier. CONTRL and APERAK are applied only by the canonical
  // ACK status updater (canonicalInboundAckStatusUpdater); this transport stage never applies them.
  if (input.parsed.messageFamily === 'CONTRL' || input.parsed.messageFamily === 'APERAK') throw new Error('ediel_inbound_ack_has_one_applier')
  if (input.outboundMatch.status !== 'matched' || !input.outboundMatch.entityId) return

  const inboundEdielMessageId = await createInboundEdielMessage({
    duplicateReception: input.duplicateReception,
    oneOfSeveral: input.oneOfSeveral,
    companyId: input.companyId,
    actorUserId: input.actorUserId,
    environment: input.environment,
    inboundEmailMessageId: input.inboundEmailMessageId ?? '',
    parseResultId: input.parseResultId ?? null,
    parsed: input.parsed,
    outboundMatch: input.outboundMatch,
    meteringPointMatch: input.meteringPointMatch,
    tenantResolution: input.tenantResolution ?? null,
  })

  if(!inboundEdielMessageId)throw new Error('ediel_inbound_original_persistence_required')

  // SV.02: en PRODAT med fel eller tomt fält 311 avvisas eller går till handläggare. Den bekräftar ingen begäran.
  if (input.parsed.messageFamily === 'PRODAT' && (observeAssignedProdatHeaderNegativeField(input.parsed.rawPayload) === '311'
    || applicationReview(input.parsed.rawPayload))) return

  // E66 business effects belong to the canonical processor after storage.
  // The mail stage records the original and leaves request/outbound state intact.
  if (input.parsed.messageFamily === 'UTILTS' && parsedMessageCode(input.parsed) === 'E66') return

  const responsePayload = payloadForInbound({
    parsed: input.parsed,
    outboundMatch: input.outboundMatch,
    meteringPointMatch: input.meteringPointMatch,
    inboundEmailMessageId: input.inboundEmailMessageId ?? null,
    parseResultId: input.parseResultId ?? null,
  })

  if (input.parsed.messageFamily === 'UTILTS_ERR') {
    if (input.outboundMatch.entityType === 'outbound_request') {
      await supabaseService
        .from('outbound_requests')
        .update({
          status: 'functional_rejected',
          response_payload: responsePayload,
          failure_reason: 'UTILTS_ERR mottagen via inbound mail engine.',
          failed_at: nowIso(),
          updated_at: nowIso(),
        })
        .eq('id', input.outboundMatch.entityId)
        .eq('company_id', input.companyId)

      await updateOutboundEdielAckState({ companyId: input.companyId, outboundRequestId: input.outboundMatch.entityId, parsed: input.parsed, inboundEdielMessageId, responsePayload })
    }
    await createAckProblemTask({
      companyId: input.companyId,
      parsed: input.parsed,
      outboundMatch: input.outboundMatch,
      meteringPointMatch: input.meteringPointMatch,
      responsePayload,
      title: 'UTILTS_ERR mottagen',
      description: 'UTILTS-flödet fick funktionsfel. Kontrollera STS/reason och korrigera innan nytt flöde.',
      taskType: 'ediel_utilts_err',
      actorUserId: input.actorUserId ?? null,
    })
    await updateInboundEmailStatusOnly({ inboundEmailMessageId: input.inboundEmailMessageId, status: 'manual_review', matchStatus: 'utilts_err' })
    return
  }

  if (input.parsed.messageFamily === 'PRODAT' || input.parsed.messageFamily === 'UTILTS') {
    const nextStatus = input.parsed.messageFamily === 'UTILTS' ? 'business_response_received' : String(input.parsed.messageCode ?? '').toUpperCase() === 'Z04' ? 'confirmed' : 'business_response_received'
    await supabaseService
      .from('outbound_requests')
      .update({ status: nextStatus, response_payload: responsePayload, acknowledged_at: nowIso(), updated_at: nowIso() })
      .eq('id', input.outboundMatch.entityId)
      .eq('company_id', input.companyId)
    // Z14 has arrived: the internal 24-hour reminder for this request closes.
    // A failed close leaves an open internal reminder; it never fails the Z14 intake.
    if (input.parsed.messageFamily === 'PRODAT' && String(input.parsed.messageCode ?? '').toUpperCase() === 'Z14'
      && input.outboundMatch.entityType === 'outbound_request' && input.outboundMatch.entityId) {
      await closeZ14ReminderOnArrival({ companyId: input.companyId, requestId: input.outboundMatch.entityId })
        .catch((error) => console.warn('[inbound-mail] Kunde inte stänga Z14-påminnelsen', safeDbError(error)))
    }

    await holdUtiltsWithoutCanonicalMeteringWriter({ companyId: input.companyId, parsed: input.parsed, outboundMatch: input.outboundMatch, meteringPointMatch: input.meteringPointMatch, inboundEdielMessageId, responsePayload, actorUserId: input.actorUserId ?? null })
  }
}

export { isNegativeAperak, isNegativeContrL, isPositiveAperak }
