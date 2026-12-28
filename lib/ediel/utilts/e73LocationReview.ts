import { gridOwnerUtiltsProtection, gridOwnerUtiltsTlsAllowed } from '@/lib/ediel/gridOwnerTransport'
import { postgrestEq } from '@/lib/ediel/matching/postgrestFilter'
import { resolveVerifiedUtiltsApplicationReference } from '@/lib/ediel/rulebook/utiltsApplicationReference'
import { segmentComposite, segmentUntrimmedRaw, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { DEFAULT_UNA, escapeEdifactData } from '@/lib/ediel/core/una'
import { prodatDate203 } from '@/lib/ediel/prodat/render/dates'
import { e73GridAreaCode, e73RequestCodes } from './e73RequestCodes'
import { observeUtiltsFieldScopes } from './fieldMatrixOccurrences'
import { validUtiltsEdielIdentity } from './headerIdentityGuide'

type Tables = import('@/supabase/database.types').Database['public']['Tables']
type Agreement = Pick<Tables['tenant_bilateral_agreements']['Row'], 'source_reference' | 'valid_from' | 'valid_to' | 'terms'>
type Relation = Pick<Tables['tenant_counterparty_relations']['Row'],
  'valid_from' | 'valid_to' | 'edi_agreement_reference' | 'edi_agreement_signed_on' | 'svk_approved_on' | 'mandate_roles'>
type ScopedSelect = ReturnType<ReturnType<typeof import('@/lib/supabase/service').supabaseService.from>['select']>

const keys = [
  'companyId', 'transactionId', 'legalSender', 'legalReceiver', 'mandateId', 'routeId',
  'agreementId', 'seriesId', 'periodStart', 'periodEnd',
] as const
type TransportBinding =
  | { certificateId: string; tlsProfileId?: never }
  | { certificateId: null; tlsProfileId: string }
type Binding = Readonly<Record<typeof keys[number], string> & TransportBinding & {
  environment: 'test' | 'production'
  role: 'DDQ' | 'DGI'
  requested: 'S02' | 'E66'
  installation: 'E17' | 'E18' | 'E20'
}>
export type E73LocationScope = Binding & { now: Date }
/** Independently selected source. Rights cover the exact object, areas and period.
 * The validity interval is the intersection of mandate, agreement and route decisions. */
export type E73LocationSource = Binding & Readonly<{
  validFrom: Date
  validUntil: Date
  queryRight: boolean
  receiveRight: boolean
  routeVerified: boolean
  networkRole: string
  objectKind: 'point' | 'regulating'
  objectId: string
  agency: '9' | '89'
  area: string | null
  areaOut?: string | null
  areaIn?: string | null
}>

const verdict = (matches: boolean) => ({ matches, canSend: false, grantsAccess: false } as const)
const clean = (v: string) => typeof v === 'string' && v.length > 0 && v === v.trim() && !/[\x00-\x1f\x7f]/.test(v)
const validArea = (v: string | null | undefined) => typeof v === 'string' && e73GridAreaCode(v) === v

// V.D25/26 and V.D51/52 are independent choices in the same SG5.
function locations(b: E73LocationSource) {
  const id = b.objectId
  if (!clean(id) || Array.from(id).length > 35 || !['9','89'].includes(b.agency)) return null
  if (b.agency === '9' && (!/^\d{18}$/.test(id) ||
    [...id].reduce((sum, digit, i) => sum + Number(digit) * (i % 2 ? 1 : 3), 0) % 10 !== 0)) return null
  if (!['point','regulating'].includes(b.objectKind)) return null
  if (b.requested === 'S02' && (b.objectKind !== 'point' || b.installation === 'E20')) return null
  const object = 'LOC+' + (b.objectKind === 'point' ? '172' : '175') + '+' + escapeEdifactData(id) + '::' + b.agency
  if (b.installation === 'E20') {
    if (b.area != null || !validArea(b.areaOut) || !validArea(b.areaIn)) return null
    return [object, 'LOC+232+' + b.areaOut + ':SVK:260', 'LOC+233+' + b.areaIn + ':SVK:260']
  }
  if (!['E17','E18'].includes(b.installation) || !validArea(b.area) || b.areaIn != null || b.areaOut != null) return null
  return [object, 'LOC+239+' + b.area + ':SVK:260']
}

/** Offline SG5 comparison of a single canonical E73 message. No envelope
 * validation, agreement qualification, AV07 activation or dispatch. */
export function reviewE73Locations(s: E73LocationScope, b: E73LocationSource | null, raw: string) {
  if (!b || !keys.every(k => clean(s[k]) && s[k] === b[k]) ||
    s.certificateId !== b.certificateId || s.tlsProfileId !== b.tlsProfileId ||
    (s.certificateId === null
      ? s.environment !== 'production' || !clean(s.tlsProfileId)
      : s.tlsProfileId !== undefined || !clean(s.certificateId)) ||
    !['test','production'].includes(s.environment) || s.environment !== b.environment ||
    s.role !== b.role || s.requested !== b.requested || s.installation !== b.installation ||
    !validUtiltsEdielIdentity(b.legalSender) || !validUtiltsEdielIdentity(b.legalReceiver) ||
    b.networkRole !== 'MDR' || b.queryRight !== true || b.receiveRight !== true || b.routeVerified !== true ||
    ![b.validFrom,s.now,b.validUntil].every(d => d instanceof Date && Number.isFinite(d.getTime())) ||
    !(b.validFrom <= s.now && s.now < b.validUntil)) return verdict(false)
  try {
    const codes = e73RequestCodes(b.requested,b.role)
    const expected = locations(b)
    // Internal source contract uses explicit, minute-aligned instants.
    if (![b.periodStart,b.periodEnd].every(v => /T\d\d:\d\d(?::00(?:\.0+)?)?(Z|[+-]\d\d:\d\d)$/.test(v))) return verdict(false)
    const start = prodatDate203(b.periodStart)
    const end = prodatDate203(b.periodEnd)
    if (!expected || !start || !end || start >= end) return verdict(false)
    const { segments, una } = tokenizeEdifact(raw)
    const { headers, transactions } = observeUtiltsFieldScopes(raw)
    if (una.raw !== DEFAULT_UNA.raw || headers.length !== 1 || headers[0].messageCode !== 'E73' ||
      transactions.length !== 1 || transactions[0].referenceNumber !== b.transactionId ||
      transactions[0].observations.length) return verdict(false)

    // A standalone SG5 probe can omit the interchange. When UNB is
    // supplied its routing reference must agree with the selected role
    // and requested type. Transport addresses never replace legal parties.
    const envelopes = segments.filter(segment => segment.tag === 'UNB')
    if (envelopes.length) {
      if (envelopes.length !== 1 || envelopes[0] !== segments[0]) return verdict(false)
      const reference = segmentComposite(envelopes[0], 7, una)
      const applicationReference = reference[0]
      if (reference.length !== 1 || !applicationReference || applicationReference.split('-')[1] !== b.role
        || (b.role === 'DGI' && applicationReference !== '23-DGI-E66-T')
        || resolveVerifiedUtiltsApplicationReference({
          messageCode: 'E73', requestedMessageCode: b.requested, applicationReference,
        }) !== applicationReference) return verdict(false)
    }

    const group = transactions[0].segments
    const values = (tag: string) => segments.filter(x => x.tag === tag).map(segmentUntrimmedRaw)
    const same = (actual: string[], wanted: string[]) =>
      actual.length === wanted.length && actual.every((v,i) => v === wanted[i])
    const parties = ['NAD+MS+' + b.legalSender + ':SVK:260','NAD+MR+' + b.legalReceiver + ':SVK:260','NAD+' + codes.subordinateRole]
    const physical = group.map(segmentUntrimmedRaw)
    const period = physical.indexOf('DTM+324:' + start + end + ':719')
    const reference = physical.indexOf('RFF+' + b.requested)
    const direction = physical.indexOf('CCI+++E12::260')
    return verdict(values('UNH').length === 1 && values('UNT').length === 1 && values('BGM').length === 1 &&
      same(values('NAD'), parties) &&
      same(headers[0].segments.filter(x => x.tag === 'NAD').map(segmentUntrimmedRaw), parties) &&
      same(values('IDE'), ['IDE+24+' + escapeEdifactData(b.transactionId)]) &&
      same(values('LOC'), expected) && same(group.slice(1,1+expected.length).map(segmentUntrimmedRaw),expected) &&
      same(values('RFF'), ['RFF+' + b.requested]) && reference > period &&
      same(values('DTM').filter(v => v.startsWith('DTM+324:')), ['DTM+324:' + start + end + ':719']) &&
      period > expected.length && direction > reference &&
      values('CCI').length === 1 && values('CAV').length === 1 &&
      physical[direction+1] === 'CAV+' + b.installation + '::260')
  } catch {
    return verdict(false)
  }
}

type AgreementSelection = Binding & Readonly<{
  networkActorId: string
  agreementRowId: string
  sourceReference: string
}>

/**
 * AV07, U §3.3. Server-side comparison for an already authorized tenant
 * reviewer. The selected actor, agreement and evidence must come from
 * independent records. Never derive them from the E73 being inspected.
 * Like AV08, compare one explicit internal terms shape. This neither verifies
 * a signature nor authorizes a request, a response, or access to data.
 */
export async function reviewE73AgreementTerms(
  selection: AgreementSelection, source: E73LocationSource | null, raw: string,
) {
  try {
    const scope = structuredClone(selection)
    const candidate = structuredClone(source)
    if (!candidate || !clean(scope.sourceReference) ||
      !reviewE73Locations({ ...scope, now: new Date() }, candidate, raw).matches) return verdict(false)

    const { isEvidenceUuid } = await import('./durableSourceDiscovery')
    if (![scope.companyId, scope.networkActorId, scope.agreementRowId].every(isEvidenceUuid)) return verdict(false)
    const { parseSourceReceiptInstant } = await import('./receivedSourceInventory')
    const { utiltsBilateralKapabilitet } = await import('./bilateralaAvtal')
    const { isDeepStrictEqual } = await import('node:util')
    const { tenantDb } = await import('@/lib/supabase/tenantDb')
    const { data, error } = await (tenantDb(scope.companyId).from('tenant_bilateral_agreements')
      .select('source_reference,valid_from,valid_to,terms') as ScopedSelect)
      .eq('environment', scope.environment)
      .eq('counterparty_actor_id', scope.networkActorId).eq('id', scope.agreementRowId)
      .eq('capability_code', utiltsBilateralKapabilitet('E73')).eq('is_enabled', true).maybeSingle<Agreement>()
    if (error || !data || data.source_reference !== scope.sourceReference) return verdict(false)

    const now = new Date()
    const checked = parseSourceReceiptInstant(now.toISOString())
    const from = parseSourceReceiptInstant(data.valid_from)
    const until = parseSourceReceiptInstant(data.valid_to)
    if (checked === null || from === null || from > checked ||
      (data.valid_to !== null && (until === null || checked >= until))) return verdict(false)

    return verdict(isDeepStrictEqual(data.terms, agreementTerms(scope, candidate)) && reviewE73Locations({ ...scope, now }, candidate, raw).matches)
  } catch {
    return verdict(false)
  }
}

function agreementTerms(scope: Binding, candidate: E73LocationSource) {
    const { agreementId, mandateId, seriesId, periodStart, periodEnd, installation } = scope
    const { objectKind, objectId, agency, area, areaIn, areaOut } = candidate
    return {
      agreementId, mandateId, seriesId, legalEdielId: scope.legalSender, networkEdielId: scope.legalReceiver,
      senderRole: scope.role, receiverRole: candidate.networkRole, requestedType: scope.requested,
      queryRight: true, receiveRight: true,
      series: { objectKind, objectId, agency, installation, area, areaIn: areaIn ?? null,
        areaOut: areaOut ?? null, periodStart, periodEnd },
    }
}
const staffBeforeRoute = Symbol('staff-before-route')

// Identity only. This check grants neither rights to the metering series nor dispatch.
export async function verifyE73TransportSender(input: {
  companyId: string
  legalSender: string
  transportSender: string
  role: 'DDQ' | 'DGI'
}) {
  return checkE73Sender({ ...input, environment: 'production' })
}

async function checkE73Sender(input: {
  companyId: string
  environment: 'test' | 'production'
  legalSender: string
  transportSender: string | typeof staffBeforeRoute
  role: 'DDQ' | 'DGI'
}) {
  const denied = new Error('utilts_e73_agreement_required')
  try {
    const { companyId, environment, legalSender, role } = input
    if ((environment !== 'test' && environment !== 'production') || (role !== 'DDQ' && role !== 'DGI') ||
      !validUtiltsEdielIdentity(legalSender)) throw denied
    const marketRole = role === 'DDQ' ? 'electricity_supplier' : 'energy_service_company'
    const { resolveCanonicalTenantEdielIdentityWithEvidence, EDIEL_TRANSPORT_AGENT_RELATION_TYPE } =
      await import('@/lib/ediel/tenant/tenantEdielIdentity')
    const now = new Date()
    const { identity, evidence } = await resolveCanonicalTenantEdielIdentityWithEvidence({
      companyId, environment, asOf: now.toISOString(), requireExactCounts: true, transportCalendar: 'E73',
      requireVerifiedTransport: environment === 'production',
    })
    const transportSender = input.transportSender === staffBeforeRoute
      ? identity.transportEdielId : input.transportSender
    if (typeof transportSender !== 'string' || !validUtiltsEdielIdentity(transportSender)) throw denied
    if (evidence.completeness !== 'exact_count' || evidence.evaluatedAt !== now.toISOString() ||
      identity.companyId !== companyId || identity.environment !== environment ||
      !clean(identity.legalActorId) || !clean(identity.transportActorId) ||
      identity.legalEdielId !== legalSender || identity.transportEdielId !== transportSender ||
      !identity.roleCodes.includes(marketRole)) throw denied
    const { legalActorId, transportActorId, transportRelationId } = identity
    const actors = { legalActorId, transportActorId, transportRelationId }
    const { createIdentityEvaluation } = await import('@/lib/ediel/tenant/tenantEdielIdentityEvidence')
    const at = createIdentityEvaluation(evidence.evaluatedAt, true, true, 'E73')
    if (environment === 'production') {
      // Reject duplicate legal records even if both state the same number.
      const ids = evidence.records.identifiers.filter(row => at.active(row))
      const agents = evidence.records.relations.filter(row => at.active(row))
      if (ids.length !== 1 || ids[0].actor_id !== legalActorId || ids[0].identifier_value !== legalSender ||
        agents.length !== (identity.representedByTransportAgent ? 1 : 0) ||
        (agents.length === 1 && (agents[0].id !== transportRelationId ||
          agents[0].counterparty_actor_id !== transportActorId))) throw denied
    }
    if (identity.representedByTransportAgent === false) {
      if (identity.transportRelationId !== null || identity.transportActorId !== identity.legalActorId ||
        transportSender !== legalSender) throw denied
      return actors
    }
    if (identity.representedByTransportAgent !== true || !identity.transportRelationId ||
      identity.transportActorId === identity.legalActorId || transportSender === legalSender) throw denied

    // The canonical evidence excludes agreement dates. Read only the selected
    // enabled relation for this tenant, environment and transport actor.
    const { stockholmDateForInstant } = await import('@/lib/time/stockholm')
    const { parseSourceReceiptInstant } = await import('./receivedSourceInventory')
    const { tenantDb } = await import('@/lib/supabase/tenantDb')
    const { data: relation, error } = await (tenantDb(companyId).from('tenant_counterparty_relations')
      .select('valid_from,valid_to,edi_agreement_reference,edi_agreement_signed_on,svk_approved_on,mandate_roles') as ScopedSelect)
      .eq('environment', environment).eq('id', identity.transportRelationId)
      .eq('counterparty_actor_id', identity.transportActorId).eq('relation_type', EDIEL_TRANSPORT_AGENT_RELATION_TYPE)
      .eq('is_enabled', true).maybeSingle<Relation>()
    const today = stockholmDateForInstant(now)
    if (error || !relation || !at.active(relation) || typeof relation.edi_agreement_reference !== 'string' || !clean(relation.edi_agreement_reference) ||
      !Array.isArray(relation.mandate_roles) || !relation.mandate_roles.some((code: unknown) =>
        typeof code === 'string' && code.toLowerCase() === marketRole) ||
      ![relation.edi_agreement_signed_on, relation.svk_approved_on].every(day =>
        typeof day === 'string' && day <= today && parseSourceReceiptInstant(day + 'T00:00:00Z') !== null)) throw denied
    const active = evidence.records.transportIdentifiers.filter(row => at.active(row, true))
    if (active.length !== 1 || active[0].is_verified !== true || active[0].identifier_value !== transportSender) throw denied
    if (environment === 'production') {
      // The canonical selector reads EdielId. The DGI gate also counts the
      // older ediel_id spelling. A second active row must stop both roles.
      const { supabaseService: db } = await import('@/lib/supabase/service')
      const aliases = await db.from('platform_actor_identifiers')
        .select('id,actor_id,identifier_type,identifier_value,is_verified,valid_from,valid_to', { count:'exact' })
        .eq('actor_id',transportActorId).limit(100)
      if (aliases.error || !aliases.data || aliases.count !== aliases.data.length) throw denied
      const current = aliases.data.filter(row =>
        ['edielid','ediel_id'].includes(String(row.identifier_type).toLowerCase()) && at.active(row, true))
      if (current.length !== 1 || !current[0].id || current[0].id !== active[0].id ||
        current[0].actor_id !== transportActorId || current[0].identifier_value !== transportSender ||
        current[0].is_verified !== true) throw denied
    }
    return actors
  } catch {
    throw denied
  }
}

type RequestCheck = {
  stage: 'prepare' | 'draft' | 'queue' | 'recovery' | 'send'
  companyId: string
  actorUserId: string
  environment: 'test' | 'production'
  requestId: string
  routeId: string | null
  expected?: Readonly<Record<string, unknown>>
  dgiSource?: unknown
  raw?: string | null
  messageId?: string
  sending?: import('@/lib/ediel/types').EdielMessageRow
}

async function checkDdq(input: {
  companyId: string; customerId: string; siteId: string; pointId: string; mandateId: string; documentId: string
}) {
  const { companyId, customerId, siteId, pointId, mandateId, documentId } = input
  const { supabaseService: db } = await import('@/lib/supabase/service')
  const { stockholmDateForInstant } = await import('@/lib/time/stockholm')
  const { parseSourceReceiptInstant: instant } = await import('./receivedSourceInventory')
  const denied = new Error('utilts_e73_agreement_required')
  const [scope, document] = await Promise.all([
    db.from('authorization_scopes').select('*').eq('company_id', companyId).eq('customer_id', customerId)
      .eq('id', mandateId).eq('authorization_document_id', documentId).eq('status', 'active')
      .eq('covers_metering_data', true).is('revoked_at', null).maybeSingle(),
    db.from('customer_authorization_documents').select('*').eq('company_id', companyId).eq('customer_id', customerId)
      .eq('id', documentId).eq('site_id', siteId).eq('metering_point_id', pointId).maybeSingle(),
  ])
  const { powerOfAttorneyCoverageFromScopes } = await import('@/lib/operations/powerOfAttorneyWorkflow')
  const { isDeepStrictEqual } = await import('node:util')
  const rights = scope.data?.signed_scope_snapshot
  if (scope.error || document.error || !scope.data || !document.data?.power_of_attorney_id ||
    !['signed','active'].includes(document.data.status) || !Array.isArray(rights) || !rights.every(v => typeof v === 'string' && clean(v)) ||
    !powerOfAttorneyCoverageFromScopes(rights).coversMeteringData) throw denied
  const { data: power, error } = await db.from('powers_of_attorney').select('*')
    .eq('company_id', companyId).eq('customer_id', customerId).eq('site_id', siteId).eq('metering_point_id', pointId)
    .eq('id', document.data.power_of_attorney_id).eq('status', 'signed').is('revoked_at', null).maybeSingle()
  const now = new Date()
  const today = stockholmDateForInstant(now)
  const day = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && instant(v + 'T00:00:00Z') !== null
  const checked = instant(now.toISOString())!
  if (error || !power || power.document_id !== documentId ||
    (power.customer_site_id != null && power.customer_site_id !== siteId) ||
    !isDeepStrictEqual(power.signed_scope_snapshot, rights) || power.valid_from !== scope.data.valid_from ||
    power.valid_to !== scope.data.valid_to || instant(power.signed_at) === null || instant(power.signed_at)! > checked ||
    ![scope.data.valid_from,power.valid_from].every(v => day(v) && v <= today) ||
    ![scope.data.valid_to,power.valid_to,power.valid_until].every(v => v === null || (day(v) && today <= v)) ||
    (power.expires_at !== null && (instant(power.expires_at) ?? BigInt(0)) <= checked)) throw denied
}

// Every mutating path reloads the same tenant-scoped sources. A successful
// check is local to this invocation and cannot authorize a later attempt.
export async function assertE73RequestAgreement(input: RequestCheck) {
  const { stage, companyId, environment, requestId, actorUserId } = input
  const denied = new Error('utilts_e73_agreement_required')
  const { assertEdielTenantActor } = await import('@/lib/ediel/services/authorization')
  await assertEdielTenantActor({ companyId, actorUserId, permission: 'communication.write' })
  const { isEvidenceRecord, isEvidenceUuid } = await import('./durableSourceDiscovery')
  if (![companyId, requestId, actorUserId].every(isEvidenceUuid) || !['test','production'].includes(environment)) throw denied
  const { supabaseService: db } = await import('@/lib/supabase/service')
  const { resolveE73AgreementRequest } = await import('@/lib/ediel/flows/utiltsSupplierRequest')
  const { data: q, error } = await db.from('grid_owner_data_requests').select('*')
    .eq('company_id', companyId).eq('id', requestId).maybeSingle()
  if (error || !q || q.status !== 'pending' || q.sent_at != null) throw denied
  const { customer_id: customerId, site_id: siteId, metering_point_id: pointId, grid_owner_id: ownerId } = q
  if (![customerId, siteId, pointId, ownerId].every(isEvidenceUuid)) throw denied
  const { requested, period, transactionId, capabilityId } = await resolveE73AgreementRequest(q, companyId, environment)
  const sealed = ['queue','recovery','send'].includes(stage)
  const original = sealed ? await db.from('ediel_messages').select('*')
    .eq('company_id', companyId).eq('environment', environment).eq('grid_owner_data_request_id', requestId)
    .eq('direction','outbound').eq('message_family','UTILTS').eq('message_code','E73').maybeSingle() : null
  const m = original?.data
  const routeId = stage === 'recovery' && input.routeId === null ? m?.communication_route_id : input.routeId
  const profileId = sealed ? m?.route_profile_id : input.expected?.routeProfileId
  const app = sealed ? m?.application_reference : input.expected?.applicationReference
  if (!isEvidenceUuid(routeId) || !isEvidenceUuid(profileId) || typeof app !== 'string' || !app ||
    resolveVerifiedUtiltsApplicationReference({messageCode:'E73', requestedMessageCode:requested, applicationReference:app}) !== app) throw denied
  const role = app.split('-')[1]
  if (role !== 'DDQ' && role !== 'DGI') throw denied
  // E73 with DGI requests E66-T for both qualified metering intervals.
  if (role === 'DGI' && app !== '23-DGI-E66-T') throw denied
  const codes = e73RequestCodes(requested, role)
  const raw = stage === 'recovery' ? m?.raw_payload : input.raw
  if (sealed && (original?.error || !m || (stage !== 'recovery' && m.id !== input.messageId) ||
    m.message_standard !== 'edifact' || m.raw_payload !== raw || m.customer_id !== customerId ||
    m.site_id !== siteId || m.metering_point_id !== pointId || m.grid_owner_id !== ownerId ||
    m.communication_route_id !== routeId || m.transaction_reference !== transactionId)) throw denied
  if (stage === 'send') {
    const sending = input.sending
    if (!sending || !m || !(['company_id','environment','id','grid_owner_data_request_id','message_standard',
      'message_family','message_code','direction','sender_ediel_id','receiver_ediel_id','receiver_email','sender_email',
      'sender_sub_address','receiver_sub_address','communication_route_id','route_profile_id','raw_payload',
      'customer_id','site_id','metering_point_id','grid_owner_id','application_reference','transaction_reference'] as const)
      .every(k => m[k] === sending[k])) throw denied
  }

  const [site, point, owner, route, profile] = await Promise.all([
    db.from('customer_sites').select('*').eq('company_id',companyId).eq('customer_id',customerId)
      .eq('grid_owner_id',ownerId).eq('id',siteId).maybeSingle(),
    db.from('metering_points').select('*').eq('company_id',companyId).eq('customer_id',customerId)
      .eq('grid_owner_id',ownerId).eq('site_id',siteId).eq('id',pointId).maybeSingle(),
    db.from('grid_owners').select('*').or(`company_id.is.null,${postgrestEq('company_id', companyId)}`).eq('environment',environment)
      .eq('is_active',true).eq('id',ownerId).maybeSingle(),
    db.from('communication_routes').select('*').eq('company_id',companyId)
      .eq('grid_owner_id',ownerId).eq('is_active',true).eq('id',routeId).maybeSingle(),
    db.from('ediel_route_profiles').select('*').eq('company_id',companyId).eq('environment',environment)
      .eq('communication_route_id',routeId).eq('id',profileId).eq('is_enabled',true).maybeSingle(),
  ])
  if ([site,point,owner,route,profile].some(r => r.error || !r.data)) throw denied
  const networkActorId = owner.data.platform_market_actor_id
  const receiver = owner.data.ediel_id
  const p = profile.data
  let transport: TransportBinding
  let transportAgreementReference: string | null = null
  if (environment === 'production') {
    // The metering right never authorizes S/MIME. Verify the separate
    // transport agreement against this company's saved E73 profile.
    const protection = gridOwnerUtiltsProtection(p, ownerId)
    if (route.data.market_party_role !== 'grid_owner' || route.data.counterparty_ediel_id !== receiver ||
      p.environment_type !== 'production' || p.is_test_route === true || p.transport_type !== 'smtp' ||
      p.sender_ediel_id === receiver || p.smtp_to !== p.receiver_email ||
      (p.own_ediel_id?.trim() && p.own_ediel_id !== p.sender_ediel_id) ||
      (p.counterparty_ediel_id?.trim() && p.counterparty_ediel_id !== receiver) ||
      p.own_subaddress?.trim() || p.counterparty_subaddress?.trim() || p.subaddress_required === true ||
      !protection || (protection.mode === 'none' && (p.receiver_certificate_id !== null || p.certificate_id !== null)) ||
      (m && (m.test_flag !== 0 || m.sender_sub_address?.trim() || m.receiver_sub_address?.trim())) ||
      m?.expected_receiver_certificate_id != null || m?.was_smime_encrypted === true || m?.cms_expected_receiver_present === true ||
      !gridOwnerUtiltsTlsAllowed({
        ...p, grid_owner_id: ownerId, route_scope: route.data.route_scope, route_type: route.data.route_type,
        route_profile_id: p.id, target_system: route.data.target_system, target_email: route.data.target_email,
        communication_route_active: route.data.is_active,
      })) throw denied
    transportAgreementReference = protection.reference
    transport = protection.mode === 'smime' ? { certificateId: protection.certificateId }
      : { certificateId: null, tlsProfileId: profileId }
  } else {
    if (!isEvidenceUuid(p.receiver_certificate_id)) throw denied
    transport = { certificateId: p.receiver_certificate_id }
  }
  // communication_routes uses ediel_environment_type. A test profile
  // has a coarse environment and may also pin one specific test lane.
  const lane = route.data.environment_type
  if (!(environment === 'production' ? lane === 'production' : ['tgt_test','agt_test','bilateral_test'].includes(lane)) ||
    (p.environment_type != null && p.environment_type !== lane)) throw denied
  // In production the profile names the legal party. The technical sender
  // is independently confirmed below, including for drafts without a saved UNB.
  const sender = environment === 'production'
    ? (sealed ? m?.sender_ediel_id : input.expected?.sender)
    : p.sender_ediel_id
  if (typeof sender !== 'string' || (environment === 'production' && sender === receiver)) throw denied
  const { parseSourceReceiptInstant: instant } = await import('./receivedSourceInventory')
  const now = new Date().toISOString()
  const at = instant(now)!
  if (!isEvidenceUuid(networkActorId) || !validUtiltsEdielIdentity(receiver) || p.receiver_ediel_id !== receiver ||
    !clean(p.receiver_email) || p.is_active !== true ||
    (route.data.counterparty_ediel_id != null && route.data.counterparty_ediel_id !== receiver) ||
    (route.data.target_email != null && route.data.target_email !== p.receiver_email) ||
    (p.smtp_to != null && p.smtp_to !== p.receiver_email) ||
    (p.direction != null && p.direction !== 'outbound') ||
    (p.message_family != null && p.message_family !== 'UTILTS') ||
    (p.message_code != null && p.message_code !== 'E73') ||
    (p.business_code != null && p.business_code !== 'E73') ||
    (p.application_reference != null && p.application_reference !== app) ||
    (p.valid_from !== null && (instant(p.valid_from) ?? at + BigInt(1)) > at) ||
    (p.valid_to !== null && (instant(p.valid_to) ?? at) <= at) ||
    (m && (m.sender_ediel_id !== sender || m.receiver_ediel_id !== receiver || m.receiver_email !== p.receiver_email))) throw denied
  // The shared platform directory has no tenant column. Only the actor
  // selected by this company's current grid owner can supply its identifier.
  const directory = (field:'actor_id'|'identifier_value', value:string) => db.from('platform_actor_identifiers')
    .select('actor_id,identifier_type,identifier_value,valid_from,valid_to',{count:'exact'})
    .eq(field,value).eq('is_verified',true).limit(100)
  const [byActor,byNumber] = await Promise.all([directory('actor_id',networkActorId),directory('identifier_value',receiver)])
  // Conservative internal consistency check across the existing SQL date
  // conventions. A change at a day boundary must not select different owners.
  const marketDay = new Date(Date.parse(now) + 3600000).toISOString().slice(0,10)
  for (const result of [byActor,byNumber]) {
    if (result.error || !result.data || result.count !== result.data.length) throw denied
    for (const today of new Set([now.slice(0,10),marketDay])) {
      let matched = false
      for (const row of result.data) {
        if (!['edielid','ediel_id'].includes(String(row.identifier_type).toLowerCase())) continue
        for (const day of [row.valid_from,row.valid_to]) {
          if (day !== null && instant(day + 'T00:00:00Z') === null) throw denied
        }
        if ((row.valid_from === null || row.valid_from <= today) && (row.valid_to === null || row.valid_to >= today)) {
          if (row.actor_id !== networkActorId || row.identifier_value !== receiver) throw denied
          matched = true
        }
      }
      if (!matched) throw denied
    }
  }
  const { isDeepStrictEqual } = await import('node:util')
  if (stage !== 'send' && stage !== 'recovery' && !isDeepStrictEqual(input.expected, {
    customerId, siteId, pointId, ownerId, sender, receiver, start: period.start, end: period.end,
    applicationReference: app, requestedMessageCode: requested, transactionReference: transactionId,
    routeProfileId: profileId, meterIdentifier: point.data.meter_point_id, bilateralCapabilityId: capabilityId,
  })) throw denied
  const { utiltsBilateralKapabilitet } = await import('./bilateralaAvtal')
  const agreement = await db.from('tenant_bilateral_agreements').select('id,source_reference,valid_from,valid_to,terms')
    .eq('company_id',companyId).eq('environment',environment).eq('counterparty_actor_id',networkActorId)
    .eq('capability_code',utiltsBilateralKapabilitet('E73')).eq('is_enabled',true)
    .eq('terms->>seriesId',pointId).eq('terms->>requestedType',requested).eq('terms->>senderRole',role)
    .lte('valid_from',now).or('valid_to.is.null,valid_to.gt.' + now).maybeSingle()
  const a = agreement.data
  if (agreement.error || !a || !isEvidenceUuid(a.id) || !clean(a.source_reference) ||
    (instant(a.valid_from) ?? at + BigInt(1)) > at || (a.valid_to !== null && (instant(a.valid_to) ?? at) <= at)) throw denied
  const legalSender = a.terms?.legalEdielId
  const mandateId = a.terms?.mandateId
  if (!isEvidenceUuid(mandateId)) throw denied
  if (environment === 'production' && p.sender_ediel_id !== legalSender) throw denied
  const actors = await checkE73Sender({ companyId, environment, legalSender, transportSender:sender, role })
  const actorId = actors.legalActorId
  const meter = point.data
  const area = e73GridAreaCode(site.data.grid_area_code)
  const { e73InstallationDirection } = await import('./e73RequestCodes')
  // The renderer defaults unknown directions to E17. That fallback cannot
  // establish a consumption series for a DDQ request for missing E66 values.
  if ((role === 'DGI' || requested === 'E66') && !['consumption','production','förbrukning','produktion'].includes(
    String(site.data.site_type ?? '').trim().toLowerCase())) throw denied
  const installation = e73InstallationDirection(site.data.site_type)
  const { requireDataRequestStructure } = await import('@/lib/ediel/sources/dataRequestStructure')
  // An ESCO is not the supplier in the supply baseline. Its own received
  // Z14 and the protected Z13 reporting basis must agree on this object.
  if (q.automation_origin === 'staff_bulk_metering_v1' &&
    ((role === 'DGI' && q.authorization_document_id != null) ||
      (q.request_payload?.authorization_document_id ?? null) !== q.authorization_document_id)) throw denied
  const dgi = role === 'DGI' ? await checkDgi({
    companyId, environment, actorId, actorUserId, networkActorId, mandateId, customerId, siteId, pointId, ownerId,
    objectId:meter.meter_point_id, area, product:'8716867000030', installation, legalSender, legalNetwork:receiver,
    periodStart:period.start, periodEnd:period.end,
  }) : null
  const structure = dgi ?? await requireDataRequestStructure({ companyId, actorUserId, environment, customerId, siteId,
    meteringPointId:pointId, periodStart:period.start, periodEnd:period.end, legalSupplier:legalSender, legalNetwork:receiver })
  const { objectId, periodStart, periodEnd } = structure
  if (dgi) {
    // V48-UTILTS-F02 and F20. The qualified Z14 decoder admits only 15 or 60 minutes.
    if (input.dgiSource !== undefined && !isDeepStrictEqual(input.dgiSource,dgi.source)) throw denied
  }
  if (sealed) {
    const saved = m.parsed_payload
    if (!saved || saved.resolution !== structure.resolution ||
      saved.measurementMethod !== structure.fields.measurementMethod ||
      saved.timeSeriesProduct !== structure.fields.productCode ||
      saved.readingFrequency !== structure.fields.reportingFrequency) throw denied
    const receipt = saved.structuralSource
    if (dgi) {
      if (!isDeepStrictEqual(receipt, dgi.source)) throw denied
    } else {
      // Fresh reads get new snapshot IDs and hashes. The selected supply,
      // assessments and inherited field sources must still be identical.
      if (!('selection' in structure) || !isEvidenceRecord(receipt) ||
        !isEvidenceUuid(receipt.snapshotId) || typeof receipt.readsetHash !== 'string' ||
        !/^[a-f0-9]{64}$/.test(receipt.readsetHash) ||
        !isDeepStrictEqual(receipt, { snapshotId: receipt.snapshotId,
          readsetHash: receipt.readsetHash, selection: structure.selection })) throw denied
    }
    if (stage === 'send' && !isDeepStrictEqual(input.sending?.parsed_payload, saved)) throw denied
  }
  if (structure.fields.productCode !== '8716867000030' ||
    (meter.ediel_metering_point_id && meter.ediel_metering_point_id !== objectId) ||
    (meter.customer_site_id != null && meter.customer_site_id !== siteId) ||
    (meter.grid_area_code != null && meter.grid_area_code !== area) ||
    (meter.grid_owner_ediel_id != null && meter.grid_owner_ediel_id !== receiver) ||
    objectId !== meter.meter_point_id || structure.identityAgency !== '9' ||
    ('legalSupplier' in structure ? structure.legalSupplier : structure.legalSender) !== legalSender || structure.legalNetwork !== receiver ||
    prodatDate203(periodStart) !== prodatDate203(period.start) || prodatDate203(periodEnd) !== prodatDate203(period.end)) throw denied
  const binding: Binding = { companyId, environment, transactionId, role, requested, legalSender, legalReceiver:receiver,
    routeId, ...transport, mandateId, seriesId:pointId, agreementId:a.id, periodStart, periodEnd,
    installation }
  const candidate: E73LocationSource = { ...binding, networkRole:'MDR', objectKind:'point', objectId, agency:'9',
    area, queryRight:true, receiveRight:true, routeVerified:true,
    validFrom:new Date(a.valid_from), validUntil:new Date(a.valid_to ?? '9999-12-31T23:59:59Z') }
  if (!locations(candidate) || !isDeepStrictEqual(a.terms, agreementTerms(binding,candidate))) throw denied
  if (role === 'DDQ') {
    if (!isEvidenceUuid(q.authorization_document_id)) throw denied
    await checkDdq({ companyId, customerId, siteId, pointId, mandateId, documentId:q.authorization_document_id })
  }
  const { resolveOutboundRecipientCertificate, routeReceiverSubaddress } = await import('@/lib/ediel/security/outboundRecipientCertificate')
  // The transport profile scopes the certificate. UTILTS UNB still omits subaddresses.
  const receiverSubaddress = routeReceiverSubaddress(p)
  if (m?.receiver_sub_address != null && m.receiver_sub_address !== receiverSubaddress) throw denied
  let fingerprints: string[] = []
  if (transport.certificateId !== null) {
    const certificate = await resolveOutboundRecipientCertificate({ companyId, environment, certificateId:transport.certificateId,
      receiverEdielId:receiver, receiverSubaddress, messageFamily:'UTILTS', businessCode:'E73', routeProfileId:profileId,
      smtpTo:p.receiver_email, ownEdielId:environment === 'production' ? legalSender : sender })
    // The production agreement pins the primary certificate. Keep the
    // existing recipient-set checks for every certificate used by CMS.
    if (certificate?.id !== transport.certificateId &&
      (environment === 'production' || !certificate?.skippedCertificates?.some(skipped => skipped.id === transport.certificateId))) throw denied
    fingerprints = certificate.recipientCertificates.map(leaf => {
      const value = leaf.fingerprintSha256?.replace(/[:\s]/g,'').toLowerCase()
      if (!value || !/^[a-f0-9]{64}$/.test(value) || !leaf.id) throw denied
      return leaf.id + ':' + value
    }).sort()
    if (!fingerprints.includes(certificate.id + ':' + certificate.fingerprintSha256?.replace(/[:\s]/g,'').toLowerCase())) throw denied
  }
  // Two independently valid approvals need not authorize the same dispatch.
  const authority = {
    ...(environment === 'production' ? { ...actors, legalSender, transportSender: sender } : {}),
    ...(transportAgreementReference ? { transportAgreementReference } : {}),
    receiverSubaddress, agreementId:a.id, sourceReference:a.source_reference, actorId, actorUserId, networkActorId, mandateId, role,
    documentId:role === 'DDQ' ? q.authorization_document_id : null, dgiSource:dgi?.source ?? null,
  }
  const evidence = { profileId, certificateId: transport.certificateId, fingerprints, dgi, authority }
  // The initial mandate check protects certificate access. A certificate or
  // bilateral lookup can finish after revocation or expiry. Re-read the same
  // DDQ mandate before releasing evidence for any stage, including retries.
  const finish = async () => {
    if (environment === 'production' && !isDeepStrictEqual(actors,
      await verifyE73TransportSender({ companyId, legalSender, transportSender: sender, role }))) throw denied
    if (role === 'DDQ') {
      await checkDdq({ companyId, customerId, siteId, pointId, mandateId, documentId: authority.documentId })
      const finishedAt = instant(new Date().toISOString())!
      if ((a.valid_to !== null && (instant(a.valid_to) ?? finishedAt) <= finishedAt) ||
        (p.valid_to !== null && (instant(p.valid_to) ?? finishedAt) <= finishedAt)) throw denied
    }
    return evidence
  }
  if (stage === 'prepare') return finish()
  if (!raw) throw denied
  const { segments, una } = tokenizeEdifact(raw)
  const one = (tag:string, value:string) => {
    const rows = segments.filter(s => s.tag === tag)
    return rows.length === 1 && segmentUntrimmedRaw(rows[0]) === value
  }
  if (segments[0]?.tag !== 'UNB' || !isDeepStrictEqual(segmentComposite(segments[0],1,una),['UNOC','3']) ||
    !isDeepStrictEqual(segmentComposite(segments[0],11,una),[environment === 'test' ? '1' : '']) ||
    !isDeepStrictEqual(segmentComposite(segments[0],2,una),[sender,'ZZ']) ||
    !isDeepStrictEqual(segmentComposite(segments[0],3,una),[receiver,'ZZ']) || segmentComposite(segments[0],7,una)[0] !== app ||
    !one('BGM','BGM+E73::260+E73' + requestId.replaceAll('-','').toUpperCase() + '+9+AB') ||
    !one('MKS','MKS+23+' + codes.phase + '::260') || !one('STS','STS+7++' + codes.reasonComposite) ||
    !one('LIN','LIN+++' + structure.fields.productCode + ':::9') ||
    !(await reviewE73AgreementTerms({ ...binding, networkActorId, agreementRowId:a.id,
      sourceReference:a.source_reference },candidate,raw)).matches) throw denied
  return finish()
}
async function checkDgi(input: {
  companyId:string; environment:'test'|'production'; actorId:string; networkActorId:string; mandateId:string
  customerId:string; siteId:string; pointId:string; ownerId:string; objectId:string; area:string; product:string
  periodStart:string|null; periodEnd:string|null; actorUserId:string
  legalSender:string; legalNetwork:string; installation:'E17'|'E18'
}) {
  const denied = new Error('utilts_e73_agreement_required')
  const { companyId, environment, actorId, networkActorId, mandateId, customerId, siteId, pointId, ownerId,
    objectId, product } = input
  const { supabaseService: db } = await import('@/lib/supabase/service')
  const { assessEdielServiceAssignment } = await import('@/lib/ediel/services/authorization')
  const { parseSourceReceiptInstant: instant } = await import('./receivedSourceInventory')
  const { isEvidenceUuid } = await import('./durableSourceDiscovery')
  const { prodatMarketMinuteToUtc } = await import('@/lib/ediel/prodat/render/dates')
  const bound = (v:string|null) => {
    if (!v) throw denied
    const utc = prodatMarketMinuteToUtc(prodatDate203(v))
    if (!utc || (v.includes('T') && (!/T\d{2}:\d{2}(?::00(?:\.0+)?)?(Z|[+-]\d{2}:\d{2})?$/.test(v) ||
      (/(Z|[+-]\d{2}:\d{2})$/.test(v) && instant(v) !== instant(utc))))) throw denied
    return utc.replace('.000Z','Z')
  }
  const periodStart=bound(input.periodStart),periodEnd=bound(input.periodEnd)
  const start = instant(periodStart), end = instant(periodEnd)
  if (![companyId,actorId,networkActorId,mandateId,customerId,siteId,pointId,ownerId].every(isEvidenceUuid) ||
    !clean(product) || !clean(objectId) || start === null || end === null || end <= start) throw denied
  const assessment = await assessEdielServiceAssignment({ providerCompanyId:companyId, assignmentId:mandateId })
  if (assessment.status !== 'authorized' || assessment.assignmentId !== mandateId ||
    assessment.providerCompanyId !== companyId || assessment.providerActorId !== actorId ||
    assessment.dsoActorId !== networkActorId || assessment.customerId !== customerId ||
    assessment.environment !== environment || !isEvidenceUuid(assessment.beneficiaryCompanyId) ||
    !Number.isSafeInteger(assessment.assignmentVersion) || assessment.assignmentVersion < 1 ||
    !clean(assessment.purpose) || !['V','VH'].includes(assessment.mode)) throw denied
  const now = new Date().toISOString()
  const [assignment, grant] = await Promise.all([
    db.from('ediel_service_assignments').select('*').eq('company_id',companyId).eq('id',mandateId)
      .eq('environment',environment).eq('customer_id',customerId).eq('provider_actor_id',actorId)
      .eq('dso_actor_id',networkActorId).eq('beneficiary_company_id',assessment.beneficiaryCompanyId)
      .eq('status','active').eq('version',assessment.assignmentVersion).eq('mode',assessment.mode)
      .eq('purpose',assessment.purpose).maybeSingle(),
    db.from('ediel_data_access_grants').select('*',{count:'exact'}).eq('company_id',companyId).eq('assignment_id',mandateId)
      .eq('beneficiary_company_id',assessment.beneficiaryCompanyId).eq('purpose',assessment.purpose)
      .contains('object_ids',[objectId]).contains('product_ids',[product]).contains('fields',['quantity'])
      .eq('status','active').is('revoked_at',null)
      .lte('valid_from',now).or('valid_to.is.null,valid_to.gt.' + now).limit(100),
  ])
  const a = assignment.data
  const covers = (from: unknown, until: unknown, low: unknown, high: unknown) => {
    const left = instant(from), right = instant(until), first = instant(low), last = instant(high)
    return left !== null && first !== null && first >= left &&
      (high === null || (last !== null && last > first)) && (until === null || (right !== null && last !== null && last <= right))
  }
  const subset = (fields: unknown, allowed: unknown, required: string) => Array.isArray(fields) &&
    Array.isArray(allowed) && fields.includes(required) && fields.every(field => typeof field === 'string' && clean(field) && allowed.includes(field))
  if (assignment.error || grant.error || !a || !grant.data || grant.count !== grant.data.length) throw denied
  // Never pick the first grant or assemble a period from separate rights.
  const qualifying = grant.data.filter((row:{data_start:string;data_end:string|null}) =>
    covers(row.data_start,row.data_end,periodStart,periodEnd))
  const g = qualifying[0]
  if (qualifying.length !== 1 || !g || !isEvidenceUuid(g.permission_link_id) ||
    !subset(g.object_ids,a.object_ids,objectId) || !subset(g.product_ids,a.product_ids,product) ||
    !subset(g.fields,a.field_sets,'quantity') || !covers(a.data_start,a.data_end,g.data_start,g.data_end) ||
    !covers(a.valid_from,a.valid_to,g.valid_from,g.valid_to) || !covers(g.data_start,g.data_end,periodStart,periodEnd)) throw denied
  const link = await db.from('ediel_assignment_permission_links').select('permission_id')
    .eq('company_id',companyId).eq('id',g.permission_link_id).eq('assignment_id',mandateId).maybeSingle()
  const permissionId = link.data?.permission_id
  if (link.error || !isEvidenceUuid(permissionId)) throw denied
  const [permission, site] = await Promise.all([
    db.from('metering_permissions').select('*').eq('company_id',companyId).eq('id',permissionId)
      .eq('customer_id',customerId).maybeSingle(),
    db.from('metering_permission_sites').select('*').eq('company_id',companyId).eq('customer_id',customerId)
      .eq('metering_permission_id',permissionId).eq('facility_id',objectId).maybeSingle(),
  ])
  const p = permission.data, s = site.data
  const z14 = p?.inbound_z14_message_id ?? p?.source_z14_message_id
  const mode = assessment.mode === 'V' ? 'S17' : 'S18'
  if (permission.error || site.error || !p || !s || s.grid_area_code !== input.area || !isEvidenceUuid(z14) ||
    (p.source_z14_message_id != null && p.source_z14_message_id !== z14) ||
    (p.grid_owner_id != null && p.grid_owner_id !== ownerId) ||
    (p.metering_point_id != null && p.metering_point_id !== pointId) ||
    (p.customer_site_id != null && p.customer_site_id !== siteId) || (p.site_id != null && p.site_id !== siteId) ||
    (s.site_id != null && s.site_id !== siteId) || (s.metering_point_id != null && s.metering_point_id !== pointId) ||
    !['approved','active','partially_approved'].includes(p.status) || !['active','approved'].includes(s.status) ||
    (p.product_code != null && p.product_code !== product) || !covers(s.start_at,s.end_at,g.data_start,g.data_end) ||
    (s.permission_end_at != null && !covers(s.start_at,s.permission_end_at,periodStart,periodEnd)) ||
    (p.approved_start_at != null && !covers(p.approved_start_at,p.approved_end_at,periodStart,periodEnd)) ||
    s.metadata?.source !== 'inbound_prodat_z14' || s.metadata.edielMessageId !== z14 ||
    s.metadata.mode !== mode || s.metadata.product !== product || p.metadata?.marketPermission?.mode !== mode ||
    p.metadata.marketPermission.sourceZ14 !== z14 || p.metadata.marketPermission.dsoActor !== p.grid_owner_ediel_id) throw denied
  // The Z14 projector stores each approved object separately. Multi-point
  // permissions cannot copy one local point/site id onto every response.
  const objects: unknown = p.metadata.marketPermission.objects
  if (!Array.isArray(objects) || !clean(p.rff_li_reference) || !clean(s.metadata.permissionId)) throw denied
  const matches = objects.filter(row => row?.point === objectId)
  const own = matches[0]
  if (matches.length !== 1 || own.status !== 'A74' || own.identityAgency !== '9' ||
    (own.projectionHeld !== undefined && own.projectionHeld !== false) ||
    own.li !== p.rff_li_reference || own.reason !== mode || own.gridArea !== input.area ||
    own.product !== product || own.permissionId !== s.metadata.permissionId ||
    (p.permission_id != null && p.permission_id !== own.permissionId) ||
    (p.permission_reference != null && p.permission_reference !== own.permissionId)) throw denied
  const [original, provider, network] = await Promise.all([
    db.from('ediel_messages').select('id,message_standard,raw_payload,message_received_at,execution_context_snapshot').eq('company_id',companyId).eq('environment',environment)
      .eq('id',z14).eq('direction','inbound').eq('message_family','PRODAT').eq('message_code','Z14').maybeSingle(),
    db.from('tenant_actor_identifiers').select('identifier_value,valid_from,valid_to').eq('company_id',companyId)
      .eq('environment',environment).eq('actor_id',actorId).eq('identifier_type','EdielId')
      .lte('valid_from',now).or('valid_to.is.null,valid_to.gt.' + now).maybeSingle(),
    db.from('grid_owners').select('ediel_id').or(`company_id.is.null,${postgrestEq('company_id', companyId)}`).eq('environment',environment)
      .eq('id',ownerId).eq('platform_market_actor_id',networkActorId).eq('is_active',true).maybeSingle(),
  ])
  if (original.error || !original.data || provider.error || !provider.data || network.error || !network.data ||
    !validUtiltsEdielIdentity(provider.data.identifier_value) || provider.data.identifier_value !== p.metadata.marketPermission.legalActor ||
    !validUtiltsEdielIdentity(network.data.ediel_id) || network.data.ediel_id !== p.grid_owner_ediel_id) throw denied
  const z13 = p.outbound_z13_message_id ?? p.source_z13_message_id
  if (!isEvidenceUuid(z13) || (p.source_z13_message_id != null && p.source_z13_message_id !== z13) ||
    !isEvidenceUuid(g.id) || !Number.isSafeInteger(a.scope_basis_version) || a.scope_basis_version < 1 ||
    provider.data.identifier_value !== input.legalSender || network.data.ediel_id !== input.legalNetwork) throw denied
  const { readE73Z14Structure } = await import('./e73Z14Structure')
  const evidence = await readE73Z14Structure(original.data, {
    companyId,environment,actorUserId:input.actorUserId,legalSender:input.legalSender,legalNetwork:input.legalNetwork,
    objectId,area:input.area,product,installation:input.installation,li:p.rff_li_reference,permissionId:s.metadata.permissionId,
    mode, periodStart,periodEnd,z13,z14,assignmentId:mandateId,scopeBasisVersion:a.scope_basis_version,permissionRowId:permissionId,
    grantId:g.id,assignmentVersion:assessment.assignmentVersion,
  })
  const receipt = await db.rpc('ediel_permission_source_is_current_v1', {
    p_company_id:companyId, p_permission_id:permissionId, p_source_z14_message_id:z14,
  })
  const at = instant(new Date().toISOString())!
  if (receipt.error || receipt.data !== true || ![a,g,provider.data].every(row =>
    (instant(row.valid_from) ?? at + BigInt(1)) <= at && (row.valid_to === null || (instant(row.valid_to) ?? at) > at))) throw denied
  return { ...evidence,objectId,identityAgency:'9',periodStart,periodEnd,
    legalSender:input.legalSender,legalNetwork:input.legalNetwork }
}

// Resolve only the source document for a new staff request. No route or
// dispatch authority is granted here. The selected route must independently
// pass assertE73RequestAgreement on preparation, queueing and every send.
export async function staffE73Document(input: {
  companyId:string; actorUserId:string; environment:'test'|'production'
  customerId:string; siteId:string; pointId:string; ownerId:string; start:string; end:string
}): Promise<string|null> {
  const {companyId,actorUserId,environment,customerId,siteId,pointId,ownerId,start,end}=input
  const denied=new Error('utilts_e73_agreement_required')
  const {isEvidenceUuid}=await import('./durableSourceDiscovery')
  if (![companyId,actorUserId,customerId,siteId,pointId,ownerId].every(isEvidenceUuid) ||
    !['test','production'].includes(environment)) throw denied
  const {assertEdielTenantActor}=await import('@/lib/ediel/services/authorization')
  await assertEdielTenantActor({companyId,actorUserId,permission:'communication.write'})
  const {supabaseService:db}=await import('@/lib/supabase/service')
  const [site,point,owner]=await Promise.all([
    db.from('customer_sites').select('grid_area_code,site_type').eq('company_id',companyId).eq('customer_id',customerId)
      .eq('grid_owner_id',ownerId).eq('id',siteId).maybeSingle(),
    db.from('metering_points').select('meter_point_id').eq('company_id',companyId).eq('customer_id',customerId)
      .eq('grid_owner_id',ownerId).eq('site_id',siteId).eq('id',pointId).maybeSingle(),
    db.from('grid_owners').select('platform_market_actor_id,ediel_id').or(`company_id.is.null,${postgrestEq('company_id', companyId)}`)
      .eq('environment',environment).eq('is_active',true).eq('id',ownerId).maybeSingle(),
  ])
  if (site.error || point.error || owner.error || !site.data || !point.data || !owner.data ||
    !isEvidenceUuid(owner.data.platform_market_actor_id) || !validUtiltsEdielIdentity(owner.data.ediel_id)) throw denied
  const {utiltsBilateralKapabilitet}=await import('./bilateralaAvtal')
  const now=new Date().toISOString()
  // Do not guess the role in the presence of multiple current agreements.
  const {data:a,error}=await db.from('tenant_bilateral_agreements').select('id,source_reference,terms')
    .eq('company_id',companyId).eq('environment',environment).eq('counterparty_actor_id',owner.data.platform_market_actor_id)
    .eq('capability_code',utiltsBilateralKapabilitet('E73')).eq('is_enabled',true)
    .eq('terms->>seriesId',pointId).eq('terms->>requestedType','E66')
    .lte('valid_from',now).or('valid_to.is.null,valid_to.gt.'+now).maybeSingle()
  if (error || !a || !isEvidenceUuid(a.id) || !clean(a.source_reference)) throw denied
  const terms=a.terms
  if (terms?.senderRole==='DGI') return null
  const mandateId=terms?.mandateId
  if (terms?.senderRole!=='DDQ' || !isEvidenceUuid(mandateId) || terms.agreementId!==a.id ||
    terms.networkEdielId!==owner.data.ediel_id || terms.receiverRole!=='MDR' ||
    terms.queryRight!==true || terms.receiveRight!==true || !point.data.meter_point_id ||
    terms.series?.objectId!==point.data.meter_point_id || terms.series?.area!==e73GridAreaCode(site.data.grid_area_code) ||
    terms.series?.periodStart!==start || terms.series?.periodEnd!==end) throw denied
  const {e73InstallationDirection}=await import('./e73RequestCodes')
  if (terms.series.objectKind!=='point' || terms.series.agency!=='9' ||
    !['consumption','production','förbrukning','produktion'].includes(String(site.data.site_type ?? '').trim().toLowerCase()) ||
    terms.series.installation!==e73InstallationDirection(site.data.site_type)) throw denied
  await checkE73Sender({companyId,environment,legalSender:terms.legalEdielId,
    transportSender:staffBeforeRoute,role:'DDQ'})
  const scope=await db.from('authorization_scopes').select('authorization_document_id')
    .eq('company_id',companyId).eq('customer_id',customerId).eq('id',mandateId).eq('status','active')
    .eq('covers_metering_data',true).is('revoked_at',null).maybeSingle()
  const documentId=scope.data?.authorization_document_id
  if (scope.error || !isEvidenceUuid(documentId)) throw denied
  await checkDdq({companyId,customerId,siteId,pointId,mandateId,documentId})
  return documentId
}
