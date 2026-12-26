// D43.1, D43.5, SV.10: en person gör en ny begäran om energidelning (Z13S) eller avslutar ett godkänt tillstånd
// (Z18S) och lämnar meddelandet till utkorgen. Alla uppgifter kommer ur databasens underlag; saknas något
// stoppas steget med vad som saknas. Meddelandet byggs först när det lämnas, så att dagen är sändningsdagen.
import { createHash } from 'node:crypto'
import type { finalizeOutboundDraft } from '@/lib/ediel/flows/shared'
import { inferEdielFileName } from '@/lib/ediel/classify'
import { generateEdielInterchangeReference, generateEdielTransactionReference } from '@/lib/ediel/core/referenceGenerator'
import { resolveApplicationReferenceForProcess } from '@/lib/ediel/intent/applicationReferencePolicy'
import { resolveSwedishProdatCustomerIdentity } from '@/lib/ediel/prodat/customerIdentity'
import { copyReportingSelection, type ExpectedContext } from '@/lib/ediel/prodat/prodatReportingPermissionContext'
import { createProdatRegisterEvidence } from '@/lib/ediel/prodat/prodatRegisterEvidence'
import { computeOutboundAckDueAt, deriveEdielAckDefaults } from '@/lib/ediel/references'
import type { CreateEdielMessageInput, EdielMessageRow } from '@/lib/ediel/types'
import type { SharingProof, SharingTransaction } from './profileReview'
import {
  handOffSModeEndToOutbox, handOffSModeRequestToOutbox, loadEdielCapabilityActivation, prepareSModeEnd, prepareSModeRequest, sModeEffectiveAt, sModeSendOpenAt, type SModeOutboxDeps,
} from './sMode'
import { renderSModeProdat, type SModeRenderCustomer } from './sModeRender'
import { buildSModeReportingContext, sModeRouteProfileId, type SModeRequestSource, type SModeRoute } from './sModeReporting'

export type SModeActor = { companyId: string, actorUserId: string, environment: 'test' | 'production' }
export type SModeRequestDeps = {
  outbox: SModeOutboxDeps
  resolveRoute: (input: { companyId: string, environment: 'test' | 'production', receiverEdielId: string, applicationReference: string }) => Promise<SModeRoute>
  /** Redan byggt meddelande för samma steg. Ett steg ger aldrig två olika meddelanden. */
  findMessage: (companyId: string, code: 'Z13' | 'Z18', operationId: string) => Promise<EdielMessageRow | null>
  finalize: (input: Parameters<typeof finalizeOutboundDraft>[0]) => Promise<EdielMessageRow>
  markQueued: (actorUserId: string, messageId: string) => Promise<unknown>
  /** Den vanliga sändningskontrollen med begärans eget underlag. */
  sendCheck: (message: EdielMessageRow, reporting: ExpectedContext) => Promise<unknown>
}
type Draft = Pick<SModeRequestSource, 'basis' | 'fields'> & { status: 'authorized', caseId: string, reference: string, points: string[] | null, networkStart: string | null }
type EndDraft = { fields: Record<string, string>, customer: Record<string, unknown> | null,
  relation: { id: string, relation_start: string, decision_time: string, end_source: string | null, end_outbox_message_id: string | null },
  request: { customer_id: string } }
type Held = { status: 'held', missing: string[] }

const APPLICATION = resolveApplicationReferenceForProcess('metering_permission')
const text = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : null

