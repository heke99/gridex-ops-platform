// Synthetic ports adapted from ediel-r443-e73-location. Real queue and send agreement checks.
import type { EdielMessageRow } from '@/lib/ediel/types'
import { assertE73RequestAgreement } from '@/lib/ediel/utilts/e73LocationReview'
import { assertSealedE73Agreement } from '@/lib/ediel/flows/utiltsSupplierRequest'
import { sendEdielMessageViaSmtp } from '@/lib/ediel/transport/index.part-2'
vi.mock('@/lib/ediel/testing/negativeFixtureAuthority',()=>({resolveSourceQualifiedNegativeFixtureForMessage:async()=>null}))
const fenced = vi.hoisted(() => vi.fn())
vi.mock('@/lib/ediel/sources/correctionOutboundDispatch',()=>({sendCorrectionFencedEmail:fenced}))
const provider = vi.hoisted(() => vi.fn())
vi.mock('@/lib/email/sendEdielEmail',()=>({sendEdielEmail:provider}))
vi.mock('@/lib/ediel/transport/acceptedProjection',()=>({readAcceptedEdielTransportProjection:async()=>null}))
vi.mock('@/lib/ediel/production/sendValidationSources',()=>({readFreshEdielSendValidationSources:async()=>({})}))
vi.mock('@/lib/ediel/rulebook/sendGuards',()=>({assertRegistryRulebookAllowsSend:async()=>null}))
vi.mock('@/lib/ediel/core/sourceRulePackEvidence',()=>({captureEdielSourceRulePackEvidence:async()=>null}))
import { buildUtiltsOutboundDraft } from '@/lib/ediel/utilts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const db = vi.hoisted(() => ({ from: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: db }))
const ports = vi.hoisted(() => ({
  authorize: vi.fn(), identity: vi.fn(), structure: vi.fn(), certificate: vi.fn(), assignment: vi.fn(),
}))
vi.mock('@/lib/ediel/services/authorization', () => ({
  assertEdielTenantActor: ports.authorize, assessEdielServiceAssignment: ports.assignment,
}))
vi.mock('@/lib/ediel/tenant/tenantEdielIdentity', () => ({
  resolveCanonicalTenantEdielIdentityWithEvidence: ports.identity,
  EDIEL_TRANSPORT_AGENT_RELATION_TYPE: 'ediel_transport_agent',
}))
vi.mock('@/lib/ediel/sources/dataRequestStructure', () => ({ requireDataRequestStructure: ports.structure }))
vi.mock('@/lib/ediel/security/outboundRecipientCertificate', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/ediel/security/outboundRecipientCertificate')>(),
  resolveOutboundRecipientCertificate: ports.certificate,
}))
const binding = {periodStart:'2026-11-01T00:00:00Z',periodEnd:'2026-11-02T00:00:00Z'}
const source = {objectId:'735999260731000007'}
const scope = {now:new Date('2026-11-10T00:00:00Z')}
describe.each([
  ['23-DDQ-E66-S','E66','60'],
  ['23-DDQ-E66-T','E66','15'],
  ['23-DDQ-S02-S','S02','60'],
] as const)('DDQ transport authority %s', (app, requested, resolution) => {
  const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
  const companyId = id(1), actorUserId = id(2), requestId = id(3), routeId = id(4), environment = 'test'
  const own = { company_id: companyId }, tenant = { ...own, environment }
  const customer = { ...own, customer_id: id(5) }
  const site = { ...customer, site_id: id(6), grid_owner_id: id(7) }
  const subject = { ...site, metering_point_id: id(8) }
  const times = { valid_from: '2026-10-01T00:00:00Z', valid_to: '2027-01-01T00:00:00Z' }
  const active = { ...tenant, ...times, is_enabled: true }
  const request = { ...subject, id: requestId, request_scope: 'meter_values', status: 'pending', request_payload: {requestedMessageCode:requested,requested_resolution:resolution},
    requested_period_start: binding.periodStart, requested_period_end: binding.periodEnd, authorization_document_id: id(9) }
  const transactionId = 'T73' + requestId.replaceAll('-', '')
  const expected = { customerId: id(5), siteId: id(6), pointId: id(8), ownerId: id(7),
    requestedMessageCode: requested, transactionReference: transactionId, applicationReference: app,
    start: binding.periodStart, end: binding.periodEnd, routeProfileId: id(10), bilateralCapabilityId: id(11),
    meterIdentifier: source.objectId, sender: '12345', receiver: '54321' }
  const input = { companyId, actorUserId, environment, requestId, routeId, expected } as const
  const agreement = { ...active, id: id(12), capability_code: 'utilts_e73', counterparty_actor_id: id(13),
    source_reference: 'signed', terms: {
      agreementId: id(12), mandateId: id(14), seriesId: id(8), legalEdielId: '12345', networkEdielId: '54321',
      senderRole: 'DDQ', receiverRole: 'MDR', requestedType: requested, queryRight: true, receiveRight: true,
      series: { objectKind: 'point', objectId: source.objectId, agency: '9', installation: 'E17',
        area: 'TES', areaIn: null, areaOut: null, periodStart: binding.periodStart, periodEnd: binding.periodEnd },
    } }
  const identity = { companyId, environment, legalActorId: id(15), legalEdielId: '12345', transportActorId: id(15),
    transportEdielId: '12345', roleCodes: ['electricity_supplier'], representedByTransportAgent: false, transportRelationId: null }
  const method=resolution==='60'?'Z02':'Z04'
  const selection = { status:'selected', coverage:{supplyPeriodId:id(71), baselineSourceMessageId:id(72)},
    states:[{sourceMessageId:id(73), assessmentId:id(74), meterSourceMessageId:id(75), registerSourceMessageId:id(76),
      measurements:{measurementMethod:{value:method, sourceMessageId:id(77)}}}] }
  const parsed = { measurementMethod:method, resolution, readingFrequency:'D', timeSeriesProduct:'8716867000030',
    structuralSource:{snapshotId:id(78), readsetHash:'a'.repeat(64), selection} }
  const common = { id: id(16), ...subject, environment, direction: 'outbound', message_standard: 'edifact',
    message_family: 'UTILTS', message_code: 'E73', grid_owner_data_request_id: requestId, communication_route_id: routeId,
    sender_ediel_id: '12345', receiver_ediel_id: '54321', route_profile_id: id(10), transaction_reference: transactionId,
    application_reference: app, receiver_email: 'grid@example.invalid', status: 'prepared' }
  type Row = Record<string, unknown>
  let rows: Record<string, Row[]>
  let raw: string
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(scope.now)
    db.from.mockReset()
    ports.authorize.mockReset().mockResolvedValue(undefined)
    ports.assignment.mockReset()
    ports.identity.mockReset().mockImplementation(async ({asOf}) => ({ identity, evidence: { evaluatedAt: asOf, completeness: 'exact_count' } }))
    ports.structure.mockReset().mockResolvedValue({ legalSupplier: '12345', legalNetwork: '54321', objectId: source.objectId,
      identityAgency: '9', periodStart: binding.periodStart, periodEnd: binding.periodEnd, snapshotId:id(79), readsetHash:'b'.repeat(64),
      selection:structuredClone(selection), resolution,
      fields: { productCode: '8716867000030', measurementMethod:method, reportingFrequency:'D' } })
    ports.certificate.mockReset().mockResolvedValue({ id: id(17), fingerprintSha256:'a'.repeat(64), recipientCertificates:[{id:id(17),fingerprintSha256:'a'.repeat(64)}] })
    raw = (await buildUtiltsOutboundDraft({
      code: 'E73', environment, senderEdielId: '11111', receiverEdielId: '54321',
      externalReference: 'E73' + requestId.replaceAll('-', ''), transactionReference: transactionId, applicationReference: app,
      payload: { requestedMessageCode: requested, resolution, legalSenderEdielId: '12345', legalReceiverEdielId: '54321',
        meterPointId: source.objectId, gridAreaId: 'TES', periodStart: binding.periodStart, periodEnd: binding.periodEnd },
    })).rawPayload!
    rows = structuredClone({
      grid_owner_data_requests: [request],
      ediel_messages: [{ ...common, raw_payload: raw }],
      tenant_message_capabilities: [{ ...active, id: id(11), message_family: 'UTILTS', message_code: 'E73', direction: 'outbound', bilateral: true }],
      platform_actor_identifiers: [{ actor_id:id(13), identifier_type:'EdielId', identifier_value:'54321', is_verified:true, valid_from:null,valid_to:null }],
      grid_owners: [{ ...tenant, id: id(7), platform_market_actor_id: id(13), ediel_id: '54321', is_active: true }],
      customer_sites: [{ ...customer, id: id(6), grid_owner_id: id(7), site_type: 'consumption', grid_area_code: 'TES' }],
      metering_points: [{ ...site, id: id(8), meter_point_id: source.objectId }],
      communication_routes: [{ ...own, id: routeId, environment_type: 'bilateral_test', grid_owner_id: id(7), is_active: true }],
      ediel_route_profiles: [{ ...active, id: id(10), communication_route_id: routeId, sender_ediel_id: '12345',
        receiver_ediel_id: '54321', receiver_email: common.receiver_email, receiver_certificate_id: id(17), is_active: true }],
      tenant_bilateral_agreements: [agreement],
      customer_authorization_documents: [{ ...customer, id: id(9), site_id: id(6), metering_point_id: id(8), status: 'signed', power_of_attorney_id: id(18) }],
      authorization_scopes: [{ ...customer, id: id(14), authorization_document_id: id(9), status: 'active', revoked_at: null,
        valid_from: '2026-10-01', valid_to: null, covers_metering_data: true, signed_scope_snapshot: ['metering_data'] }],
      powers_of_attorney: [{ ...customer, id: id(18), signed_scope_snapshot:['metering_data'], document_id:id(9), site_id: id(6), metering_point_id: id(8), status: 'signed',
        revoked_at: null, signed_at: times.valid_from, valid_from: '2026-10-01', valid_to: null, valid_until: null, expires_at: null }],
    })
    db.from.mockImplementation((table: string) => {
      let found = rows[table] ?? []
      const query = {
        select: () => query,
        eq: (field: string, value: unknown) => {
          found = found.filter(row => (field.startsWith('terms->>') ? (row.terms as Row)[field.slice(8)] : row[field]) === value)
          return query
        },
        contains: (field:string, required:string[]) => {
          found=found.filter(row=>Array.isArray(row[field]) && required.every(v=>(row[field] as unknown[]).includes(v)))
          return query
        },
        ilike: (field: string, value: string) => query.eq(field, value),
        is: (field: string, value: unknown) => query.eq(field, value),
        lte: (field: string, value: string) => { found = found.filter(r => String(r[field]) <= value); return query },
        or: () => { found = found.filter(r => r.valid_to === null || String(r.valid_to) > scope.now.toISOString()); return query },
        limit: async (n: number) => ({ data: found.slice(0, n), count: found.length, error: null }),
        maybeSingle: async () => ({ data: found.length === 1 ? found[0] : null, error: found.length > 1 ? {} : null }),
      }
      return query
    })
  })
  afterEach(() => { vi.useRealTimers() })
  it.each([
    ...(requested === 'E66' ? [
      ['missing direction','customer_sites','site_type',null],
      ['unknown direction','customer_sites','site_type','unknown'],
    ] as const : []),
    ['changed direction','customer_sites','site_type','production'],
    ['mandate','tenant_counterparty_relations','mandate_roles',['energy_service_company']],
    ['receiver','ediel_route_profiles','receiver_email','changed@example.invalid'],
    ['SMTP recipient','ediel_route_profiles','smtp_to','other@example.invalid'],
    ['route address','communication_routes','target_email','other@example.invalid'],
    ['network identity','communication_routes','counterparty_ediel_id','33333'],
    ['route environment','communication_routes','environment_type','production'],
    ['sender identity','ediel_route_profiles','sender_ediel_id','33333'],
    ['recipient identity','ediel_route_profiles','receiver_ediel_id','33333'],
    ['application reference','ediel_route_profiles','application_reference','23-DGI-E66-T'],
    ['certificate','ediel_route_profiles','receiver_certificate_id',id(91)],
    ['power of attorney','powers_of_attorney','revoked_at',scope.now.toISOString()],
  ] as const)('stops queued DDQ E73 before SMTP after a change to %s', async (_change,table,column,value) => {
    ports.identity.mockImplementation(async ({asOf}) => ({
      identity: { ...identity, transportActorId:id(61), transportEdielId:'11111', transportRelationId:id(62), representedByTransportAgent:true },
      evidence: { evaluatedAt:asOf, completeness:'exact_count', records:{ transportIdentifiers:[
        { ...times, is_verified:true, identifier_value:'11111' },
      ] } },
    }))
    const relation = { ...active, id:id(62), counterparty_actor_id:id(61), relation_type:'ediel_transport_agent',
      mandate_roles:['electricity_supplier'], edi_agreement_reference:'signed', edi_agreement_signed_on:'2026-10-01', svk_approved_on:'2026-10-01' }
    rows.tenant_counterparty_relations = [relation]
    rows.ediel_route_profiles[0].sender_ediel_id = '11111'
    expect(raw).toContain('NAD+MS+12345:SVK:260')
    const row = rows.ediel_messages[0]
    Object.assign(row,{parsed_payload:{requestedMessageCode:requested,...parsed},validation_report:{},raw_payload:raw,sender_ediel_id:'11111',mime_type:'application/edifact',message_version:'E5SE5A'})
    await assertE73RequestAgreement({...input,expected:{...expected,sender:'11111'},stage:'queue',raw,messageId:common.id})
    row.status='queued'
    const sending = structuredClone(row) as unknown as EdielMessageRow
    await assertSealedE73Agreement(sending,actorUserId)
    const record = rows[table][0]
    const original = record[column]
    record[column] = value
    db.from.mockClear()
    await expect(sendEdielMessageViaSmtp(sending,{actorUserId})).rejects.toThrow('utilts_e73_agreement_required')
    expect(db.from).toHaveBeenCalledWith(table)
    expect(provider).not.toHaveBeenCalled()
    expect(fenced).not.toHaveBeenCalled()
    record[column] = original
    await assertSealedE73Agreement(sending,actorUserId)
  })
})
