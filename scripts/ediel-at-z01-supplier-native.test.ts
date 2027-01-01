// Whole-contract candidates remain unapproved until authentic native evidence
// and independent literal review. Inherited synthetic signed-source declarations
// are GIVEN; received assessments, responses, watches and effects use real
// consumers. These cases do not approve source intake, issuers or whole P-01.
// SMTP and counterparties are explicitly synthetic external ports.
// masterplan: AT-Z01L-SUPPLIER, AT-Z01LK-SUPPLIER
import {spawn} from 'node:child_process'
import {createHash, randomUUID} from 'node:crypto'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {getEdielMessageById} from '@/lib/ediel/db'
import {createAckDraftForMessage} from '@/lib/ediel/orchestrator'
import {supabaseService} from '@/lib/supabase/service'
import type {EdielMessageRow} from '@/lib/ediel/types'
import {archiveCustomerAuthorizationDocument} from '@/lib/operations/db'
import {enqueueCustomerDataRequestAutomation, processCustomerOperationJobs} from '@/lib/customer-operations/automation'
import {readEdielBusinessExpectations} from '@/lib/ediel/businessExpectations'
import {processInboundEdielMessage} from '@/lib/ediel/flows/inboundProcessing'
import {resolveCanonicalRuntimeDecision, resolveCanonicalRuntimeDecisionWithRegistry, readReceivedCanonicalProdatApplicationObjects,
  readReceivedCanonicalProdatSourceFunction, readReceivedCanonicalProdatResponseValidation} from '@/lib/ediel/core/runtimeDecision'
import {fetchReceivedZ02EndUserAddressContext} from '@/lib/ediel/prodat/receivedZ02EndUserAddressContext'
import {matchOutboundRequestForInbound, matchMeteringPointForInbound} from '@/lib/inbound-mail/inboundMatcher'
import {prodatRegisterFieldState} from '@/lib/ediel/prodat/prodatRegisterFields'
import {prodatPartyState} from '@/lib/ediel/prodat/prodatPartyFields'
import {prepareAndQueueEdielZ03} from '@/lib/ediel/flows/prodatSwitch'
import {PRODAT_APERAK_APPLICATION_TEXTS} from '@/lib/ediel/prodat/prodatAperakText'
import {prodatNowDate203} from '@/lib/ediel/prodat/render/dates'
import {segmentComposite, segmentElementCount, tokenizeEdifact} from '@/lib/ediel/core/edifactTokenizer'
import {EdifactEnvelopeCodec} from '@/lib/ediel/core/edifactEnvelopeCodec'
import {parseCanonicalEdielPayload} from '@/lib/ediel/core/canonicalMessage'
import {validateEdifactEnvelope, validateUnsmGrammar} from '@/lib/ediel/core/edifactValidation'
import {stockholmBusinessDate} from '@/lib/ediel/core/executionContext'
import {resolveCanonicalRulePack} from '@/lib/ediel/rulebook/canonicalRulePackRegistry'
import {canonicalProdatProfileForMessage} from '@/lib/ediel/rulebook/canonicalEdielFacade'
import {resolveCanonicalTenantEdielIdentityWithEvidence} from '@/lib/ediel/tenant/tenantEdielIdentity'
import {requireRegistryDispatchSource} from '@/lib/actor-registry/registryMarketSource'
import {readNetworkRegistrySourceArtifact} from '@/lib/ediel/production/networkRegistrySource'
import {readContractRequestedMethodSource} from '@/lib/ediel/production/contractRequestedMethodSource'
import {originalAckLegalNadSegment} from '@/lib/ediel/core/originalAckPartyIdentities'
import {nativeSql as sql, literal, seedNormalSwitchNativeFixture, futureNativeSupplyDate} from './helpers/ediel-normal-switch-native-fixture'
import {getGridOwner} from '@/lib/routes/dynamicReceiverResolver'
import { renewNativeRequestedMethod } from './helpers/renewNativeRequestedMethod'
import {withZ01SupplierCurrentNetworkPrefix} from './helpers/ediel-z02-supplier-native-fixture'
import {importZ01RegistryFixture, createZ01SupplierNativeFixture, originateZ01SupplierRequest, receiveZ01SupplierReply, attemptZ01SupplierMailIntake, exerciseZ01SupplierOutboundField, ensureZ01SupplierKnownWrongGridArea} from './helpers/ediel-z01-info-request-native-fixture'
import {externalZ01Aperak, externalZ01Contrl, externalZ02Reply, type ExternalZ02Overrides} from './helpers/ediel-z01-info-request-native-wire'
import {assertZ01RolePreparationOnly, prepareZ01OptionalLkNetworkSuccessor} from './helpers/ediel-z01-proof-observations-native'
import {createBilateralSourceOperator} from './helpers/ediel-bilateral-customer-native-fixture'

const external = vi.hoisted(() => ({send: vi.fn()}))
vi.mock('nodemailer', () => ({default: {createTransport: () => ({sendMail: external.send})}}))
beforeEach(() => {
  vi.stubEnv('EDIEL_SHARED_MAILBOX_ADDRESS', 'synthetic@example.invalid')
  vi.stubEnv('EDIEL_APP_DKIM_ENABLED', 'false')
  vi.stubEnv('EMAIL_PROVIDER', 'resend'); vi.stubEnv('EDIEL_EMAIL_PROVIDER', 'strato')
  vi.stubEnv('EDIEL_SMTP_FROM', 'synthetic@example.invalid'); vi.stubEnv('EDIEL_SMTP_USER', 'synthetic@example.invalid')
  vi.stubEnv('EDIEL_SMTP_PASS', 'synthetic-only'); external.send.mockReset()
  vi.stubEnv('GRIDEX_CUSTOMER_DATA_EDIEL_ENVIRONMENT', 'test')
})
afterEach(() => {vi.unstubAllEnvs(); vi.restoreAllMocks()})
const provider = (email: string) => external.send.mockResolvedValue({accepted: [email], rejected: [],
  messageId: `<synthetic-${randomUUID()}@example.invalid>`, response: '250 explicitly synthetic SMTP acceptance'})
type Fixture = Awaited<ReturnType<typeof createZ01SupplierNativeFixture>>
type Original = Awaited<ReturnType<typeof originateZ01SupplierRequest>>
const sha = (raw: string) => createHash('sha256').update(raw, 'utf8').digest('hex')
const minute = () => prodatNowDate203()
const references = () => ({interchangeReference: randomUUID().replaceAll('-', '').slice(0, 14),
  messageReference: randomUUID().replaceAll('-', '').slice(0, 14)})
async function sent(variant: 'L' | 'LK') {
  const f = await createZ01SupplierNativeFixture(variant, provider)
  vi.stubEnv('GRIDEX_AUTOMATION_USER_ID', f.actorUserId)
  return {f, original: await originateZ01SupplierRequest(f)}
}
function source(original: Original) {return {rawPayload: original.originalZ01.raw_payload!}}
function z02(f: Fixture, original: Original, overrides: ExternalZ02Overrides = {}, omitMethod = false, documentMinute = minute()) {
  return externalZ02Reply({source: source(original), ...references(), documentReference: `Z02-${randomUUID().slice(0, 8)}`,
    documentMinute, measurementMethod: 'Z04', customerAddress: f.customerAddress,
    installationAddress: f.installationAddress, overrides, omitFields: omitMethod ? ['217'] : []})
}
function sealedSource(id: string) {
  return sql(`SELECT jsonb_build_object('raw',raw_payload,'hash',immutable_payload_hash,
    'renderedAt',immutable_rendered_at,'direction',direction,'company',company_id,'environment',environment,
    'original',(SELECT to_jsonb(s) FROM gridex_received_sources.sources s WHERE s.source_message_id=m.id))
    FROM public.ediel_messages m WHERE m.id=${literal(id)}`)
}
type ActivationState = {periods: unknown[]; contracts: unknown[];
  switches: Array<{id: string; status: string; confirmed: string | null}>}
function activation(f: {companyId: string}) {
  // Z01, acknowledgements and Z02 are information processing, not supply start.
  return sql<ActivationState>(`SELECT jsonb_build_object(
    'periods',(SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY p.id),'[]'::jsonb) FROM public.customer_supply_periods p WHERE p.company_id=${literal(f.companyId)}),
    'contracts',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',c.id,'status',c.status,'starts_at',c.starts_at) ORDER BY c.id),'[]'::jsonb) FROM public.customer_contracts c WHERE c.company_id=${literal(f.companyId)}),
    'switches',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'status',r.status,'confirmed',r.confirmed_start_date) ORDER BY r.id),'[]'::jsonb) FROM public.supplier_switch_requests r WHERE r.company_id=${literal(f.companyId)}));`)
}
function switchRequest(f: {companyId: string; switchId: string}) {
  return sql<Record<string, unknown>>(`SELECT to_jsonb(r) FROM public.supplier_switch_requests r
    WHERE r.id=${literal(f.switchId)} AND r.company_id=${literal(f.companyId)}`)
}
function customerActivation(f: {companyId: string}) {
  return sql(`SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'activated_at',activated_at) ORDER BY id),'[]'::jsonb)
    FROM public.customers WHERE company_id=${literal(f.companyId)}`)
}
function assertOwnZ03Preparation(f: {companyId: string; switchId: string; actorUserId: string}, before: ActivationState,
  requestBefore: Record<string, unknown>, original: {id: string; raw_payload?: string | null}) {
  const after = switchRequest(f), wire = tokenizeEdifact(original.raw_payload!)
  const ownLines = wire.segments.filter(s => s.tag === 'RFF' && segmentComposite(s, 1, wire.una)[0] === 'LI')
  expect(ownLines).toHaveLength(1)
  expect(Number.isFinite(Date.parse(String(after.updated_at)))).toBe(true)
  expect(Date.parse(String(after.updated_at))).toBeGreaterThanOrEqual(Date.parse(String(requestBefore.updated_at)))
  // The actual preparer binds this original and LI and marks only its own
  // request prepared. This is allowed intent preparation, with every other
  // request field and all supply/contract effects still compared exactly.
  expect(after).toEqual({...requestBefore, status: 'prepared', outbound_z03_message_id: original.id,
    rff_li_reference: segmentComposite(ownLines[0], 1, wire.una)[1], updated_by: f.actorUserId, updated_at: after.updated_at})
  expect(activation(f)).toEqual({...before,
    switches: before.switches.map(r => r.id === f.switchId ? {...r, status: 'prepared'} : r)})
}
function customerState(f: Fixture) {
  return sql(`SELECT jsonb_build_object(
    'customers',(SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.id),'[]'::jsonb) FROM public.customers c WHERE c.company_id=${literal(f.companyId)}),
    'sites',(SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY s.id),'[]'::jsonb) FROM public.customer_sites s WHERE s.company_id=${literal(f.companyId)}),
    'points',(SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY p.id),'[]'::jsonb) FROM public.metering_points p WHERE p.company_id=${literal(f.companyId)}),
    'activation',${literal(activation(f))}::jsonb);`)
}
function ownRequest(f: Fixture, original: Original) {
  return sql<{id: string; status: string; response_ediel_message_id: string | null}>(`SELECT to_jsonb(c)
    FROM public.customer_info_requests c WHERE c.id=${literal(original.requestId)} AND c.company_id=${literal(f.companyId)}`)
}
function ownSource(f: Fixture, original: Original) {
  return sql<{id: string; contrl_status: string | null; aperak_status: string | null; status: string;
    message_sent_at: string | null; ack_due_at: string | null; contrl_due_at: string | null; business_response_due_at: string | null}>(
    `SELECT to_jsonb(m) FROM public.ediel_messages m WHERE m.id=${literal(original.originalZ01.id)} AND m.company_id=${literal(f.companyId)}`)
}
async function watches(f: Fixture, original: Original) {
  return readEdielBusinessExpectations({companyId: f.companyId, environment: 'test', actorUserId: f.actorUserId,
    messageId: original.originalZ01.id})
}
function coreApplications(f: Fixture, requestId: string) {
  return sql<number>(`SELECT to_jsonb(count(*)) FROM gridex_received_sources.z02_core_applications
    WHERE company_id=${literal(f.companyId)} AND request_id=${literal(requestId)}`)
}
function observeCorrelationCause(f: Fixture, original: Original,
  received: Awaited<ReturnType<typeof receiveZ01SupplierReply>>, contrast: string) {
  const events = sql(`SELECT coalesce(jsonb_agg(jsonb_build_object('type',e.event_type,
    'status',e.event_status,'message',e.message,'payload',e.payload) ORDER BY e.created_at,e.id),'[]'::jsonb)
    FROM public.ediel_message_events e JOIN public.ediel_messages m ON m.id=e.ediel_message_id
    WHERE m.id=${literal(received.id)} AND m.company_id=${literal(f.companyId)} AND e.company_id=${literal(f.companyId)}`)
  const observation = {contrast, variant: f.variant, companyId: f.companyId,
    originalId: original.originalZ01.id, originalRawHash: sha(original.originalZ01.raw_payload!),
    requestId: original.requestId, operationId: original.operationId,
    originalObject: {point: original.wire.point, agency: original.wire.identityAgency,
      reason: original.wire.reason, gridArea: original.wire.gridAreaCode, lineReference: original.wire.lineReference},
    receivedId: received.id, receivedHash: sha(received.message.raw_payload!),
    processingStatus: received.message.processing_status, tenant: received.tenant,
    validationReport: received.message.validation_report, events,
    responseJobsBefore: received.inboundResponseJobsBefore, responseJobsAfter: received.inboundResponseJobsAfter,
    requestAfter: ownRequest(f, original), coreApplications: coreApplications(f, original.requestId)}
  // Actual observations only: whole review must attribute the refusal to the
  // selected contrast. Zero effects or a different hold cannot prove it.
  console.info('Z01_NATIVE_CORRELATION_OBSERVATION', JSON.stringify(observation))
}
type SourceContrast = 'point' | 'identityAgency' | 'reason'
type SourceReadControl = {contrast: SourceContrast; original: Original; documentMinute: string; message: EdielMessageRow;
  intake: Awaited<ReturnType<typeof attemptZ01SupplierMailIntake>>; basis: unknown}