async function rpc<T>(deps: SModeRequestDeps, name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await deps.outbox.rpc(name, args)
  if (error) throw new Error(error.message)
  return data as T
}
function authorized<T extends { status: string }>(value: T | Held): asserts value is Exclude<T, Held> {
  if (value.status === 'held') throw new Error((value as Held).missing[0] ?? 'energy_sharing_request_changed')
}
function begin(deps: SModeRequestDeps, open = sModeEffectiveAt) {
  const now = deps.outbox.now()
  if (!open(now)) throw new Error('ediel_smode_before_effective_date')
  return now
}
const args = (actor: SModeActor) => ({ p_company_id: actor.companyId, p_actor_user_id: actor.actorUserId, p_environment: actor.environment })
/** Samma steg med samma uppgifter får samma id. */
function operationId(...parts: string[]) {
  const h = createHash('sha256').update(parts.join('|')).digest('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`
}

function renderCustomer(source: Record<string, unknown> | null): SModeRenderCustomer {
  const c = source ?? {}
  if (text(c.org_number) && text(c.personal_number)) throw new Error('energy_sharing_customer_details_required')
  const identity = resolveSwedishProdatCustomerIdentity(c)
  const name = text(c.company_name) ?? text(c.full_name) ?? [text(c.first_name), text(c.last_name)].filter(Boolean).join(' ')
  const country = text(c.country) ?? text(c.country_code) ?? text(c.billing_country)
  if (!identity.id || !identity.qualifier || !name || country !== 'SE') throw new Error('energy_sharing_customer_details_required')
  return { id: identity.id, qualifier: identity.qualifier, name, country, address: text(c.street) ?? text(c.billing_street),
    postalCode: text(c.postal_code) ?? text(c.billing_postal_code), city: text(c.city) ?? text(c.billing_city) }
}

async function route(deps: SModeRequestDeps, actor: SModeActor, fields: Record<string, string>) {
  const found = await deps.resolveRoute({ companyId: actor.companyId, environment: actor.environment, receiverEdielId: fields['208'], applicationReference: APPLICATION })
  if (found.companyId !== actor.companyId || found.environment !== actor.environment || found.receiverEdielId !== fields['208']
    || found.actor.legalActorEdielId !== fields['207'] || found.applicationReference !== APPLICATION) throw new Error('energy_sharing_route_required')
  return found
}

function review(actor: SModeActor, at: string, profile: 'Z13S' | 'Z18S', fields: Record<string, string>, point: string, source: string, own: Partial<SharingProof>) {
  const scope = { tenant: actor.companyId, principal: fields['207'], counterpart: fields['208'], point, reference: fields['226'], environment: actor.environment }
  const proof = { scope, source, at, profile, edition: 'P27', role: 'DGI', purpose: 'energy_sharing', quarter: true, original: 'Z13S',
    partyAndMandateVerified: true, communicationVerified: true, permissionBasisVerified: true, direction: 'E19', agreement: '', grid: '', permission: '',
    customerPurpose: null, requested: '', fixedEnd: null, relationStart: '', decisionTime: '', ...own } satisfies SharingProof
  return { scope, tx: { profile, at, fields } as SharingTransaction, proof }
}

/** Ny begäran från ett kopplat uppdrag. En start framåt sparas och väntar; en start utanför fönstret stoppas. */
export async function createSModeRequest(deps: SModeRequestDeps, actor: SModeActor & { assignmentId: string }) {
  const at = begin(deps).toISOString()
  const draft = await rpc<Draft | Held>(deps, 'gridex_energy_sharing_z13s_draft_v1', { ...args(actor), p_assignment_id: actor.assignmentId })
  authorized(draft)
  renderCustomer(draft.basis.customer)
  const found = await route(deps, actor, draft.fields)
  if (found.actor.tenantIdentity?.legalActorId !== draft.basis.providerActorId) throw new Error('energy_sharing_route_required')
  const fields = { ...draft.fields, 226: draft.reference }
  const result = await prepareSModeRequest(deps.outbox.rpc, { ...actor, caseId: draft.caseId,
    ...review(actor, at, 'Z13S', fields, draft.points?.[0] ?? '', draft.basis.evidenceId, { direction: draft.fields['513'] as SharingProof['direction'],
      agreement: draft.basis.agreementReference ?? '', customerPurpose: draft.basis.purposeCode, requested: draft.fields['302'], fixedEnd: draft.fields['321'] ?? null,
      schedule: { frequency: draft.basis.frequency ?? '', product: draft.basis.objects[0].product }, networkStart: draft.networkStart,
      customerKind: draft.basis.customerClassification === 'private' ? 'individual' : 'legal_entity' }) })
  if (result.result !== 'recorded') throw new Error('energy_sharing_request_review_required')
  return result.data
}

type Rendered = ReturnType<typeof renderSModeProdat> & { document: string, interchange: string }
function render(input: Omit<Parameters<typeof renderSModeProdat>[0], 'documentReference' | 'interchangeReference' | 'messageReference' | 'route'>, found: SModeRoute): Rendered {
  const document = generateEdielTransactionReference(input.code), interchange = generateEdielInterchangeReference()
  return { document, interchange, ...renderSModeProdat({ ...input, documentReference: document, interchangeReference: interchange, messageReference: '1',
    route: { senderEdielId: found.senderEdielId, receiverEdielId: found.receiverEdielId!, senderSubAddress: found.senderSubAddress,
      receiverSubAddress: found.receiverMessageSubAddress ?? found.receiverSubAddress } }) }
}

async function store(deps: SModeRequestDeps, actor: SModeActor, found: SModeRoute, own: { code: 'Z13' | 'Z18', operation: string, customerId: string, reference: string,
  rendered: Rendered, binding: Record<string, string>, reporting?: ExpectedContext }) {
  const { rendered, code } = own, ack = deriveEdielAckDefaults({ family: 'PRODAT', code })
  const facts = own.reporting ? { market: 'electricity' as const, reportingPermission: copyReportingSelection({ source: own.reporting.source, objects: own.reporting.objects }) } : { market: 'electricity' as const }
  const draft: CreateEdielMessageInput = {
    actorUserId: actor.actorUserId, companyId: actor.companyId, sourceOperationId: own.operation, routeProfileId: sModeRouteProfileId(found),
    direction: 'outbound', messageStandard: 'edifact', messageFamily: 'PRODAT', messageCode: code, messageVersion: rendered.version, processType: 'metering_access',
    environment: actor.environment, testFlag: actor.environment === 'test' ? 1 : 0, status: 'prepared', transportType: 'smtp', mailbox: found.mailbox,
    senderEdielId: found.senderEdielId, senderName: found.senderName, senderSubAddress: found.senderSubAddress, receiverEdielId: found.receiverEdielId,
    receiverName: found.receiverName, receiverSubAddress: found.receiverMessageSubAddress ?? found.receiverSubAddress, receiverEmail: found.receiverEmail,
    communicationRouteId: found.route.id, customerId: own.customerId, externalReference: rendered.document, transactionReference: own.reference,
    interchangeReference: rendered.interchange, applicationReference: APPLICATION, rawPayload: rendered.raw,
    parsedPayload: { draftType: 'energy_sharing', requestedCapability: 'energy_sharing', actorRole: 'esco', ...own.binding,
      prodatEngine: { ...rendered.diagnostics, registerEvidence: createProdatRegisterEvidence({ code, rawSegments: rendered.segments, facts }) } },
    subject: `PRODAT ${code} ${rendered.document}`, fileName: inferEdielFileName({ family: 'PRODAT', code, direction: 'outbound', extension: 'edi' }), mimeType: 'application/edifact',
    ...ack, ackDueAt: computeOutboundAckDueAt(ack), syntaxCheckStatus: 'not_checked', functionalCheckStatus: 'not_checked' }
  return deps.finalize({ actorUserId: actor.actorUserId, requestType: 'metering_access', routeContext: found, draft, reportingContext: own.reporting,
    duplicateCheck: { receiverEdielId: found.receiverEdielId, messageFamily: 'PRODAT', messageCode: code, messageVersion: rendered.version } })
}

/** Lämnar en klar begäran till utkorgen. Två tryck ger ett meddelande. */
export async function sendSModeRequest(deps: SModeRequestDeps, actor: SModeActor & { requestId: string }) {
  const now = begin(deps, sModeSendOpenAt)
  const source = await rpc<SModeRequestSource | Held | { status: 'existing' }>(deps, 'gridex_energy_sharing_z13s_handoff_v1', { ...args(actor), p_request_id: actor.requestId })
  if (source.status === 'existing') return { result: 'existing' as const }
  authorized(source)
  const current = source as SModeRequestSource, { request, basis } = current, fields = { ...current.fields, 226: request.reference }
  const found = await route(deps, actor, fields), reporting = buildSModeReportingContext(current, found, now.getTime())
  const operation = operationId('Z13S', request.id, JSON.stringify(reporting.source))
  let message = request.outbox_message_id ? await deps.outbox.loadMessage(request.outbox_message_id, actor.companyId) : await deps.findMessage(actor.companyId, 'Z13', operation)
  if (!message) {
    const activation = await loadEdielCapabilityActivation(deps.outbox.rpc, { ...actor, at: now })
    const rendered = render({ code: 'Z13', fields, customer: renderCustomer(basis.customer), environment: actor.environment, generatedAt: now, activation, reporting }, found)
    message = await store(deps, actor, found, { code: 'Z13', operation, customerId: basis.customerId, reference: request.reference, rendered, binding: { sModeRequestId: request.id }, reporting })
  }
  const handed = await handOffSModeRequestToOutbox({ ...deps.outbox, renderedSendCheck: own => deps.sendCheck(own, reporting) }, { ...actor, preparedMessageId: message.id })
  if (handed.result === 'held') throw new Error('energy_sharing_request_held')
  if (handed.result === 'sent') await deps.markQueued(actor.actorUserId, message.id)
  return { result: handed.result, messageId: message.id }
}

/** Avslutar ett godkänt tillstånd och lämnar avslutet till utkorgen. Utan orsak fortsätter ett avslut som redan är sparat. */
export async function sendSModeEnd(deps: SModeRequestDeps, actor: SModeActor & { relationId: string, reason: string | null }) {
  const now = begin(deps, sModeSendOpenAt)
  const draft = await rpc<EndDraft>(deps, 'gridex_energy_sharing_z18s_draft_v1', { ...args(actor), p_relation_id: actor.relationId, p_reason: actor.reason })
  const { fields, relation } = draft, customer = renderCustomer(draft.customer)
  const found = await route(deps, actor, fields)
  if (relation.end_source === null) {
    const result = await prepareSModeEnd(deps.outbox.rpc, { ...actor, ...review(actor, now.toISOString(), 'Z18S', fields, fields['209'], relation.id, { grid: fields['260'], permission: fields['325'],
      relationStart: relation.relation_start, decisionTime: relation.decision_time, termination: { reason: fields['324'], time: fields['327'], status: 'A75' } }) })
    if (result.result !== 'recorded') throw new Error('energy_sharing_end_review_required')
  }
  const operation = operationId('Z18S', relation.id, fields['226'], fields['327'], found.route.id)
  let message = relation.end_outbox_message_id ? await deps.outbox.loadMessage(relation.end_outbox_message_id, actor.companyId) : await deps.findMessage(actor.companyId, 'Z18', operation)
  if (!message) {
    const activation = await loadEdielCapabilityActivation(deps.outbox.rpc, { ...actor, at: now })
    const rendered = render({ code: 'Z18', fields, customer, environment: actor.environment, generatedAt: now, activation }, found)
    message = await store(deps, actor, found, { code: 'Z18', operation, customerId: draft.request.customer_id, reference: fields['226'], rendered, binding: { sModeRelationId: relation.id } })
  }
  const handed = await handOffSModeEndToOutbox(deps.outbox, { ...actor, preparedMessageId: message.id })
  if (handed.result === 'sent') await deps.markQueued(actor.actorUserId, message.id)
  return { result: handed.result, messageId: message.id }
}

/** Drar tillbaka en begäran som inte har lämnats till utkorgen. */
export async function withdrawSModeRequest(deps: Pick<SModeRequestDeps, 'outbox'>, actor: SModeActor & { requestId: string, reason: string }) {
  const { data, error } = await deps.outbox.rpc('gridex_energy_sharing_z13s_withdraw_v1', { ...args(actor), p_request_id: actor.requestId, p_reason: actor.reason })
  if (error) throw new Error(error.message)
  return data as Record<string, unknown>
}

/** Beroenden i drift: samma vägval, spärrar, meddelandelagring och utkorg som övriga utgående PRODAT. */
export async function defaultSModeRequestDeps(outbox: SModeOutboxDeps): Promise<SModeRequestDeps> {
  const [{ resolveCanonicalOutboundContext }, { finalizeOutboundDraft: finalize }, { updateEdielMessageStatus }, { assertRegistryRulebookAllowsSend }, { tenantSelect }] = await Promise.all([
    import('@/lib/ediel/core/kernel'), import('@/lib/ediel/flows/shared'), import('@/lib/ediel/db'), import('@/lib/ediel/rulebook/sendGuards'), import('@/lib/supabase/tenantQuery'),
  ])
  return {
    outbox,
    resolveRoute: input => resolveCanonicalOutboundContext({ requestType: 'metering_access', ...input }),
    findMessage: async (companyId, code, operation) => {
      const { data, error } = await tenantSelect(companyId, 'ediel_messages', '*').eq('source_operation_id', operation).eq('direction', 'outbound')
        .eq('message_family', 'PRODAT').eq('message_code', code).in('status', ['draft', 'prepared', 'queued']).order('created_at', { ascending: true }).limit(1).maybeSingle()
      if (error) throw error
      return (data as unknown as EdielMessageRow | null) ?? null
    },
    finalize: input => finalize(input) as Promise<EdielMessageRow>,
    markQueued: (actorUserId, edielMessageId) => updateEdielMessageStatus({ actorUserId, edielMessageId, status: 'queued' }),
    sendCheck: (message, reporting) => assertRegistryRulebookAllowsSend(message, undefined, reporting),
  }
}