function assertGenuineZ02Birth(f: Fixture, original: Original, message: EdielMessageRow,
  intake: Pick<SourceReadControl['intake'], 'mailbox' | 'match' | 'tenant'>) {
  expect(intake.match.status).toBe('matched')
  expect(intake.match.entityId).toBe(original.request.outbound_request_id)
  expect(intake.tenant).toMatchObject({companyId: f.companyId})
  expect(message).toMatchObject({company_id: f.companyId, environment: 'test', direction: 'inbound',
    message_standard: 'edifact', message_family: 'PRODAT', message_code: 'Z02', customer_id: f.customerId,
    site_id: f.siteId, grid_owner_id: f.gridId, outbound_request_id: original.request.outbound_request_id,
    inbound_email_message_id: intake.mailbox.inboundEmailMessageId, mailbox_message_id: intake.mailbox.inboundEmailMessageId})
  // Read the genuine database birth and retained mail/parse. A missing source,
  // clock, hash or matcher binding must not masquerade as correlation refusal.
  const birth = sql(`SELECT jsonb_build_object('id',s.source_message_id,'company',s.company_id,'environment',s.environment,
    'origin',s.origin,'hash',s.payload_hash,'context',s.received_context,'parseId',p.id,
    'rawBound',s.raw_payload=m.raw_payload AND s.raw_payload=mail.raw_edifact_payload AND s.raw_payload=p.raw_payload
      AND s.payload_hash=m.immutable_payload_hash AND s.payload_hash=encode(sha256(convert_to(s.raw_payload,'UTF8')),'hex'),
    'clockBound',isfinite(s.source_received_at) AND isfinite(s.captured_at) AND isfinite(mail.received_at)
      AND mail.received_at<=s.source_received_at AND s.source_received_at<=s.captured_at
      AND s.source_received_at=date_trunc('milliseconds',mail.received_at)
      AND s.source_received_at=m.message_received_at
      AND (s.received_context->>'sourceReceivedAt')::timestamptz=s.source_received_at
      AND isfinite((s.received_context->>'capturedAt')::timestamptz)
      AND (s.received_context->>'capturedAt')::timestamptz>=s.source_received_at,
    'contextBound',s.received_context=m.execution_context_snapshot->'receivedProdatContext')
    FROM gridex_received_sources.sources s JOIN public.ediel_messages m ON m.id=s.source_message_id
      AND m.company_id=s.company_id AND m.environment=s.environment
    JOIN public.inbound_email_messages mail ON mail.id=m.inbound_email_message_id AND mail.company_id=m.company_id
    JOIN public.inbound_ediel_parse_results p ON p.inbound_email_message_id=mail.id AND p.company_id=mail.company_id
      AND p.id=${literal(intake.mailbox.parseResultId)}
    WHERE m.id=${literal(message.id)} AND m.company_id=${literal(f.companyId)}`)
  expect(birth).toMatchObject({id: message.id, company: f.companyId, environment: 'test', origin: 'database_insert',
    hash: sha(message.raw_payload!), parseId: intake.mailbox.parseResultId, rawBound: true, clockBound: true, contextBound: true,
    context: {version: 1, contextOrigin: 'database_insert', sourceMessageId: message.id, companyId: f.companyId,
      environment: 'test', messageCode: 'Z02', payloadHash: sha(message.raw_payload!)}})
  // The actual basis, rather than guessed inbound operation/related-message
  // columns, binds the original, CIR, operation, snapshot and accepted attempt.
  expect(ownRequest(f, original)).toMatchObject({id: original.requestId, response_ediel_message_id: null})
}
async function readMatchedZ02Source(f: Fixture, original: Original, message: EdielMessageRow) {
  if (!original.snapshot) throw Error('z01_actual_positive_request_snapshot_missing')
  expect(message.validation_report).not.toHaveProperty('canonicalRuntimeVersion')
  expect(sql(`SELECT jsonb_build_object('assessments',(SELECT count(*) FROM gridex_received_sources.validation_assessments
    WHERE source_message_id=${literal(message.id)} AND company_id=${literal(f.companyId)}),
    'jobs',(SELECT count(*) FROM public.customer_operation_jobs WHERE company_id=${literal(f.companyId)}
      AND job_type='apply_inbound_grid_owner_response' AND payload->>'ediel_message_id'=${literal(message.id)}))`)).toEqual({assessments: 0, jobs: 0})
  expect(coreApplications(f, original.requestId)).toBe(0)
  const result = await supabaseService.rpc('gridex_ediel_received_z02_address_source_basis_v1',
    {p_source_message_id: message.id, p_actor_user_id: f.actorUserId})
  expect(result.error).toBeNull()
  expect(result.data).toMatchObject({status: 'z02_address_source_basis', version: 1, companyId: f.companyId,
    environment: 'test', sourceMessageId: message.id, sourceRawPayload: message.raw_payload,
    sourcePayloadHash: sha(message.raw_payload!), originalMessageId: original.originalZ01.id,
    originalRawPayload: original.originalZ01.raw_payload, originalPayloadHash: sha(original.originalZ01.raw_payload!),
    sourceObject: {objectId: original.wire.point, identityAgency: original.wire.identityAgency,
      reason: original.wire.reason, lineReference: original.wire.lineReference},
    originalObject: {objectId: original.wire.point, identityAgency: original.wire.identityAgency,
      reason: original.wire.reason, lineReference: original.wire.lineReference},
    request: {id: original.requestId, company_id: f.companyId, operation_id: original.operationId,
      customer_id: f.customerId, site_id: f.siteId, ediel_message_id: original.originalZ01.id},
    requestSnapshot: {id: original.snapshot.id, company_id: f.companyId, operation_id: original.operationId,
      customer_id: f.customerId, customer_site_id: f.siteId, request_kind: 'customer_data_request',
      request_reference: original.requestId, superseded_at: null, grid_owner_id: f.gridId,
      site_address_hash: original.snapshot.site_address_hash},
    site: {id: f.siteId, company_id: f.companyId, customer_id: f.customerId, grid_owner_id: f.gridId},
    customer: {id: f.customerId, company_id: f.companyId},
    acceptedTransport: {company_id: f.companyId, message_id: original.originalZ01.id, environment: 'test',
      classification: 'accepted', binding: {originalHash: sha(original.originalZ01.raw_payload!)}},
    acceptedTransportReceipt: {status: 'accepted_projection', lane: 'generic_journal', companyId: f.companyId,
      environment: 'test', messageId: original.originalZ01.id, originalHash: sha(original.originalZ01.raw_payload!)}})
  // Default public READ creates its own opaque capability. No positive token
  // is copied to a negative message or passed into the runtime as caller facts.
  expect(await fetchReceivedZ02EndUserAddressContext({message, actorUserId: f.actorUserId})).toBeDefined()
  const decision = await resolveCanonicalRuntimeDecisionWithRegistry(message, {actorUserId: f.actorUserId})
  expect([decision.syntaxDecision, decision.applicationDecision, decision.functionalDecision]).toEqual(['accepted', 'accepted', 'accepted'])
  expect(readReceivedCanonicalProdatApplicationObjects(decision, message)).not.toBeNull()
  // This owner is Z06 customer-life-event authority and is not applicable to Z02.
  expect(readReceivedCanonicalProdatSourceFunction(decision, message)).toBeNull()
  expect(readReceivedCanonicalProdatResponseValidation(decision, message)).not.toBeNull()
  return result.data
}
async function createMatchedZ02ReadControl(f: Fixture, original: Original, contrast: SourceContrast): Promise<SourceReadControl> {
  const documentMinute = minute(), raw = z02(f, original, {}, false, documentMinute)
  // Public source birth only: this control is never business-processed.
  const intake = await attemptZ01SupplierMailIntake(f, raw)
  if (!intake.id) throw Error('z01_positive_read_control_not_born')
  const message = await getEdielMessageById(intake.id, {companyId: f.companyId})
  if (!message?.raw_payload) throw Error('z01_positive_read_control_not_readable')
  expect(message.raw_payload).toBe(raw)
  expect(intake.pointMatch).toMatchObject({status: 'matched', entityId: f.pointId})
  expect(message.metering_point_id).toBe(f.pointId)
  assertGenuineZ02Birth(f, original, message, intake)
  return {contrast, original, documentMinute, message, intake, basis: await readMatchedZ02Source(f, original, message)}
}
function assertOnlySelectedSourceTupleChanged(control: SourceReadControl, negative: EdielMessageRow,
  expected: {point: string; identityAgency: string; reason: string}) {
  const positive = tokenizeEdifact(control.message.raw_payload!), wrong = tokenizeEdifact(negative.raw_payload!)
  expect(wrong.una).toEqual(positive.una)
  const normalize = (wire: ReturnType<typeof tokenizeEdifact>, selected: typeof expected) => {
    for (const tag of ['UNB', 'UNH', 'BGM', 'UNT', 'UNZ', 'LIN']) expect(wire.segments.filter(s => s.tag === tag)).toHaveLength(1)
    const reasons = wire.segments.filter(s => s.tag === 'CCI' && segmentComposite(s, 2, wire.una)[0] === 'Z13')
    expect(reasons).toHaveLength(1)
    const reasonIndex = reasons[0].index + 1
    expect(wire.segments[reasonIndex]?.tag).toBe('CAV')
    const installations = wire.segments.filter(s => s.tag === 'NAD' && segmentComposite(s, 1, wire.una)[0] === 'IT')
    expect(installations).toHaveLength(1)
    return wire.segments.map(s => {
      const parts = Array.from({length: segmentElementCount(s, wire.una) + 1}, (_, i) => segmentComposite(s, i, wire.una))
      if (s.tag === 'LIN') {
        expect(parts[3]).toEqual([selected.point, '', '', selected.identityAgency])
        if (control.contrast === 'point') parts[3][0] = '[selected point]'
        if (control.contrast === 'identityAgency') parts[3][3] = '[selected agency]'
      }
      if (s === installations[0]) {
        expect(parts[2]).toEqual([selected.point, '', selected.identityAgency])
        if (control.contrast === 'point') parts[2][0] = '[selected point]'
        if (control.contrast === 'identityAgency') parts[2][2] = '[selected agency]'
      }
      if (s.index === reasonIndex) {
        expect(parts[1]).toEqual([selected.reason])
        if (control.contrast === 'reason') parts[1][0] = '[selected reason]'
      }
      // Independently born messages need distinct delivery/document IDs and
      // the real envelope clock. No LI/party/source/business field is masked.
      const fresh = s.tag === 'UNB' ? [4, 5] : s.tag === 'UNH' ? [1] : s.tag === 'BGM' ? [2] : s.tag === 'UNT' || s.tag === 'UNZ' ? [2] : []
      for (const index of fresh) {
        expect(parts[index].length).toBe(s.tag === 'UNB' && index === 4 ? 2 : 1)
        expect(parts[index].every(value => value.length > 0)).toBe(true)
        parts[index] = parts[index].map(() => '[fresh delivery]')
      }
      return {tag: s.tag, parts}
    })
  }
  const own = control.original.wire
  expect(expected[control.contrast]).not.toBe(own[control.contrast])
  expect(normalize(wrong, expected)).toEqual(normalize(positive, own))
  expect(negative.id).not.toBe(control.message.id)
  expect(sha(negative.raw_payload!)).not.toBe(sha(control.message.raw_payload!))
}
async function assertPhysicalZ02Application(f: Fixture, received: Awaited<ReturnType<typeof receiveZ01SupplierReply>>,
  expected: {point: string; identityAgency: string; reason: string; gridAreaCode: string}) {
  // This actual invocation proves application guidance only. Correlation and
  // durable business application remain separate assertions below; an earlier
  // unrelated field/header refusal cannot satisfy a source-correlation test.
  const decision = await resolveCanonicalRuntimeDecisionWithRegistry(received.message, {actorUserId: f.actorUserId})
  const application = readReceivedCanonicalProdatApplicationObjects(decision, received.message)
  const witness = JSON.stringify({decision, application, tenant: received.tenant,
    match: received.match, pointMatch: received.pointMatch, processed: received.processed,
    responseJobsBefore: received.inboundResponseJobsBefore, responseJobsAfter: received.inboundResponseJobsAfter,
    responseJob: received.inboundResponseJob, responseResult: received.inboundResponseResult})
  // A fresh read cannot establish that the actual processor reached runtime.
  // Require its real persisted decisions, excluding an earlier routing hold.
  expect(received.message.company_id, witness).toBe(f.companyId)
  expect(received.message.processing_status, witness).not.toBe('routing_unresolved')
  expect(received.message.validation_report, witness).toMatchObject({canonicalRuntimeVersion: '2.5B',
    syntaxDecision: 'accepted', applicationDecision: 'accepted', functionalDecision: 'accepted'})
  expect(decision.syntaxDecision, witness).toBe('accepted')
  expect(decision.applicationDecision, witness).toBe('accepted')
  expect(decision.functionalDecision, witness).toBe('accepted')
  expect(decision.issues.filter(issue => issue.severity === 'error'), witness).toEqual([])
  expect(application, witness).not.toBeNull()
  const raw = received.message.raw_payload!, wire = tokenizeEdifact(raw)
  const one = (tag: string) => {const rows = wire.segments.filter(s => s.tag === tag); expect(rows).toHaveLength(1); return rows[0]}
  const lin = one('LIN'), unh = one('UNH'), identity = segmentComposite(lin, 3, wire.una)
  expect(identity).toEqual([expected.point, '', '', expected.identityAgency])
  expect(prodatRegisterFieldState('209', wire.segments, wire.una)).toMatchObject({present: true, value: expected.point, malformed: false})
  expect(prodatPartyState('233', wire.segments, wire.una)).toMatchObject({present: true, value: expected.point, malformed: false, tooLong: false})
  const installation = wire.segments.filter(s => s.tag === 'NAD' && segmentComposite(s, 1, wire.una)[0] === 'IT')
  expect(installation).toHaveLength(1)
  expect(segmentComposite(installation[0], 2, wire.una)).toEqual([expected.point, '', expected.identityAgency])
  const areas = wire.segments.filter(s => s.tag === 'RFF' && segmentComposite(s, 1, wire.una)[0] === 'Z05')
  expect(areas).toHaveLength(1); expect(segmentComposite(areas[0], 1, wire.una)).toEqual(['Z05', expected.gridAreaCode])
  const reasons = wire.segments.filter(s => s.tag === 'CCI' && segmentComposite(s, 2, wire.una)[0] === 'Z13')
  expect(reasons).toHaveLength(1)
  const reasonValue = wire.segments.find(s => s.index === reasons[0].index + 1 && s.tag === 'CAV')
  expect(segmentComposite(reasonValue, 1, wire.una)[0]).toBe(expected.reason)
  const scope = {messageIndex: 0, messageReference: segmentComposite(unh, 1, wire.una)[0],
    objectId: expected.point, identityAgency: expected.identityAgency,
    registers: [{lineIndex: 0, lineNumber: segmentComposite(lin, 1, wire.una)[0], registerIndex: null,
      registerPosition: 1, segmentIndex: lin.index}]}
  expect(application, witness).toEqual({version: 1, owner: 'canonical-prodat-application-all-v1',
    coverage: 'canonical_own_application_only', sourcePayloadHash: sha(raw), headerDecision: 'accepted',
    objects: [{...scope, applicationDecision: 'accepted', reasonCodes: []}]})
  expect(decision.prodatRegisterValidation, witness).toEqual({version: 1, owner: 'validateProdatRegisterPolicy',
    coverage: 'canonical_register_only', objects: [{...scope, disposition: 'accepted', reasons: []}]})
}
async function assertPhysicalZ02GuidanceWithSelectedReadRefusal(f: Fixture, received: Awaited<ReturnType<typeof receiveZ01SupplierReply>>,
  expected: {point: string; identityAgency: string; reason: string; gridAreaCode: string}, control: SourceReadControl) {
  if (!control.original.snapshot) throw Error('z01_actual_negative_request_snapshot_missing')
  // This actual invocation proves application guidance only. Correlation and
  // durable business application remain separate assertions below; an earlier
  // unrelated field/header refusal cannot satisfy a source-correlation test.
  const current = await resolveCanonicalRuntimeDecisionWithRegistry(received.message, {actorUserId: f.actorUserId})
  // Complete detached physical guidance owns no received/source capability.
  // Actual persisted/current source authority is checked separately below.
  const decision = resolveCanonicalRuntimeDecision(received.message)
  const application = decision.prodatApplicationValidation
  const witness = JSON.stringify({decision, application, tenant: received.tenant,
    match: received.match, pointMatch: received.pointMatch, processed: received.processed,
    responseJobsBefore: received.inboundResponseJobsBefore, responseJobsAfter: received.inboundResponseJobsAfter,
    responseJob: received.inboundResponseJob, responseResult: received.inboundResponseResult})
  // A fresh read cannot establish that the actual processor reached runtime.
  // Require its real persisted decisions, excluding an earlier routing hold.
  expect(received.message.company_id, witness).toBe(f.companyId)
  expect(received.message.processing_status, witness).not.toBe('routing_unresolved')
  assertGenuineZ02Birth(f, control.original, received.message, received)
  const basis = control.basis as {acceptedTransport: {id: string; observed_at: string};
    acceptedTransportReceipt: {attemptId: string; observedAt: string}}
  expect(basis.acceptedTransport.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
  expect(basis.acceptedTransportReceipt.attemptId).toBe(basis.acceptedTransport.id)
  // Compare the actual negative source clock to the SAME accepted attempt,
  // using PostgreSQL precision. A prior-receipt NULL cannot satisfy this cause.
  expect(sql(`SELECT to_jsonb(isfinite(a.entered_at) AND isfinite(a.observed_at)
    AND a.observed_at=${literal(basis.acceptedTransport.observed_at)}::timestamptz
    AND a.observed_at=${literal(basis.acceptedTransportReceipt.observedAt)}::timestamptz
    AND a.entered_at<=a.observed_at AND a.observed_at<=s.source_received_at)
    FROM gridex_received_sources.sources s JOIN gridex_ediel_transport.attempts a
      ON a.id=${literal(basis.acceptedTransport.id)} AND a.company_id=s.company_id AND a.environment=s.environment
      AND a.message_id=${literal(control.original.originalZ01.id)} AND a.classification='accepted'
      AND a.binding->>'originalHash'=${literal(sha(control.original.originalZ01.raw_payload!))}
    WHERE s.source_message_id=${literal(received.id)} AND s.company_id=${literal(f.companyId)}`)).toBe(true)
  assertOnlySelectedSourceTupleChanged(control, received.message, expected)
  expect(received.message.validation_report, witness).toMatchObject({canonicalRuntimeVersion: '2.5B',
    syntaxDecision: 'accepted', applicationDecision: 'manual_review', functionalDecision: 'manual_review'})
  expect([current.syntaxDecision, current.applicationDecision, current.functionalDecision]).toEqual(['accepted', 'manual_review', 'manual_review'])
  expect(current.issues.map(issue => ({code: issue.code, description: issue.description}))).toEqual([
    {code: 'RECEIVED_Z02_END_USER_ADDRESS_SOURCE_UNAVAILABLE', description: 'received_z02_end_user_address_source_unavailable'}])
  expect(readReceivedCanonicalProdatApplicationObjects(current, received.message)).toBeNull()
  expect(readReceivedCanonicalProdatSourceFunction(current, received.message)).toBeNull()
  expect(readReceivedCanonicalProdatResponseValidation(current, received.message)).toBeNull()
  expect(current.responsePlan.some(plan => plan.family === 'APERAK')).toBe(false)
  const recorded = sql(`SELECT jsonb_build_object('owner',a.owner,'sourceHash',a.source_payload_hash,'facts',a.facts_text::jsonb,
    'hashBound',a.facts_hash=encode(sha256(convert_to(a.facts_text,'UTF8')),'hex') AND a.source_payload_hash=s.payload_hash,
    'clockBound',isfinite(a.assessed_at) AND a.assessed_at>=s.source_received_at)
    FROM gridex_received_sources.validation_assessments a JOIN gridex_received_sources.sources s
      ON s.source_message_id=a.source_message_id AND s.company_id=a.company_id AND s.environment=a.environment
    WHERE a.source_message_id=${literal(received.id)} AND a.company_id=${literal(f.companyId)}
      AND NOT EXISTS(SELECT FROM gridex_received_sources.validation_assessments child WHERE child.previous_assessment_id=a.id)`)
  expect(recorded).toMatchObject({owner: 'canonical-runtime-with-registry-v1', sourceHash: sha(received.message.raw_payload!),
    hashBound: true, clockBound: true, facts: {version: 1, owner: 'canonical-runtime-with-registry-v1',
      sourceDisposition: 'not_established', originalTenantMatch: 'matched', syntaxDecision: 'accepted',
      applicationDecision: 'manual_review', functionalDecision: 'manual_review',
      reasonCodes: ['RECEIVED_Z02_END_USER_ADDRESS_SOURCE_UNAVAILABLE']}})
  expect(received.inboundResponseJobsBefore).toEqual([]); expect(received.inboundResponseJobsAfter).toEqual([])
  if (control.contrast === 'point') {
    expect(received.pointMatch).toMatchObject({status: 'missing', entityId: null, candidates: []})
    expect(received.message.metering_point_id).toBeNull()
  } else {
    expect(received.pointMatch).toMatchObject({status: 'matched', entityId: f.pointId})
    expect(received.message.metering_point_id).toBe(f.pointId)
  }
  const refusal = await supabaseService.rpc('gridex_ediel_received_z02_address_source_basis_v1',
    {p_source_message_id: received.id, p_actor_user_id: f.actorUserId})
  expect(refusal.error).toBeNull(); expect(refusal.data).toBeNull()
  expect(await fetchReceivedZ02EndUserAddressContext({message: received.message, actorUserId: f.actorUserId})).toBeUndefined()
  expect(await readMatchedZ02Source(f, control.original, control.message)).toEqual(control.basis)
  const parsed = control.intake.mailbox.parsed
  const [match, pointMatch] = await Promise.all([
    matchOutboundRequestForInbound({companyId: f.companyId, environment: control.intake.mailbox.environment, parsed, inboundEmailMessageId: control.intake.mailbox.inboundEmailMessageId,
      parseResultId: control.intake.mailbox.parseResultId}),
    matchMeteringPointForInbound({companyId: f.companyId, parsed, inboundEmailMessageId: control.intake.mailbox.inboundEmailMessageId,
      parseResultId: control.intake.mailbox.parseResultId}),
  ])
  expect(match).toEqual(control.intake.match); expect(pointMatch).toEqual(control.intake.pointMatch)
  console.info('Z01_NATIVE_SOURCE_READ_CAUSE', JSON.stringify({variant: f.variant, contrast: control.contrast,
    originalId: control.original.originalZ01.id, originalHash: sha(control.original.originalZ01.raw_payload!),
    requestId: control.original.requestId, operationId: control.original.operationId, snapshotId: control.original.snapshot.id,
    positiveId: control.message.id, positiveHash: sha(control.message.raw_payload!), negativeId: received.id,
    negativeHash: sha(received.message.raw_payload!), sourceRead: 'positive_negative_null_positive',
    refusal: 'selected_original_correlation_read', downstreamJobGate: 'NOT_REACHED'}))
  expect(decision.syntaxDecision, witness).toBe('accepted')
  expect(decision.applicationDecision, witness).toBe('accepted')
  expect(decision.functionalDecision, witness).toBe('accepted')
  expect(decision.issues.filter(issue => issue.severity === 'error'), witness).toEqual([])
  expect(application, witness).not.toBeNull()
  const raw = received.message.raw_payload!, wire = tokenizeEdifact(raw)
  const one = (tag: string) => {const rows = wire.segments.filter(s => s.tag === tag); expect(rows).toHaveLength(1); return rows[0]}
  const lin = one('LIN'), unh = one('UNH'), identity = segmentComposite(lin, 3, wire.una)
  expect(identity).toEqual([expected.point, '', '', expected.identityAgency])
  expect(prodatRegisterFieldState('209', wire.segments, wire.una)).toMatchObject({present: true, value: expected.point, malformed: false})
  expect(prodatPartyState('233', wire.segments, wire.una)).toMatchObject({present: true, value: expected.point, malformed: false, tooLong: false})
  const installation = wire.segments.filter(s => s.tag === 'NAD' && segmentComposite(s, 1, wire.una)[0] === 'IT')
  expect(installation).toHaveLength(1)
  expect(segmentComposite(installation[0], 2, wire.una)).toEqual([expected.point, '', expected.identityAgency])
  const areas = wire.segments.filter(s => s.tag === 'RFF' && segmentComposite(s, 1, wire.una)[0] === 'Z05')
  expect(areas).toHaveLength(1); expect(segmentComposite(areas[0], 1, wire.una)).toEqual(['Z05', expected.gridAreaCode])
  const reasons = wire.segments.filter(s => s.tag === 'CCI' && segmentComposite(s, 2, wire.una)[0] === 'Z13')
  expect(reasons).toHaveLength(1)
  const reasonValue = wire.segments.find(s => s.index === reasons[0].index + 1 && s.tag === 'CAV')
  expect(segmentComposite(reasonValue, 1, wire.una)[0]).toBe(expected.reason)
  const scope = {messageIndex: 0, messageReference: segmentComposite(unh, 1, wire.una)[0],
    objectId: expected.point, identityAgency: expected.identityAgency,
    registers: [{lineIndex: 0, lineNumber: segmentComposite(lin, 1, wire.una)[0], registerIndex: null,
      registerPosition: 1, segmentIndex: lin.index}]}
  expect(application, witness).toEqual({version: 1, owner: 'canonical-prodat-application-all-v1',
    coverage: 'canonical_own_application_only', headerDecision: 'accepted',
    objects: [{...scope, applicationDecision: 'accepted', reasonCodes: []}]})
  expect(decision.prodatRegisterValidation, witness).toEqual({version: 1, owner: 'validateProdatRegisterPolicy',
    coverage: 'canonical_register_only', objects: [{...scope, disposition: 'accepted', reasons: []}]})
}
const protectedUdSlots: Readonly<Record<string, number>> = {'227': 2, '228': 4, '229': 5, '231': 8, '232': 6, '316': 9}
function assertOnlyOwnUdFieldOmitted(rawOriginal: string, rawOmitted: string, field: string) {
  // Independent tokenizer observation of the physical change. The fixture's
  // omission implementation and the projection's applicability flags cannot
  // assert this witness for themselves.
  const original = tokenizeEdifact(rawOriginal), omitted = tokenizeEdifact(rawOmitted), slot = protectedUdSlots[field]
  expect(slot).toBeDefined(); expect(omitted.una).toEqual(original.una)
  const decode = (wire: ReturnType<typeof tokenizeEdifact>) => wire.segments.filter(s => s.tag !== 'UNT')
    .map(s => Array.from({length: segmentElementCount(s, wire.una) + 1}, (_, index) => segmentComposite(s, index, wire.una)))
  const expected = decode(original), actual = decode(omitted)
  const endUsers = expected.filter(elements => elements[0][0] === 'NAD' && elements[1][0] === 'UD')
  expect(endUsers).toHaveLength(1)
  if (field === '227') {
    expect(endUsers[0][slot][0]).not.toBe(''); endUsers[0][slot][0] = ''
  } else {
    expect(endUsers[0][slot].some(value => value !== '')).toBe(true); endUsers[0][slot] = ['']
  }
  expect(actual).toEqual(expected)
}

type CorrelationContrast = 'own LI' | 'legal sender' | 'legal receiver' | 'transport sender' | 'transport receiver' | 'customer identity' | 'grid area'
type CorrelationIntake = Awaited<ReturnType<typeof attemptZ01SupplierMailIntake>>
const causalRecord = (value: unknown): Record<string, unknown> => {
  expect(value !== null && typeof value === 'object' && !Array.isArray(value)).toBe(true)
  return value as Record<string, unknown>
}
/** Compare physical tuples, allowing only independent delivery identities and
 * the selected contrast. A no-op or second business change cannot prove cause. */
function assertCorrelationWire(controlRaw: string, negativeRaw: string, contrast: CorrelationContrast, override: ExternalZ02Overrides) {
  const positive = tokenizeEdifact(controlRaw), negative = tokenizeEdifact(negativeRaw)
  expect(negative.una).toEqual(positive.una)
  const selector = contrast === 'own LI' ? {tag: 'RFF', qualifier: 'LI', element: 1, component: 1, expected: override.lineReference}
    : contrast === 'grid area' ? {tag: 'RFF', qualifier: 'Z05', element: 1, component: 1, expected: override.gridAreaCode}
      : contrast === 'transport sender' || contrast === 'transport receiver'
        ? {tag: 'UNB', qualifier: null, element: contrast === 'transport sender' ? 2 : 3, component: 0,
          expected: contrast === 'transport sender' ? override.transportSender : override.transportReceiver}
        : {tag: 'NAD', qualifier: contrast === 'legal sender' ? 'FR' : contrast === 'legal receiver' ? 'DO' : 'UD', element: 2,
          component: contrast === 'customer identity' ? null : 0,
          expected: contrast === 'customer identity' ? override.customerIdentity : contrast === 'legal sender' ? override.legalSender : override.legalReceiver}
  const selected = (wire: ReturnType<typeof tokenizeEdifact>) => {
    const found = wire.segments.filter(s => s.tag === selector.tag && (selector.qualifier === null || segmentComposite(s, 1, wire.una)[0] === selector.qualifier))
    expect(found).toHaveLength(1)
    const value = segmentComposite(found[0], selector.element, wire.una)
    return selector.component === null ? value : value[selector.component]
  }
  const expected = contrast === 'customer identity'
    ? [override.customerIdentity?.id, override.customerIdentity?.qualifier, override.customerIdentity?.agency] : selector.expected
  expect(expected).toBeDefined(); expect(selected(negative)).toEqual(expected)
  expect(selected(negative)).not.toEqual(selected(positive))
  const normalized = (wire: ReturnType<typeof tokenizeEdifact>) => wire.segments.map(s => {
    const parts = Array.from({length: segmentElementCount(s, wire.una) + 1}, (_, index) => [...segmentComposite(s, index, wire.una)])
    if (s.tag === selector.tag && (selector.qualifier === null || parts[1][0] === selector.qualifier)) {
      if (selector.component === null) parts[selector.element] = ['[selected tuple]']
      else parts[selector.element][selector.component] = '[selected tuple]'
    }
    const fresh = s.tag === 'UNB' ? [4, 5] : s.tag === 'UNH' ? [1] : s.tag === 'BGM' ? [2] : s.tag === 'UNT' || s.tag === 'UNZ' ? [2] : []
    for (const index of fresh) {
      expect(parts[index]).toHaveLength(s.tag === 'UNB' && index === 4 ? 2 : 1)
      expect(parts[index].every(value => value.length > 0)).toBe(true)
      parts[index] = parts[index].map(() => '[independent delivery]')
    }
    return {tag: s.tag, parts}
  })
  expect(normalized(negative)).toEqual(normalized(positive))
  expect(sha(negativeRaw)).not.toBe(sha(controlRaw))
}
async function assertCorrelationNamespaces(f: Fixture, original: Original) {
  const supplier = await resolveCanonicalTenantEdielIdentityWithEvidence({companyId: f.companyId, environment: 'test', requireExactCounts: true})
  expect(supplier.identity).toMatchObject({companyId: f.companyId, environment: 'test',
    legalEdielId: original.wire.parties.legalSender.id, transportEdielId: original.wire.envelope.sender})
  expect(supplier.identity.roleCodes).toContain('electricity_supplier')
  const dso = await requireRegistryDispatchSource({companyId: f.companyId, communicationRouteId: f.z01RouteId,
    routeProfileId: f.z01RouteProfileId, environment: 'test', messageFamily: 'PRODAT', applicationReference: '23-DDQ-PRODAT'})
  expect(dso).toMatchObject({status: 'source_qualified', legalEdielId: original.wire.parties.legalReceiver.id,
    wire: {environment: 'test', interchangePartyId: original.wire.envelope.receiver}})
  expect(dso.roles).toContain('grid_owner')
  expect(await readNetworkRegistrySourceArtifact({companyId: f.companyId, actorUserId: f.networkRegistrySource.reviewerId,
    artifactId: f.networkRegistrySource.artifact.artifactId})).toMatchObject({...f.networkRegistrySource.artifact,
    status: 'authorized', sourceVersion: '2', networkActorId: f.marketActorId, networkEdielId: f.receiver})
  expect((await readContractRequestedMethodSource({companyId: f.companyId, contractId: f.contractId,
    actorUserId: f.actorUserId, environment: 'test'})).status).toBe('authorized')
}
function assertRetainedCorrelationMail(f: Fixture, intake: CorrelationIntake, raw: string) {
  expect(intake.mailbox.parsed.rawPayload).toBe(raw)
  expect(sql(`SELECT jsonb_build_object('mail',m.id,'parse',p.id,'company',m.company_id,'parseCompany',p.company_id,
    'environment',m.environment,'rawBound',m.raw_edifact_payload=${literal(raw)} AND p.raw_payload=m.raw_edifact_payload,
    'clockBound',isfinite(m.received_at)) FROM public.inbound_email_messages m
    JOIN public.inbound_ediel_parse_results p ON p.inbound_email_message_id=m.id
    WHERE m.id=${literal(intake.mailbox.inboundEmailMessageId)} AND p.id=${literal(intake.mailbox.parseResultId)}`))
    .toEqual({mail: intake.mailbox.inboundEmailMessageId, parse: intake.mailbox.parseResultId, company: f.companyId,
      parseCompany: f.companyId, environment: 'test', rawBound: true, clockBound: true})
}
async function createCorrelationReadControl(f: Fixture, original: Original) {
  await assertCorrelationNamespaces(f, original)
  const documentMinute = minute(), raw = z02(f, original, {}, false, documentMinute)
  const intake = await attemptZ01SupplierMailIntake(f, raw)
  if (!intake.id) throw Error('z01_correlation_positive_source_not_born')
  const message = await getEdielMessageById(intake.id, {companyId: f.companyId})
  if (!message?.raw_payload) throw Error('z01_correlation_positive_source_unreadable')
  assertRetainedCorrelationMail(f, intake, raw)
  assertGenuineZ02Birth(f, original, message, intake)
  expect(sql(`SELECT to_jsonb(r) FROM gridex_ediel_inbound_context.receipts r WHERE source_message_id=${literal(message.id)}`))
    .toMatchObject({status: 'ready', reason: null, company_id: f.companyId, environment: 'test', payload_sha256: sha(raw)})
  return {documentMinute, raw, message, intake, basis: await readMatchedZ02Source(f, original, message),
    sealed: sealedSource(message.id), originalSealed: sealedSource(original.originalZ01.id)}
}
type CorrelationReadControl = Awaited<ReturnType<typeof createCorrelationReadControl>>
type QualifiedCorrelationReview = {cause: 'z02_end_user_identity_conflict' | 'z02_original_grid_area_conflict'; request: Record<string, unknown>}
function assertCorrelationBasisStable(current: unknown, prior: unknown, qualifiedReview?: QualifiedCorrelationReview) {
  const after = causalRecord(current), before = causalRecord(prior)
  if (!qualifiedReview) {expect(after).toEqual(before); return}
  expect(['z02_end_user_identity_conflict', 'z02_original_grid_area_conflict']).toContain(qualifiedReview.cause)
  const priorRequest = causalRecord(before.request), reviewedRequest = causalRecord(qualifiedReview.request)
  expect(reviewedRequest).toMatchObject({id: priorRequest.id, status: 'manual_review_required', blocker_code: qualifiedReview.cause})
  // Only a separately asserted own customer/grid job can supply its actual
  // review projection. Other contrasts, links and later changes stay exact.
  const projectionKeys = ['status', 'blocker_code', 'blocker_reason', 'blocker_details', 'next_required_action', 'updated_at', 'updated_by']
  const authority = (value: Record<string, unknown>) => Object.fromEntries(Object.entries(value).filter(([key]) => !projectionKeys.includes(key)))
  expect(authority(reviewedRequest)).toEqual(authority(priorRequest))
  const projection = Object.fromEntries(Object.entries(reviewedRequest).filter(([key]) => projectionKeys.includes(key)))
  expect(after.request).toEqual({...priorRequest, ...projection})
  expect({...after, request: priorRequest}).toEqual(before)
}
async function rereadCorrelationControl(f: Fixture, original: Original, control: CorrelationReadControl, qualifiedReview?: QualifiedCorrelationReview) {
  const message = await getEdielMessageById(control.message.id, {companyId: f.companyId})
  if (!message?.raw_payload) throw Error('z01_correlation_positive_source_reread_missing')
  expect(message.raw_payload).toBe(control.raw)
  assertCorrelationBasisStable(await readMatchedZ02Source(f, original, message), control.basis, qualifiedReview)
  expect(sealedSource(message.id)).toEqual(control.sealed)
  expect(sealedSource(original.originalZ01.id)).toEqual(control.originalSealed)
  await assertCorrelationNamespaces(f, original)
}
function assertCausalSourceHold(raw: string, report: unknown, decision: Awaited<ReturnType<typeof resolveCanonicalRuntimeDecisionWithRegistry>>, recorded: unknown) {
  const expected = [{code: 'RECEIVED_Z02_END_USER_ADDRESS_SOURCE_UNAVAILABLE', description: 'received_z02_end_user_address_source_unavailable'}]
  expect([decision.syntaxDecision, decision.applicationDecision, decision.functionalDecision]).toEqual(['accepted', 'manual_review', 'manual_review'])
  expect(decision.issues.map(({code, description}) => ({code, description}))).toEqual(expected)
  const stored = causalRecord(report), runtime = causalRecord(stored.canonicalRuntime)
  expect(stored).toMatchObject({canonicalRuntimeVersion: '2.5B', syntaxDecision: 'accepted', applicationDecision: 'manual_review', functionalDecision: 'manual_review'})
  expect((runtime.issues as Array<{code: string; description: string}>).map(({code, description}) => ({code, description}))).toEqual(expected)
  expect(decision.prodatProcessingDisposition?.kind).toBe('internal_review')
  expect(decision.responsePlan.some(plan => plan.family === 'APERAK')).toBe(false)
  expect(recorded).toMatchObject({owner: 'canonical-runtime-with-registry-v1', sourceHash: sha(raw), hashBound: true, clockBound: true,
    facts: {version: 1, owner: 'canonical-runtime-with-registry-v1', sourceDisposition: 'not_established', originalTenantMatch: 'matched',
      syntaxDecision: 'accepted', applicationDecision: 'manual_review', functionalDecision: 'manual_review', reasonCodes: [expected[0].code]}})
}
/** ID-03, REV4-P-14. A legal sender outside the registry: one 40/110 for the whole message (BGM 27) that names no installation or
 * customer. A known sender whose agent is not approved: a case for a person, no APERAK, also when a person tries to accept it. */
async function assertSenderRefusal(f: Fixture, original: Original, received: Awaited<ReturnType<typeof receiveZ01SupplierReply>>,
  contrast: 'legal sender' | 'transport sender', decision: Awaited<ReturnType<typeof resolveCanonicalRuntimeDecisionWithRegistry>>) {
  const unknown = contrast === 'legal sender', incoming = tokenizeEdifact(received.message.raw_payload!)
  const [application, functional, code] = unknown ? ['rejected', 'not_applicable', 'PRODAT_SENDER_TRANSPORT_MANDATE_MISSING']
    : ['manual_review', 'not_applicable', 'PRODAT_SENDER_TRANSPORT_UNDECIDED']
  expect(decision).toMatchObject({syntaxDecision: 'accepted', applicationDecision: application, functionalDecision: functional,
    issues: expect.arrayContaining([expect.objectContaining({code})])})
  expect(received.message.validation_report).toMatchObject({applicationDecision: application, functionalDecision: functional,
    canonicalRuntime: {issues: expect.arrayContaining([expect.objectContaining({code})])}})
  expect(sql(`SELECT jsonb_agg(jsonb_build_object('type',issue_type,'status',status)) FROM public.ediel_manual_review_items
    WHERE company_id=${literal(f.companyId)} AND ediel_message_id=${literal(received.id)} AND issue_type=${literal(code)}`)).toEqual([{type: code, status: 'open'}])
  const answers = () => sql<Array<{raw: string; outcome: string; route: boolean}>>(`SELECT coalesce(jsonb_agg(jsonb_build_object('raw',m.raw_payload,'outcome',m.ack_outcome,
    'route',EXISTS(SELECT FROM public.communication_routes r WHERE r.id=m.communication_route_id AND r.company_id=m.company_id AND r.is_active))),'[]')
    FROM public.ediel_messages m WHERE m.company_id=${literal(f.companyId)} AND m.related_message_id=${literal(received.id)} AND m.direction='outbound' AND m.message_family='APERAK'`)
  const jobs = () => sql(`SELECT to_jsonb(count(*)) FROM public.customer_operation_jobs j WHERE company_id=${literal(f.companyId)}
    AND job_type='apply_inbound_grid_owner_response' AND payload->>'ediel_message_id'=${literal(received.id)} AND j.status='completed'`)
  if (unknown) {
    const [answer, ...others] = answers()
    expect(others).toEqual([]); expect(answer).toMatchObject({outcome: 'negative', route: true})
    const wire = tokenizeEdifact(answer.raw), rows = (tag: string) => wire.segments.filter(own => own.tag === tag)
    expect(rows('BGM').map(own => own.raw)).toEqual(['BGM+++27'])
    expect(rows('ERC').map(own => own.raw)).toEqual(['ERC+40::260'])
    expect(rows('FTX').map(own => own.raw)).toEqual([`FTX+AAO++110::260+${PRODAT_APERAK_APPLICATION_TEXTS['110']}`])
    // Only the reference to the original (ACW). No installation, case or customer.
    expect(rows('RFF').map(own => segmentComposite(own, 1, wire.una)[0])).toEqual(['ACW'])
    for (const value of [original.wire.point, original.wire.lineReference, original.wire.customerIdentity.id]) expect(answer.raw).not.toContain(value)
    // The verified way back: to the one that sent the file, from the identity it was addressed to.
    const party = (own: typeof wire, index: number) => segmentComposite(own.segments.find(token => token.tag === 'UNB')!, index, own.una)[0]
    expect([party(wire, 2), party(wire, 3)]).toEqual([party(incoming, 3), party(incoming, 2)])
  } else {
    expect(answers()).toEqual([])
    const task = () => sql<string>(`SELECT to_jsonb(description) FROM public.customer_operation_tasks WHERE company_id=${literal(f.companyId)}
      AND task_type='ediel_answer_review' AND metadata->>'edielMessageId'=${literal(received.id)}`)
    expect(task()).toContain(`Avsändarens ombud 99999 är inte godkänt för ${original.wire.parties.legalReceiver.id}. Inget är ändrat. Kontrollera uppdraget, godkänn ombudet i aktörsregistret och kör sedan om meddelandet.`)
    expect(task()).not.toContain('Avgör svaret')
    await expect(createAckDraftForMessage({actorUserId: f.actorUserId, sourceMessageId: received.id, ackFamily: 'APERAK', outcome: 'positive'})).rejects.toThrow('ediel_existing_ack_original_read_unavailable')
    expect(answers()).toEqual([])
  }
  expect(jobs()).toBe(0)
}
async function assertCorrelationSourceRefusal(f: Fixture, original: Original, received: Awaited<ReturnType<typeof receiveZ01SupplierReply>>, contrast: CorrelationContrast, control: CorrelationReadControl) {
  const raw = received.message.raw_payload!
  assertRetainedCorrelationMail(f, received, raw)
  expect(received.tenant).toMatchObject({status: 'resolved', companyId: f.companyId})
  expect(received.pointMatch).toMatchObject({status: 'matched', entityId: f.pointId})
  expect(received.message).toMatchObject({company_id: f.companyId, environment: 'test', customer_id: f.customerId, site_id: f.siteId,
    metering_point_id: f.pointId, immutable_payload_hash: sha(raw)})
  if (contrast === 'own LI') expect(received.match).toMatchObject({status: 'missing', entityId: null, candidates: []})
  else expect(received.match).toMatchObject({status: 'matched', entityId: original.request.outbound_request_id})
  expect(sql(`SELECT jsonb_build_object('rawBound',s.raw_payload=m.raw_payload AND s.raw_payload=${literal(raw)} AND s.payload_hash=m.immutable_payload_hash,
    'clockBound',isfinite(s.source_received_at) AND s.source_received_at=m.message_received_at)
    FROM gridex_received_sources.sources s JOIN public.ediel_messages m ON m.id=s.source_message_id
    WHERE s.source_message_id=${literal(received.id)} AND s.company_id=${literal(f.companyId)} AND s.environment='test'`)).toEqual({rawBound: true, clockBound: true})
  expect(sql(`SELECT to_jsonb(r) FROM gridex_ediel_inbound_context.receipts r WHERE source_message_id=${literal(received.id)}`))
    .toMatchObject({status: 'ready', reason: null, company_id: f.companyId, environment: 'test', payload_sha256: sha(raw)})
  const basis = control.basis as {acceptedTransport: {id: string; observed_at: string}; acceptedTransportReceipt: {attemptId: string; observedAt: string}}
  expect(basis.acceptedTransportReceipt.attemptId).toBe(basis.acceptedTransport.id)
  // A negative mail received before the accepted original is a clock refusal,
  // not evidence for the deliberately changed LI/party tuple.
  expect(sql(`SELECT to_jsonb(isfinite(a.entered_at) AND isfinite(a.observed_at)
    AND a.observed_at=${literal(basis.acceptedTransport.observed_at)}::timestamptz
    AND a.observed_at=${literal(basis.acceptedTransportReceipt.observedAt)}::timestamptz
    AND a.entered_at<=a.observed_at AND a.observed_at<=s.source_received_at)
    FROM gridex_received_sources.sources s JOIN gridex_ediel_transport.attempts a
      ON a.id=${literal(basis.acceptedTransport.id)} AND a.company_id=s.company_id AND a.environment=s.environment
      AND a.message_id=${literal(original.originalZ01.id)} AND a.classification='accepted' AND a.binding->>'originalHash'=${literal(sha(original.originalZ01.raw_payload!))}
    WHERE s.source_message_id=${literal(received.id)} AND s.company_id=${literal(f.companyId)}`)).toBe(true)
  const refusal = await supabaseService.rpc('gridex_ediel_received_z02_address_source_basis_v1', {p_source_message_id: received.id, p_actor_user_id: f.actorUserId})
  expect(refusal.error).toBeNull(); expect(refusal.data).toBeNull()
  expect(await fetchReceivedZ02EndUserAddressContext({message: received.message, actorUserId: f.actorUserId})).toBeUndefined()
  const decision = await resolveCanonicalRuntimeDecisionWithRegistry(received.message, {actorUserId: f.actorUserId})
  const recorded = sql(`SELECT jsonb_build_object('owner',a.owner,'sourceHash',a.source_payload_hash,'facts',a.facts_text::jsonb,
    'hashBound',a.facts_hash=encode(sha256(convert_to(a.facts_text,'UTF8')),'hex') AND a.source_payload_hash=s.payload_hash,
    'clockBound',isfinite(a.assessed_at) AND a.assessed_at>=s.source_received_at)
    FROM gridex_received_sources.validation_assessments a JOIN gridex_received_sources.sources s ON s.source_message_id=a.source_message_id
    WHERE a.source_message_id=${literal(received.id)} AND a.company_id=${literal(f.companyId)}
      AND NOT EXISTS(SELECT FROM gridex_received_sources.validation_assessments child WHERE child.previous_assessment_id=a.id)`)
  if (contrast === 'legal sender' || contrast === 'transport sender') return assertSenderRefusal(f, original, received, contrast, decision)
  assertCausalSourceHold(raw, received.message.validation_report, decision, recorded)
  expect(readReceivedCanonicalProdatApplicationObjects(decision, received.message)).toBeNull()
  expect(readReceivedCanonicalProdatResponseValidation(decision, received.message)).toBeNull()
  expect(received.inboundResponseJobsBefore).toEqual([]); expect(received.inboundResponseJobsAfter).toEqual([])
}
function assertCausalJobRefusal(f: Fixture, original: Original, receivedId: string, jobs: unknown[], contrast: 'customer identity' | 'grid area', changed: string) {
  expect(jobs).toHaveLength(1)
  const job = causalRecord(jobs[0]), result = causalRecord(job.result)
  const code = contrast === 'customer identity' ? 'z02_end_user_identity_conflict' : 'z02_original_grid_area_conflict'
  expect(job).toMatchObject({company_id: f.companyId, customer_id: f.customerId, customer_site_id: f.siteId, operation_id: original.operationId,
    job_type: 'apply_inbound_grid_owner_response', status: 'needs_review', payload: {ediel_message_id: receivedId, customer_info_request_id: original.requestId}})
  expect(result).toMatchObject({reason: code, reason_code: code, z02_correlation_status: 'exact'})
  expect(result.z02_atomic_core_applied).not.toBe(true)
  if (contrast === 'customer identity') {
    expect(result.z02_payload_validation_status).not.toBe('valid')
    expect(result.z02_payload_validation).toMatchObject({gate: 'gridex_gate_inbound_z02_required_payload', inbound_message_id: receivedId,
      customer_info_request_id: original.requestId, line_item_id: original.wire.point, line_reference: original.wire.lineReference,
      grid_area: original.wire.gridAreaCode, measure_method: 'Z04', reason_for_transaction: original.wire.reason,
      end_user_id: changed, end_user_qualifier: 'SE2', installation_id: original.wire.point})
    if (result.z02_atomic_core !== undefined) expect(causalRecord(result.z02_atomic_core).ok).not.toBe(true)
  } else {
    expect(result).toMatchObject({z02_payload_validation_status: 'valid', z02_snapshot_freshness_status: 'valid', z02_atomic_core_applied: false,
      z02_atomic_core: {ok: false, code, gridAreaCode: changed, originalGridAreaCode: original.wire.gridAreaCode}})
  }
}
async function assertCorrelationJobRefusal(f: Fixture, original: Original, received: Awaited<ReturnType<typeof receiveZ01SupplierReply>>, contrast: 'customer identity' | 'grid area', changed: string): Promise<QualifiedCorrelationReview> {
  await assertPhysicalZ02Application(f, received, {...original.wire, gridAreaCode: contrast === 'grid area' ? changed : original.wire.gridAreaCode})
  expect(await fetchReceivedZ02EndUserAddressContext({message: received.message, actorUserId: f.actorUserId})).toBeDefined()
  const jobs = sql<unknown[]>(`SELECT coalesce(jsonb_agg(to_jsonb(j) ORDER BY id),'[]') FROM public.customer_operation_jobs j
    WHERE company_id=${literal(f.companyId)} AND job_type='apply_inbound_grid_owner_response' AND payload->>'ediel_message_id'=${literal(received.id)}`)
  assertCausalJobRefusal(f, original, received.id, jobs, contrast, changed)
  const cause = contrast === 'customer identity' ? 'z02_end_user_identity_conflict' : 'z02_original_grid_area_conflict'
  const request = causalRecord(ownRequest(f, original))
  expect(request).toMatchObject({id: original.requestId, status: 'manual_review_required', blocker_code: cause})
  return {cause, request}
}
function assertCausalReceiverHold(f: Fixture, intake: CorrelationIntake, birthErrors: unknown[], receipt: unknown) {
  expect(intake.tenant).toMatchObject({status: 'ambiguous', companyId: null, source: null, confidence: 0,
    reasons: ['Juridisk mottagare, teknisk transportidentitet och tenantkontext är inte entydigt verifierade; inga lokala objektfel skapas.']})
  expect(intake.tenant.evidence.filter(item => item.source === 'verified_legal_identity' && item.companyId === f.companyId)).toEqual([])
  if (intake.id) {
    expect(birthErrors).toEqual([])
    expect(receipt).toMatchObject({source_message_id: intake.id, company_id: f.companyId, environment: 'test', direction: 'inbound',
      status: 'held', reason: 'ediel_inbound_legal_context_required', payload_sha256: sha(intake.mailbox.parsed.rawPayload)})
  } else {
    expect(birthErrors).toEqual([{code: 'P0001', message: 'ediel_inbound_legal_context_required'}])
    expect(receipt).toBeNull()
  }
}
async function assertCorrelationReceiverRefusal(f: Fixture, original: Original, raw: string) {
  const warnings = vi.spyOn(console, 'warn')
  let intake: CorrelationIntake, birthErrors: Array<{code: unknown; message: unknown}>
  try {
    intake = await attemptZ01SupplierMailIntake(f, raw)
    birthErrors = warnings.mock.calls.filter(call => call[0] === '[inbound-mail] Kunde inte skapa/uppdatera inbound ediel_message' || call[0] === '[inbound-mail] ediel_message_birth_check_refused')
      .map(call => {const error = causalRecord(call[1]); return {code: error.code, message: error.message ?? error.reason}})
  } finally {warnings.mockRestore()}
  assertRetainedCorrelationMail(f, intake, raw)
  expect(intake.match).toMatchObject({status: 'matched', entityId: original.request.outbound_request_id})
  expect(intake.pointMatch).toMatchObject({status: 'matched', entityId: f.pointId})
  const receipt = intake.id ? sql(`SELECT to_jsonb(r) FROM gridex_ediel_inbound_context.receipts r WHERE source_message_id=${literal(intake.id)}`) : null
  assertCausalReceiverHold(f, intake, birthErrors, receipt)
  if (intake.id) {
    const message = await processInboundEdielMessage({actorUserId: f.actorUserId, edielMessageId: intake.id})
    expect(message).toMatchObject({id: intake.id, company_id: f.companyId, raw_payload: raw, immutable_payload_hash: sha(raw),
      tenant_resolution_status: 'tenant_ambiguous', processing_status: 'routing_unresolved', business_match_status: 'business_blocked'})
    expect(message.validation_report).not.toHaveProperty('canonicalRuntimeVersion')
    expect(sql(`SELECT jsonb_build_object('assessments',(SELECT count(*) FROM gridex_received_sources.validation_assessments WHERE source_message_id=${literal(intake.id)}),
      'jobs',(SELECT count(*) FROM public.customer_operation_jobs WHERE payload->>'ediel_message_id'=${literal(intake.id)}),
      'routingEvent',(SELECT count(*) FROM public.ediel_message_events WHERE ediel_message_id=${literal(intake.id)}
        AND payload->>'tenantResolutionStatus'='tenant_ambiguous' AND payload->>'ackDecision'='no_negative_contrl_for_routing_unresolved'))`))
      .toEqual({assessments: 0, jobs: 0, routingEvent: 1})
  } else expect(sql(`SELECT to_jsonb(count(*)) FROM public.ediel_messages WHERE inbound_email_message_id=${literal(intake.mailbox.inboundEmailMessageId)}`)).toBe(0)
}

describe.each(['L', 'LK'] as const)('actual SUPPLIER Z01%s information chain', variant => {
  it('normal operation, immutable DDQ source, SMTP projection and parallel watches never activate supply', async () => {
    const f = await createZ01SupplierNativeFixture(variant, provider), before = activation(f)
    vi.stubEnv('GRIDEX_AUTOMATION_USER_ID', f.actorUserId)
    const original = await originateZ01SupplierRequest(f), m = ownSource(f, original)
    expect(original.sendResult.status).toBe('sent')
    expect(original.wire).toMatchObject({subtype: variant, reason: variant === 'L' ? 'Z22' : 'Z23', point: f.external,
      customerIdentity: f.customerIdentity, gridAreaCode: f.gridAreaCode})
    expect(original.wire.envelope.applicationReference).toBe('23-DDQ-PRODAT')
    expect(original.wire.agreedStartMinute.slice(0, 8)).toBe(f.requestedStartDate.replaceAll('-', ''))
    expect(original.originalZ01).toMatchObject({direction: 'outbound', environment: 'test', message_family: 'PRODAT', message_code: 'Z01'})
    expect(original.originalZ01).toMatchObject({immutable_payload_hash: sha(original.originalZ01.raw_payload!)})
    expect(ownRequest(f, original)).toMatchObject({id: original.requestId, status: 'waiting_for_z02', response_ediel_message_id: null})
    expect(m.message_sent_at).not.toBeNull(); expect(m.ack_due_at).not.toBeNull(); expect(m.business_response_due_at).not.toBeNull()
    const accepted = sql<{observedAt: string; plan: {offset: number; unit: string; anchor: string}}>(`SELECT
      jsonb_build_object('observedAt',observed_at,'plan',binding->'technicalExpectationPlan')
      FROM gridex_ediel_transport.attempts WHERE company_id=${literal(f.companyId)} AND message_id=${literal(original.originalZ01.id)}
      AND classification='accepted' ORDER BY observed_at,id LIMIT 1`)
    expect(accepted.plan).toMatchObject({unit: 'minutes', anchor: 'actual_accepted_smtp_observed_at'})
    expect(accepted.plan.offset).toBeGreaterThan(0)
    expect(Date.parse(m.message_sent_at!)).toBe(Date.parse(accepted.observedAt))
    expect(Date.parse(m.ack_due_at!)).toBe(Date.parse(accepted.observedAt) + accepted.plan.offset * 60000)
    expect(Date.parse(m.contrl_due_at!)).toBe(Date.parse(m.ack_due_at!))
    const pending = await watches(f, original)
    expect(pending).toHaveLength(1); expect(pending[0]).toMatchObject({source_message_id: original.originalZ01.id, expected_code: 'Z02', status: 'pending'})
    expect(Date.parse(String(pending[0].metadata.anchorAt))).toBe(Date.parse(m.message_sent_at!))
    expect(pending[0].due_at).toBe(m.business_response_due_at)
    expect(coreApplications(f, original.requestId)).toBe(0); expect(activation(f)).toEqual(before)
  })

  it('physical CONTRL then genuine own Z02 apply without any positive APERAK or supply activation', async () => {
    const {f, original} = await sent(variant), before = activation(f), originalBytes = sealedSource(original.originalZ01.id)
    const technical = await receiveZ01SupplierReply(f, externalZ01Contrl({source: source(original), ...references()}))
    expect(technical.id).toBeTruthy(); expect(ownSource(f, original).contrl_status).toBe('received')
    expect(ownRequest(f, original).status).toBe('waiting_for_z02'); expect((await watches(f, original))[0].status).toBe('pending')
    const received = await receiveZ01SupplierReply(f, z02(f, original))
    expect(received.id).toBeTruthy()
    observeCorrelationCause(f, original, received, 'positive-own-Z02-before-effects')
    expect(ownRequest(f, original)).toMatchObject({status: 'ready_for_switch', response_ediel_message_id: received.id})
    expect(coreApplications(f, original.requestId)).toBe(1)
    expect((await watches(f, original))[0].status).toBe('fulfilled')
    expect(ownSource(f, original).aperak_status).not.toBe('received')
    expect(sql(`SELECT to_jsonb(count(*)) FROM public.ediel_inbound_cases WHERE ediel_message_id=${literal(received.id)}`)).toBe(1)
    expect(activation(f)).toEqual(before); expect(sealedSource(original.originalZ01.id)).toEqual(originalBytes)
    const applied = customerState(f), frozenReceived = sealedSource(received.id)
    await processInboundEdielMessage({actorUserId: f.actorUserId, edielMessageId: received.id})
    expect(coreApplications(f, original.requestId)).toBe(1); expect(customerState(f)).toEqual(applied)
    expect(sealedSource(received.id)).toEqual(frozenReceived); expect(sealedSource(original.originalZ01.id)).toEqual(originalBytes)
  })

  it('requested AB permits positive APERAK without fulfilling the separate Z02 watch', async () => {
    const {f, original} = await sent(variant), before = customerState(f), sealed = sealedSource(original.originalZ01.id)
    expect(original.originalZ01.raw_payload).toContain('+9+AB')
    await receiveZ01SupplierReply(f, externalZ01Aperak({source: source(original), ...references(), outcome: 'positive', documentMinute: minute()}))
    expect(ownSource(f, original).aperak_status).toBe('received')
    expect(ownRequest(f, original).status).toBe('waiting_for_z02'); expect((await watches(f, original))[0].status).toBe('pending')
    expect(coreApplications(f, original.requestId)).toBe(0); expect(customerState(f)).toEqual(before)
    expect(sealedSource(original.originalZ01.id)).toEqual(sealed)
  })

  it('actual negative object APERAK records the own rejected LI and cannot produce a Z02 application or supply', async () => {
    const {f, original} = await sent(variant), before = customerState(f)
    const received = await receiveZ01SupplierReply(f, externalZ01Aperak({source: source(original), ...references(), outcome: 'negative',
      documentMinute: minute(), error: {ercCode: '40', fieldCode: '107', text: PRODAT_APERAK_APPLICATION_TEXTS['107']}}))
    expect(ownSource(f, original).aperak_status).toBe('received')
    expect(sql(`SELECT coalesce(jsonb_agg(jsonb_build_object('ack',ack_message_id,'family',ack_family,'scope',ack_scope,
      'reference',transaction_reference,'outcome',outcome) ORDER BY id),'[]'::jsonb)
      FROM public.ediel_ack_chains WHERE company_id=${literal(f.companyId)} AND source_message_id=${literal(original.originalZ01.id)}`))
      .toEqual([{ack: received.id, family: 'APERAK', scope: 'object', reference: original.wire.lineReference, outcome: 'negative'}])
    expect(coreApplications(f, original.requestId)).toBe(0); expect(ownRequest(f, original).response_ediel_message_id).toBeNull()
    expect(customerState(f)).toEqual(before)
    // F02: the refusal is the answer to the Z01. The watch ends without an alarm and the request goes back for correction.
    expect((await watches(f, original))[0].status).toBe('rejected')
    expect(ownRequest(f, original).status).toBe('negative_aperak')
  })

  // The Z02 owner locks the request before the watch. The refusal must not wait for that lock.
  it('leaves the watch for the next run when another transaction holds the request', async () => {
    const {f, original} = await sent(variant)
    await receiveZ01SupplierReply(f, externalZ01Aperak({source: source(original), ...references(), outcome: 'negative',
      documentMinute: minute(), error: {ercCode: '40', fieldCode: '107', text: PRODAT_APERAK_APPLICATION_TEXTS['107']}}))
    const reconcile = () => sql<string>(`BEGIN; SET LOCAL lock_timeout='1s';
      UPDATE public.ediel_business_expectations SET status='pending',fulfilled_by_message_id=NULL WHERE company_id=${literal(f.companyId)} AND source_message_id=${literal(original.originalZ01.id)} AND expected_code='Z02';
      DO $$ BEGIN PERFORM gridex_business_expectations.reconcile_v1(id) FROM public.ediel_business_expectations WHERE company_id=${literal(f.companyId)} AND source_message_id=${literal(original.originalZ01.id)} AND expected_code='Z02'; END $$;
      SELECT to_jsonb(status) FROM public.ediel_business_expectations WHERE company_id=${literal(f.companyId)} AND source_message_id=${literal(original.originalZ01.id)} AND expected_code='Z02'; ROLLBACK;`)
    const holder = spawn('psql', ['postgresql://postgres:postgres@127.0.0.1:54322/postgres', '-XAtq', '-v', 'ON_ERROR_STOP=1'])
    const closed = new Promise(resolve => holder.once('close', resolve))
    try {
      const locked = new Promise<void>((resolve, reject) => {
        holder.stdout.on('data', data => {if (String(data).includes('held')) resolve()}); holder.once('error', reject)
        holder.once('close', () => reject(Error('lock_holder_closed')))
      })
      holder.stdin.write(`BEGIN; SELECT 'held' FROM public.customer_info_requests WHERE id=${literal(original.requestId)} AND company_id=${literal(f.companyId)} FOR UPDATE;\n`)
      await locked
      expect(reconcile()).toBe('pending')
    } finally {
      holder.stdin.end('ROLLBACK;\n'); await closed
    }
    expect(reconcile()).toBe('rejected')
  })

  // F02: a late Z02 never revives a refused Z01, neither when it is valid nor when a later gate would refuse it.
  it.each([['valid', false], ['wrong grid area', true]] as const)('a late Z02 (%s) after the refusal applies nothing and leaves the corrected Z01 waiting', async (_label, wrongArea) => {
    const {f, original} = await sent(variant)
    const wrong = wrongArea ? await ensureZ01SupplierKnownWrongGridArea(f) : null
    await receiveZ01SupplierReply(f, externalZ01Aperak({source: source(original), ...references(), outcome: 'negative',
      documentMinute: minute(), error: {ercCode: '40', fieldCode: '107', text: PRODAT_APERAK_APPLICATION_TEXTS['107']}}))
    expect(ownRequest(f, original).status).toBe('negative_aperak')
    const before = customerState(f), refused = ownRequest(f, original)
    const late = (own: Original) => receiveZ01SupplierReply(f, z02(f, own, wrong ? {gridAreaCode: wrong.gridAreaCode} : {}))
    const tasks = () => sql<number>(`SELECT to_jsonb(count(*)) FROM public.customer_operation_tasks WHERE company_id=${literal(f.companyId)}
      AND customer_id=${literal(f.customerId)} AND status='open' AND metadata->>'customerInfoRequestId'=${literal(original.requestId)} AND metadata->>'sourceId' LIKE 'z02-after-refusal:%'`)
    const switchJobs = () => sql<number>(`SELECT to_jsonb(count(*)) FROM public.customer_operation_jobs WHERE company_id=${literal(f.companyId)} AND job_type='start_supplier_switch'`)
    const jobs = switchJobs()
    const first = await late(original)
    expect(ownRequest(f, original)).toEqual(refused); expect(coreApplications(f, original.requestId)).toBe(0)
    expect(customerState(f)).toEqual(before); expect(tasks()).toBe(1); expect(switchJobs()).toBe(jobs)
    await processInboundEdielMessage({actorUserId: f.actorUserId, edielMessageId: first.id}); expect(tasks()).toBe(1)

    // The address was saved just before, so an automatic job already waits. It sends nothing and does not take over the handler's request.
    const automatic = await enqueueCustomerDataRequestAutomation({companyId: f.companyId, customerId: f.customerId,
      siteId: f.siteId, meteringPointId: f.pointId, actorUserId: f.actorUserId, source: 'synthetic_z01_native_saved_site'})
    // The handler's corrected Z01 is a new request with new references. The old answer does not touch it.
    const corrected = await originateZ01SupplierRequest(f, undefined, true)
    expect(corrected.requestId).not.toBe(original.requestId)
    expect(corrected.wire.lineReference).not.toBe(original.wire.lineReference)
    expect(corrected.wire.documentReference).not.toBe(original.wire.documentReference)
    expect(corrected.originalZ01.interchange_reference).not.toBe(original.originalZ01.interchange_reference)
    expect(sql(`SELECT jsonb_build_object('status',status,'reason',result->>'reason') FROM public.customer_operation_jobs WHERE id=${literal(automatic.id)} AND company_id=${literal(f.companyId)}`))
      .toEqual({status: 'needs_review', reason: 'negative_aperak'})
    expect(sql(`SELECT to_jsonb(count(*)) FROM public.ediel_messages WHERE company_id=${literal(f.companyId)} AND message_code='Z01'`)).toBe(2)
    const waiting = ownRequest(f, corrected)
    await late(original)
    expect(ownRequest(f, corrected)).toEqual(waiting); expect((await watches(f, corrected))[0].status).toBe('pending')
    expect(ownRequest(f, original)).toEqual(refused); expect(coreApplications(f, original.requestId)).toBe(0); expect(tasks()).toBe(2)
    if (!wrongArea) {
      await receiveZ01SupplierReply(f, z02(f, corrected))
      expect(ownRequest(f, corrected).status).toBe('ready_for_switch'); expect(ownRequest(f, original)).toEqual(refused)
    }
  })

  it.each([
    ['own LI', {lineReference: 'UNRELATED-Z01-OWN-LI'}],
    ['legal sender', {legalSender: '99999'}],
    ['legal receiver', {legalReceiver: '99999'}],
    ['transport sender', {transportSender: '99999'}],
    ['transport receiver', {transportReceiver: '99999'}],
    // Declared synthetic counterparty identity, not another local authority.
    ['customer identity', {customerIdentity: {id: '199001010017', qualifier: 'SE2', agency: '260'}}],
  ] as const)('actual Z02 with wrong %s cannot borrow the sent source, alter customer state or activate supply', async (_label, override) => {
    const {f, original} = await sent(variant), before = customerState(f), sealed = sealedSource(original.originalZ01.id)
    // Every candidate starts from a genuinely sent original. A failed producer
    // stops this test; unrelated earlier refusal never counts as target proof.
    const actualOverride: ExternalZ02Overrides = override
    if (_label === 'customer identity') expect(actualOverride.customerIdentity).not.toEqual(original.wire.customerIdentity)
    const control = await createCorrelationReadControl(f, original)
    const raw = z02(f, original, actualOverride, false, control.documentMinute)
    assertCorrelationWire(control.raw, raw, _label, actualOverride)
    if (_label === 'legal receiver' || _label === 'transport receiver') {
      await assertCorrelationReceiverRefusal(f, original, raw)
      await rereadCorrelationControl(f, original, control)
    } else {
      const received = await receiveZ01SupplierReply(f, raw)
      observeCorrelationCause(f, original, received, _label)
      if (_label === 'customer identity') {
        const qualifiedReview = await assertCorrelationJobRefusal(f, original, received, _label, override.customerIdentity.id)
        await rereadCorrelationControl(f, original, control, qualifiedReview)
      } else {
        await assertCorrelationSourceRefusal(f, original, received, _label, control)
        await rereadCorrelationControl(f, original, control)
      }
    }
    expect(coreApplications(f, original.requestId)).toBe(0)
    expect(ownRequest(f, original).response_ediel_message_id).toBeNull()
    expect(customerState(f)).toEqual(before); expect(sealedSource(original.originalZ01.id)).toEqual(sealed)
  })

  it('a different genuinely existing GS1 object cannot borrow the own Z01 source or affect either company', async () => {
    const {f, original} = await sent(variant), other = await createZ01SupplierNativeFixture(variant, provider)
    const before = customerState(f), otherBefore = customerState(other), sealed = sealedSource(original.originalZ01.id)
    expect(other.external).not.toBe(original.wire.point)
    const control = await createMatchedZ02ReadControl(f, original, 'point')
    const received = await receiveZ01SupplierReply(f, z02(f, original, {point: other.external}, false, control.documentMinute))
    observeCorrelationCause(f, original, received, 'existing GS1 object')
    await assertPhysicalZ02GuidanceWithSelectedReadRefusal(f, received, {...original.wire, point: other.external}, control)
    expect(coreApplications(f, original.requestId)).toBe(0)
    expect(ownRequest(f, original).response_ediel_message_id).toBeNull()
    expect(customerState(f)).toEqual(before); expect(customerState(other)).toEqual(otherBefore)
    expect(sealedSource(original.originalZ01.id)).toEqual(sealed)
  })

  it('a different LIN identity agency cannot borrow the exact own object and source', async () => {
    const {f, original} = await sent(variant), before = customerState(f), sealed = sealedSource(original.originalZ01.id)
    const identityAgency = original.wire.identityAgency === '9' ? '89' : '9'
    expect(['9', '89']).toContain(original.wire.identityAgency)
    expect(identityAgency).not.toBe(original.wire.identityAgency)
    const control = await createMatchedZ02ReadControl(f, original, 'identityAgency')
    const received = await receiveZ01SupplierReply(f, z02(f, original, {identityAgency}, false, control.documentMinute))
    observeCorrelationCause(f, original, received, 'lawful identity agency')
    await assertPhysicalZ02GuidanceWithSelectedReadRefusal(f, received, {...original.wire, identityAgency}, control)
    expect(coreApplications(f, original.requestId)).toBe(0)
    expect(ownRequest(f, original).response_ediel_message_id).toBeNull()
    expect(customerState(f)).toEqual(before); expect(sealedSource(original.originalZ01.id)).toEqual(sealed)
  })

  it('the opposite Z22/Z23 subtype cannot borrow the own source with the same object, LI and parties', async () => {
    const {f, original} = await sent(variant), before = customerState(f), sealed = sealedSource(original.originalZ01.id)
    const reason = variant === 'L' ? 'Z23' : 'Z22'
    expect(reason).not.toBe(original.wire.reason)
    const control = await createMatchedZ02ReadControl(f, original, 'reason')
    const received = await receiveZ01SupplierReply(f, z02(f, original, {reason}, false, control.documentMinute))
    observeCorrelationCause(f, original, received, 'opposite legal subtype')
    await assertPhysicalZ02GuidanceWithSelectedReadRefusal(f, received, {...original.wire, reason}, control)
    expect(coreApplications(f, original.requestId)).toBe(0)
    expect(ownRequest(f, original).response_ediel_message_id).toBeNull()
    expect(customerState(f)).toEqual(before); expect(sealedSource(original.originalZ01.id)).toEqual(sealed)
  })

  it('a known distinct grid area in the same price area cannot replace field260 of the own original Z01', async () => {
    const {f, original} = await sent(variant), sealed = sealedSource(original.originalZ01.id)
    const wrong = await ensureZ01SupplierKnownWrongGridArea(f), before = customerState(f)
    expect(wrong.gridAreaCode).not.toBe(original.wire.gridAreaCode)
    expect(wrong.after).toEqual(wrong.before)
    const control = await createCorrelationReadControl(f, original), override = {gridAreaCode: wrong.gridAreaCode}
    const raw = z02(f, original, override, false, control.documentMinute)
    assertCorrelationWire(control.raw, raw, 'grid area', override)
    const received = await receiveZ01SupplierReply(f, raw)
    observeCorrelationCause(f, original, received, 'known same-price original area')
    await assertPhysicalZ02Application(f, received, {...original.wire, gridAreaCode: wrong.gridAreaCode})
    const qualifiedReview = await assertCorrelationJobRefusal(f, original, received, 'grid area', wrong.gridAreaCode)
    await rereadCorrelationControl(f, original, control, qualifiedReview)
    expect(coreApplications(f, original.requestId)).toBe(0)
    expect(ownRequest(f, original).response_ediel_message_id).toBeNull()
    expect(customerState(f)).toEqual(before); expect(sealedSource(original.originalZ01.id)).toEqual(sealed)
  })

  it('actual inbound Z02 missing mandatory 217 cannot apply any information or activate supply', async () => {
    const {f, original} = await sent(variant), before = customerState(f)
    const received = await receiveZ01SupplierReply(f, z02(f, original, {}, true))
    const decision = await resolveCanonicalRuntimeDecisionWithRegistry(received.message, {actorUserId: f.actorUserId})
    expect(decision.issues.some(issue => issue.prodatDiagnostic?.kind === 'field'
      && issue.prodatDiagnostic.fieldNumber === '217' && issue.prodatDiagnostic.errorKind === 'missing'), JSON.stringify(decision.issues)).toBe(true)
    expect(coreApplications(f, original.requestId)).toBe(0)
    expect(ownRequest(f, original).response_ediel_message_id).toBeNull(); expect(customerState(f)).toEqual(before)
  })

  it('full source-derived Z01 in the prohibited inbound SUPPLIER direction cannot execute customer or supply effects', async () => {
    const {f, original} = await sent(variant), before = customerState(f), wire = tokenizeEdifact(original.originalZ01.raw_payload!)
    const envelope = original.wire.envelope, parties = original.wire.parties
    const body = wire.segments.filter(segment => !['UNB', 'UNH', 'UNT', 'UNZ'].includes(segment.tag)).map(segment => {
      if (segment.tag === 'NAD' && segmentComposite(segment, 1, wire.una)[0] === 'FR') return originalAckLegalNadSegment('FR', parties.legalReceiver)
      if (segment.tag === 'NAD' && segmentComposite(segment, 1, wire.una)[0] === 'DO') return originalAckLegalNadSegment('DO', parties.legalSender)
      return segment.raw
    })
    const raw = EdifactEnvelopeCodec.encode({sender: envelope.receiver!, receiver: envelope.sender!,
      senderQualifier: envelope.receiverQualifier, receiverQualifier: envelope.senderQualifier,
      senderSubAddress: envelope.receiverSubAddress, receiverSubAddress: envelope.senderSubAddress,
      applicationReference: envelope.applicationReference, environment: 'test', acknowledgementRequest: true,
      ...references(), messages: [{messageReference: references().messageReference,
        messageTypeToken: original.wire.messageTypeToken, businessSegments: body}]})
    const sealed = sealedSource(original.originalZ01.id), calls = external.send.mock.calls.length
    const outboundBefore = sql(`SELECT to_jsonb(count(*)) FROM public.ediel_messages
      WHERE company_id=${literal(f.companyId)} AND direction='outbound'`)
    // Observe the actual production warning without replacing its behavior.
    // This catalog has no inbound Z01 profile, so a received original cannot
    // lawfully be born. Its processor is not reached on this refusal branch.
    const warnings = vi.spyOn(console, 'warn')
    const received = await attemptZ01SupplierMailIntake(f, raw)
    expect(received.id).toBeNull()
    expect(received.tenant).toMatchObject({status: 'ambiguous', companyId: null})
    expect(received.tenant.evidence.some(e => e.companyId === f.companyId && e.source === 'verified_legal_identity')).toBe(false)
    const retained = sql<{company: string; environment: string; raw: string; receivedAt: string; effectiveDate: string; parseId: string; parseRaw: string; parseCode: string}>(`SELECT
      jsonb_build_object('company',m.company_id,'environment',m.environment,'raw',m.raw_edifact_payload,
        'receivedAt',m.received_at,'effectiveDate',m.received_at::date,'parseId',p.id,'parseRaw',p.raw_payload,'parseCode',p.message_code)
      FROM public.inbound_email_messages m JOIN public.inbound_ediel_parse_results p
        ON p.inbound_email_message_id=m.id AND p.company_id=m.company_id
      WHERE m.id=${literal(received.mailbox.inboundEmailMessageId)} AND m.company_id=${literal(f.companyId)}
        AND p.id=${literal(received.mailbox.parseResultId)}`)
    expect(retained).toMatchObject({company: f.companyId, environment: 'test', raw,
      parseId: received.mailbox.parseResultId, parseRaw: raw, parseCode: 'Z01'})
    expect(sha(retained.raw)).toBe(received.mailbox.sourcePayloadHash)
    // The physical receiver is our real SUPPLIER, whereas canonical incoming
    // Z01 requires a grid owner. Prove the identity separately; the declared
    // company adapter probe above does not turn this tenant hold into admission.
    const receiver = await resolveCanonicalTenantEdielIdentityWithEvidence({companyId: f.companyId,
      environment: 'test', asOf: retained.receivedAt, requireExactCounts: true})
    expect(receiver.evidence.completeness).toBe('exact_count')
    expect(receiver.identity).toMatchObject({companyId: f.companyId, environment: 'test',
      legalEdielId: parties.legalSender.id, transportEdielId: envelope.sender})
    expect(receiver.identity.roleCodes).toContain('electricity_supplier')
    expect(receiver.identity.roleCodes).not.toContain('grid_owner')
    expect(canonicalProdatProfileForMessage('Z01')?.receiverRole).toBe('grid_owner')
    const refusal = warnings.mock.calls.filter(([label]) => label === '[inbound-mail] ediel_message_birth_check_refused')
    expect(refusal, 'The real intake must expose this exact direction-specific catalog refusal').toHaveLength(1)
    expect(refusal[0][1]).toMatchObject({code: '23514',
      reason: `canonical_inbound_rule_profile_resolution_failed:PRODAT:Z01:${retained.effectiveDate}:0`})
    warnings.mockRestore()
    const catalog = sql<{inbound: number; outbound: number}>(`SELECT jsonb_build_object(
      'inbound',count(*) FILTER(WHERE mp.direction IN('inbound','both')),
      'outbound',count(*) FILTER(WHERE mp.direction IN('outbound','both')))
      FROM public.ediel_message_profiles mp JOIN public.ediel_rule_packs rp ON rp.id=mp.rule_pack_id
      WHERE mp.is_enabled AND mp.profile->>'family'='PRODAT' AND mp.message_code='Z01'
        AND rp.status IN('active','future') AND rp.valid_from<=${literal(retained.effectiveDate)}::date
        AND (rp.valid_to IS NULL OR rp.valid_to>=${literal(retained.effectiveDate)}::date)`)
    expect(catalog.inbound).toBe(0); expect(catalog.outbound).toBeGreaterThan(0)
    const envelopeSyntax = validateEdifactEnvelope(retained.raw), grammar = validateUnsmGrammar(retained.raw)
    expect(envelopeSyntax.syntaxOk, JSON.stringify(envelopeSyntax.issues)).toBe(true)
    expect(grammar.qualification).toBe('qualified'); expect(grammar.syntaxOk, JSON.stringify(grammar.issues)).toBe(true)
    expect(grammar.sources).toHaveLength(1)
    expect(grammar.sources).toEqual(validateUnsmGrammar(original.originalZ01.raw_payload!).sources)
    const canonical = parseCanonicalEdielPayload({rawPayload: retained.raw, direction: 'inbound', standardHint: 'edifact'})
    expect(canonical).toMatchObject({family: 'PRODAT', messageCode: 'Z01', subtype: original.wire.reason,
      applicationReference: original.wire.parties.applicationReference})
    // The same public source guard used by the registry runtime establishes
    // the exact policy cause from retained raw/date; this is a detached raw
    // assessment, without a fabricated received row or admitted capability.
    await expect(resolveCanonicalRulePack({family: 'PRODAT', messageCode: canonical.messageCode!,
      transactionSubtype: canonical.subtype, applicationReference: canonical.applicationReference,
      direction: 'inbound', businessDate: stockholmBusinessDate(new Date(retained.receivedAt))}))
      .rejects.toThrow('canonical_source_direction_not_allowed:Z01:inbound:outbound')
    expect(sql(`SELECT to_jsonb(count(*)) FROM public.ediel_messages WHERE company_id=${literal(f.companyId)}
      AND direction='inbound' AND inbound_email_message_id=${literal(received.mailbox.inboundEmailMessageId)}`)).toBe(0)
    expect(coreApplications(f, original.requestId)).toBe(0)
    expect(ownRequest(f, original).response_ediel_message_id).toBeNull()
    expect(sql(`SELECT to_jsonb(count(*)) FROM public.ediel_messages
      WHERE company_id=${literal(f.companyId)} AND direction='outbound'`)).toEqual(outboundBefore)
    expect(customerState(f)).toEqual(before); expect(sealedSource(original.originalZ01.id)).toEqual(sealed)
    expect(external.send.mock.calls.length).toBe(calls)
  })

  it('native immutable original rejects raw-byte mutation and preserves all customer state', async () => {
    const {f, original} = await sent(variant), before = customerState(f), sealed = sealedSource(original.originalZ01.id)
    const changed = original.originalZ01.raw_payload!.replace('BGM+Z01', 'BGM+Z02')
    expect(changed).not.toBe(original.originalZ01.raw_payload)
    expect(() => sql(`UPDATE public.ediel_messages SET raw_payload=${literal(changed)} WHERE id=${literal(original.originalZ01.id)}`))
      .toThrow(/immutable|original|sealed/)
    expect(customerState(f)).toEqual(before); expect(sealedSource(original.originalZ01.id)).toEqual(sealed)
  })

  it('current acting SUPPLIER role revocation refuses fresh Z01 origination rather than using old authority', async () => {
    const f = await createZ01SupplierNativeFixture(variant, provider), before = customerState(f)
    vi.stubEnv('GRIDEX_AUTOMATION_USER_ID', f.actorUserId)
    sql(`UPDATE public.tenant_actor_roles SET valid_to=clock_timestamp() WHERE company_id=${literal(f.companyId)} AND environment='test' AND actor_id=${literal(f.actorUserId)} AND role_code='electricity_supplier'`)
    const startedAt = new Date().toISOString()
    await expect(originateZ01SupplierRequest(f)).rejects.toThrow(/tenant_market_roles_missing/)
    const finishedAt = new Date().toISOString()
    expect(sql(`SELECT to_jsonb(count(*)) FROM public.ediel_messages WHERE company_id=${literal(f.companyId)} AND direction='outbound'`)).toBe(0)
    expect(external.send).not.toHaveBeenCalled()
    assertZ01RolePreparationOnly(f, before, customerState(f), {startedAt, finishedAt})
  })

  it('public authorization-document archive and linked POA revocation refuse a fresh information request', async () => {
    const f = await createZ01SupplierNativeFixture(variant, provider)
    const operator = await createBilateralSourceOperator(f.companyId, ['customers.read', 'customers.write', 'operations.read', 'operations.write'])
    // Declare this disposable caller's actual company write role. Permission
    // keys alone do not satisfy the existing restrictive document-update RLS.
    expect(sql(`WITH changed AS (UPDATE public.company_memberships SET membership_role='operations'
      WHERE company_id=${literal(f.companyId)} AND user_id=${literal(operator.id)}
      AND status='active' AND is_active RETURNING user_id) SELECT to_jsonb(count(*)) FROM changed`)).toBe(1)
    const writeContext = await operator.client.rpc('gridex_can_write_company', {p_company_id: f.companyId})
    expect(writeContext.error).toBeNull(); expect(writeContext.data).toBe(true)
    const revoked = await archiveCustomerAuthorizationDocument(operator.client, {documentId: f.authorizationDocumentId,
      reason: 'Synthetic current-authority refusal control', revokeLinkedPowerOfAttorney: true})
    expect(revoked.documentAfter.status).toBe('archived'); expect(revoked.revokedPowerOfAttorney?.status).toBe('revoked')
    const before = customerState(f)
    vi.stubEnv('GRIDEX_AUTOMATION_USER_ID', f.actorUserId)
    await expect(originateZ01SupplierRequest(f)).rejects.toThrow('missing_power_of_attorney')
    const blocked = sql<{id: string; status: string; blockerCode: string; operationId: string}[]>(`SELECT
      coalesce(jsonb_agg(jsonb_build_object('id',id,'status',status,'blockerCode',blocker_code,'operationId',operation_id) ORDER BY id),'[]'::jsonb)
      FROM public.customer_info_requests WHERE company_id=${literal(f.companyId)} AND customer_id=${literal(f.customerId)} AND site_id=${literal(f.siteId)}`)
    expect(blocked).toHaveLength(1)
    expect(blocked[0]).toMatchObject({status: 'missing_authorization', blockerCode: 'missing_power_of_attorney'})
    expect(blocked[0].operationId).toMatch(/^[a-f0-9-]{36}$/)
    expect(sql(`SELECT to_jsonb(count(*)) FROM public.customer_info_request_events
      WHERE company_id=${literal(f.companyId)} AND customer_info_request_id=${literal(blocked[0].id)}
      AND event_type='blocked_missing_authorization'`)).toBe(1)
    expect(sql(`SELECT to_jsonb(count(*)) FROM public.ediel_messages WHERE company_id=${literal(f.companyId)} AND direction='outbound'`)).toBe(0)
    expect(external.send).not.toHaveBeenCalled(); expect(customerState(f)).toEqual(before)
  })

  it('real duplicate enqueue retains one operation, source and physical send', async () => {
    const f = await createZ01SupplierNativeFixture(variant, provider)
    vi.stubEnv('GRIDEX_AUTOMATION_USER_ID', f.actorUserId)
    let duplicate: Awaited<ReturnType<typeof enqueueCustomerDataRequestAutomation>> | undefined
    const original = await originateZ01SupplierRequest(f, async queued => {
      const beforeRetry = customerState(f)
      expect(sql(`SELECT to_jsonb(j.status) FROM public.customer_operation_jobs j
        WHERE id=${literal(queued.id)} AND company_id=${literal(f.companyId)}`)).toBe('queued')
      expect(external.send).not.toHaveBeenCalled()
      duplicate = await enqueueCustomerDataRequestAutomation({companyId: f.companyId, customerId: f.customerId,
        siteId: f.siteId, meteringPointId: f.pointId, actorUserId: f.actorUserId, source: 'synthetic_z01_native_retry'})
      expect(duplicate).toMatchObject({id: queued.id, operationId: queued.operationId, duplicate: true})
      expect(customerState(f)).toEqual(beforeRetry)
      expect(external.send).not.toHaveBeenCalled()
    })
    expect(duplicate).toMatchObject({id: original.jobId, operationId: original.operationId, duplicate: true})
    const before = customerState(f), sealed = sealedSource(original.originalZ01.id)
    expect(external.send.mock.calls.length).toBe(1)
    const calls = external.send.mock.calls.length
    await processCustomerOperationJobs({workerId: `z01-native-duplicate-${f.companyId}`, limit: 100})
    expect(sql(`SELECT to_jsonb(count(*)) FROM public.ediel_messages WHERE company_id=${literal(f.companyId)} AND message_code='Z01'`)).toBe(1)
    expect(external.send.mock.calls.length).toBe(calls); expect(customerState(f)).toEqual(before)
    expect(sealedSource(original.originalZ01.id)).toEqual(sealed)
  })

  // Two jobs with different keys. The site was saved without a metering point, the handler named it.
  it.each([['handler first', true], ['saved site first', false]] as const)('two simultaneous jobs for the same site prepare one Z01 (%s)', async (_label, handlerFirst) => {
    const f = await createZ01SupplierNativeFixture(variant, provider)
    vi.stubEnv('GRIDEX_AUTOMATION_USER_ID', f.actorUserId)
    sql(`UPDATE public.customer_authorization_documents SET metering_point_id=NULL WHERE company_id=${literal(f.companyId)} AND customer_id=${literal(f.customerId)} RETURNING to_jsonb(1)`)
    sql(`UPDATE public.powers_of_attorney SET metering_point_id=NULL WHERE company_id=${literal(f.companyId)} AND customer_id=${literal(f.customerId)} RETURNING to_jsonb(1)`)
    const points = handlerFirst ? [f.pointId, null] : [null, f.pointId]
    // The first job is the product's own, with its saved address. The second is the same job under another key.
    const first = await enqueueCustomerDataRequestAutomation({companyId: f.companyId, customerId: f.customerId,
      siteId: f.siteId, meteringPointId: f.pointId, actorUserId: f.actorUserId, source: 'synthetic_z01_native_two_jobs'})
    const operations = [first.operationId, randomUUID()]
    sql(`UPDATE public.customer_operation_jobs SET metering_point_id=${points[0] ? literal(points[0]) : 'NULL'} WHERE company_id=${literal(f.companyId)} AND id=${literal(first.id)} RETURNING to_jsonb(1)`)
    sql(`INSERT INTO public.customer_operation_jobs(company_id,customer_id,customer_site_id,metering_point_id,operation_id,job_type,status,idempotency_key,created_by,payload,request_snapshot,priority)
      SELECT company_id,customer_id,customer_site_id,${points[1] ? literal(points[1]) : 'NULL'},${literal(operations[1])},job_type,'queued',idempotency_key||':second',created_by,payload,request_snapshot,priority
      FROM public.customer_operation_jobs WHERE company_id=${literal(f.companyId)} AND id=${literal(first.id)} RETURNING to_jsonb(1)`)
    const results = () => sql<Array<{status: string; reason: string | null}>>(`SELECT jsonb_agg(jsonb_build_object('status',status,'reason',result->>'reason') ORDER BY status) FROM public.customer_operation_jobs
      WHERE company_id=${literal(f.companyId)} AND operation_id IN (${operations.map(literal).join(',')})`)
    const requests = () => sql<string[]>(`SELECT jsonb_agg(status) FROM public.customer_info_requests WHERE company_id=${literal(f.companyId)}`)
    // The queue is shared and oldest first. Due retries of earlier cases would otherwise occupy both workers.
    sql(`WITH parked AS (UPDATE public.customer_operation_jobs SET run_after=now()+interval '1 day' WHERE company_id<>${literal(f.companyId)} AND status='queued' RETURNING 1) SELECT to_jsonb(count(*)) FROM parked`)
    await Promise.all([processCustomerOperationJobs({workerId: 'z01-native-a', limit: 1}), processCustomerOperationJobs({workerId: 'z01-native-b', limit: 1})])
    // The signed contract names the metering point, so the job without one has no authorization of its own.
    // Reaching the request first it stops there, and the other job takes over the same request when it runs again.
    // The two workers race, so either may come first. There is never a second request.
    expect(requests()).toHaveLength(1)
    sql(`UPDATE public.customer_operation_jobs SET run_after=now() WHERE company_id=${literal(f.companyId)} AND status='queued' RETURNING to_jsonb(1)`)
    await processCustomerOperationJobs({workerId: 'z01-native-c', limit: 100})
    expect(requests()).toEqual(['z01_prepared'])
    const finished = results()
    expect(finished).toHaveLength(2)
    expect(finished.filter(row => row.reason === 'z01_prepared_pending_send_guard')).toEqual([{status: 'needs_review', reason: 'z01_prepared_pending_send_guard'}])
    const other = finished.find(row => row.reason !== 'z01_prepared_pending_send_guard')!
    expect([{status: 'skipped', reason: 'z01_already_open'}, {status: 'needs_review', reason: 'missing_power_of_attorney'}]).toContainEqual(other)
    expect(sql(`SELECT to_jsonb(count(*)) FROM public.ediel_messages WHERE company_id=${literal(f.companyId)} AND message_code='Z01'`)).toBe(1)
    expect(external.send).not.toHaveBeenCalled()
  })

  it('actual foreign tenant selection and actor cannot read or process the own immutable original', async () => {
    const {f, original} = await sent(variant), foreign = await createZ01SupplierNativeFixture(variant, provider)
    const before = customerState(f), foreignBefore = customerState(foreign), sealed = sealedSource(original.originalZ01.id)
    expect(await getEdielMessageById(original.originalZ01.id, {companyId: foreign.companyId})).toBeNull()
    const received = await receiveZ01SupplierReply(f, z02(f, original))
    observeCorrelationCause(f, original, received, 'foreign-actor-prerequisite')
    // Establish a real own received source before attempting a different
    // company's current actor. First application and resulting state are frozen.
    const applied = customerState(f), applications = coreApplications(f, original.requestId)
    expect(applications).toBe(1)
    await expect(processInboundEdielMessage({actorUserId: foreign.actorUserId, edielMessageId: received.id}))
      .rejects.toThrow(/ediel_tenant_actor_forbidden|company_permission_required|company_membership/)
    expect(customerState(f)).toEqual(applied); expect(coreApplications(f, original.requestId)).toBe(applications)
    expect(customerState(foreign)).toEqual(foreignBefore); expect(sealedSource(original.originalZ01.id)).toEqual(sealed)
    expect(activation(f)).toEqual((before as {activation: unknown}).activation)
  })
})

it('already-correct supplier data can actually originate Z03 without any Z01 or positive APERAK gate', async () => {
  const f = await seedNormalSwitchNativeFixture({deferOriginal: true, requestedStartDate: futureNativeSupplyDate()})
  const before = activation(f), requestBefore = switchRequest(f), activatedBefore = customerActivation(f)
  expect(requestBefore.status).toBe('queued')
  const original = await prepareAndQueueEdielZ03({actorUserId: f.actorUserId, switchRequestId: f.switchId,
    communicationRouteId: f.routeId, environment: 'test'})
  expect(original).toMatchObject({direction: 'outbound', message_code: 'Z03', company_id: f.companyId})
  expect(original).toMatchObject({immutable_payload_hash: sha(original.raw_payload!)})
  expect(sql(`SELECT to_jsonb(count(*)) FROM public.ediel_messages WHERE company_id=${literal(f.companyId)} AND message_code IN('Z01','APERAK')`)).toBe(0)
  expect(sql(`SELECT to_jsonb(count(*)) FROM public.customer_info_requests WHERE company_id=${literal(f.companyId)}`)).toBe(0)
  assertOwnZ03Preparation(f, before, requestBefore, original)
  expect(customerActivation(f)).toEqual(activatedBefore); expect(external.send).not.toHaveBeenCalled()
})

it('already-correct move-in data can actually originate Z03LK without any Z01 or positive APERAK gate', async () => {
  const f = await createZ01SupplierNativeFixture('LK', provider)
  const {method} = await prepareZ01OptionalLkNetworkSuccessor(f)
  await renewNativeRequestedMethod(f, method)
  const before = activation(f)
  const requestBefore = switchRequest(f), activatedBefore = customerActivation(f)
  expect(requestBefore.status).toBe('draft')
  const original = await prepareAndQueueEdielZ03({actorUserId: f.actorUserId, switchRequestId: f.switchId,
    communicationRouteId: f.routeId, environment: 'test'})
  expect(original).toMatchObject({direction: 'outbound', message_code: 'Z03', company_id: f.companyId,
    immutable_payload_hash: sha(original.raw_payload!)})
  expect(original.raw_payload).toContain('CAV+Z23')
  expect(sql(`SELECT to_jsonb(count(*)) FROM public.ediel_messages WHERE company_id=${literal(f.companyId)} AND message_code IN('Z01','APERAK')`)).toBe(0)
  expect(sql(`SELECT to_jsonb(count(*)) FROM public.customer_info_requests WHERE company_id=${literal(f.companyId)}`)).toBe(0)
  assertOwnZ03Preparation(f, before, requestBefore, original)
  expect(customerActivation(f)).toEqual(activatedBefore); expect(external.send).not.toHaveBeenCalled()
})

// Run fresh before-original probes after the ordinary information chain.
// Their real queued operations are left genuine; no fake completion is seeded.
describe.each(['L', 'LK'] as const)('actual outbound Z01%s R/D refusal', variant => {
  it.each(['311', '312', '202', '203', '205', '206', '207', '208', '314', '209', '210', '223', '260', '261', '226',
    'END_USER_GROUP', '227', '228', '231', '232', '316', '229', '233', '234'] as const)(
    'fresh actual outbound finalizer refuses absent required/dependent %s without an original or effect', async field => {
      const f = await createZ01SupplierNativeFixture(variant, provider)
      const result = await exerciseZ01SupplierOutboundField(f, field)
      if (result.phase === 'source_bound_field_refused') {
        expect(Object.hasOwn(protectedUdSlots, field)).toBe(true)
        assertOnlyOwnUdFieldOmitted(result.rawOriginal, result.rawOmitted, field)
        expect(result.finalizerError).toContain('PRODAT_CUSTOMER_MASTERDATA_SOURCE_UNQUALIFIED')
      } else if (result.phase === 'causal_field_refused') {
        expect(['202', 'END_USER_GROUP', '229', '234']).toContain(field)
        expect(result.causalRefusal?.proof).toMatchObject({field, objectId: f.external, identityAgency: '9',
          positiveValidationAccepted: true, sameBoundSource: true, noOriginal: true, noBusinessEffects: true,
          numeric202DiagnosticProved: false, positiveFinalizationProved: false})
        expect(result.finalizerError).toContain(result.causalRefusal!.proof.causeCode)
      } else {
        // Unqualified source/evidence/duplicate precedence remains honest RED.
        expect(result.phase, JSON.stringify(result)).toBe('target_field_rejected')
      }
      expect(result.positiveValidation?.ok).toBe(true)
      expect(result.noOriginal).toBe(true); expect(result.noBusinessEffects).toBe(true)
      expect(result.after).toEqual(result.before); expect(external.send).not.toHaveBeenCalled()
    })

  it('the actual validator accepts absent optional installation parent without inventing required IT children', async () => {
    const f = await createZ01SupplierNativeFixture(variant, provider)
    const result = await exerciseZ01SupplierOutboundField(f, 'INSTALLATION_GROUP')
    expect(result.phase, JSON.stringify(result)).toBe('optional_parent_accepted')
    expect(result.positiveValidation?.ok).toBe(true)
    expect(result.noBusinessEffects).toBe(true); expect(external.send).not.toHaveBeenCalled()
  })

})

it('checks shared production intake and two separate XML routes without granting any test dispatch', async () => {
  const f = await seedNormalSwitchNativeFixture({deferOriginal: true, unqualifiedIntake: true, gridOwnerFixture: 'shared-intake', requestedStartDate: futureNativeSupplyDate(), provider})
  const before = activation(f)
  const {registry} = await withZ01SupplierCurrentNetworkPrefix(f, () => importZ01RegistryFixture(f, 'shared-intake'))
  expect(registry.verification).toEqual({actorId: f.marketActorId, routeIds: [registry.source.routeId], market: 'EL', autoSendAllowed: false})
  expect(registry.adminAfter).toEqual(registry.adminBefore)
  expect(await getGridOwner(f.gridId, {companyId: f.companyId, environment: 'test'})).toBeNull()
  expect(sql(`SELECT to_jsonb(count(*)) FROM public.ediel_messages WHERE company_id=${literal(f.companyId)} AND direction='outbound'`)).toBe(0)
  expect(activation(f)).toEqual(before)
  expect(external.send).not.toHaveBeenCalled()
})
