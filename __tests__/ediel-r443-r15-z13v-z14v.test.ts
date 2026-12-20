// Bounded profile/source projection: the origin, actor and version below are
// explicit synthetic inputs. No persisted request, native grant or send proof.
import { beforeEach, expect, it, vi } from 'vitest'
const io = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: io }))
vi.mock('@/lib/ediel/core/versionRegistry', () => ({ resolveCanonicalOutboundVersion: async () => '26.A' }))
import { buildServicePermissionDraft } from '@/lib/ediel/intent/renderers/servicePermission'
import { buildServiceReportingContext } from '@/lib/ediel/services/reporting'
import { assertReportingAuthority } from '@/lib/ediel/prodat/prodatReportingPermissionAuthority'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import type { ServicePermissionOriginBasis } from '@/lib/ediel/services/permissionOrigin'
import type { EdielMessageIntent } from '@/lib/ediel/intent/types'
import type { resolveCanonicalOutboundContext } from '@/lib/ediel/core/kernel'
import type { ProdatDependentConditionFacts } from '@/lib/ediel/prodat/prodatDependentConditionEngine'
import type { ProdatDateEventRow } from '@/lib/ediel/prodat/prodatDateEventAuthority'

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
function supplied<T>(value: T | undefined): T {
  if (value === undefined) throw Error('rendered authority row field required')
  return value
}
function fixture() {
  // Same declared input contract used by the existing service-origin suite;
  // these values do not stand in for the private origin RPC's authorization.
  const basis: ServicePermissionOriginBasis = {
    status: 'authorized', companyId: uid(1), assignmentId: uid(2), assignmentVersion: 1,
    scopeBasisVersion: 1, permissionId: uid(3), permissionStateVersion: 0, code: 'Z13',
    environment: 'test', providerActorId: uid(4), dsoActorId: uid(5), legalSenderId: '21660',
    legalReceiverId: '54321', customerId: uid(6),
    customer: { org_number: '5560360793', company_name: 'Synthetic Customer', country: 'SE', birth_date: '1990-01-01' },
    mode: 'V', requestedMethod: 'Z04', agreementReference: 'SOURCE-AGREEMENT', purposeCode: 'B72',
    frequency: 'D', reportingTerm: 'bounded', customerClassification: 'nonprivate', terminationReason: null,
    evidenceId: uid(7), evidenceSha256: 'a'.repeat(64), evidenceVersion: 'DECLARED-FIXTURE', li: null,
    objects: [{ point: null, permissionId: null, product: '8716867000030', gridArea: 'TES',
      reportStart: '2026-09-01T00:00:00+01:00', reportEnd: '2027-01-01T00:00:00+01:00' }],
  }
  const intent: EdielMessageIntent = {
    market: 'electricity', messageFamily: 'PRODAT', businessProcess: 'metering_permission', direction: 'outbound',
    senderEdielId: '99111', receiverEdielId: '54321', idempotencyKey: 'DECLARED-INTENT',
    validationStatus: 'validated', renderStatus: 'not_rendered', outboxStatus: 'not_queued',
    id: uid(8), routeProfileId: uid(9), companyId: uid(1), environment: 'test', messageCode: 'Z13',
    transactionReference: 'OWN-Z13-LI', interchangeReference: 'OWN-UNB', messageReference: '1',
    applicationReference: '23-DGI-PRODAT', payload: { externalReference: 'OWN-DOCUMENT', authorizationReference: 'SOURCE-AGREEMENT' },
  }
  const routeContext = {
    companyId: uid(1), environment: 'test', actor: { tenantIdentity: { legalActorId: uid(4) }, legalActorEdielId: '21660' },
    senderEdielId: '99111', receiverEdielId: '54321', senderSubAddress: null, receiverSubAddress: null,
    receiverMessageSubAddress: null, applicationReference: '23-DGI-PRODAT', route: { id: uid(10) },
    routeRuntime: { route_profile_id: uid(9) }, mailbox: null, receiverEmail: 'dso@example.invalid',
  } as Awaited<ReturnType<typeof resolveCanonicalOutboundContext>>
  return { basis, intent, routeContext, actorUserId: uid(11), outboundRequestId: uid(12) }
}
async function rendered() {
  const input = fixture(), before = structuredClone(input), draft = await buildServicePermissionDraft(input)
  const wire = tokenizeEdifact(draft.rawPayload!), rawSegments = wire.segments.map(s => s.raw)
  const expected = buildServiceReportingContext(input.basis, input.intent, input.routeContext, input.actorUserId)
  const facts = (draft.parsedPayload!.prodatEngine as { registerEvidence: { facts: ProdatDependentConditionFacts } }).registerEvidence.facts
  if (!draft.environment) throw Error('rendered environment required')
  const row: ProdatDateEventRow = { company_id: input.basis.companyId, environment: draft.environment, direction: draft.direction,
    message_code: draft.messageCode, sender_ediel_id: supplied(draft.senderEdielId), receiver_ediel_id: supplied(draft.receiverEdielId),
    sender_sub_address: null, receiver_sub_address: null, application_reference: supplied(draft.applicationReference),
    transport_type: supplied(draft.transportType), mailbox: null, receiver_email: supplied(draft.receiverEmail),
    communication_route_id: supplied(draft.communicationRouteId), route_profile_id: supplied(draft.routeProfileId) }
  return { input, before, draft, wire, rawSegments, facts, expected, row }
}
beforeEach(() => { vi.clearAllMocks(); io.rpc.mockImplementation(() => { throw Error('UNEXPECTED_DB') }); io.from.mockImplementation(() => { throw Error('UNEXPECTED_DB') }) })
import { reviewApplication } from '@/lib/ediel/rulebook/applicationReview'
import { buildProdatMessage } from '@/lib/ediel/prodat/buildProdat'
import { parseProdatMessage } from '@/lib/ediel/prodat/parser'
import { reportingObject, reportingZ14Selection } from './fixtures/prodat-reporting-permission'

it('R15 checks the parsed Z14V F302 against the original Z13V and independently supplied contract for the resolved point', async () => {
  const f = await rendered()
  assertReportingAuthority({ code: 'Z13', rawSegments: f.rawSegments, una: f.wire.una, facts: f.facts, expected: f.expected, row: f.row })
  const request = parseProdatMessage(f.draft.rawPayload!).lineItems[0]
  const selection = reportingZ14Selection(), obj = selection.objects[0], assoc = obj.requestAssociation
  if (obj.code !== 'Z14' || assoc?.kind !== 'known') throw Error('missing independent association')
  const original = reportingObject()
  const customer = { id: '5560360793', qualifier: 'SE1', agency: '260' }
  const legalRequester = { ...obj.legalRequester, id: '21660' }
  const li = 'OWN-Z13-LI', anj = 'SOURCE-AGREEMENT'
  selection.objects = [{ ...obj, li, anj, customer, legalRequester,
    term: { ...original.term, endMinute: '202701010000' },
    purpose: { ...original.purpose, legalActor: legalRequester, customer },
    requestAssociation: { ...assoc, li, anj, customer, legalRequester, purpose: { kind: 'present', code: 'B72' } },
  }]
  const built = buildProdatMessage({
    dependentConditionFacts: { reportingPermission: selection },
    companyId: uid(1), role: 'energy_service_company', businessCode: 'Z14', transactionSubtype: 'V',
    sender: { edielId: '54321' }, legalSenderId: '54321', receiver: { edielId: '99111' }, legalReceiverId: '21660', environment: 'test',
    meteringPoint: { id: 'A', gridArea: 'TES' },
    codedAttributes: { Z13: 'S17', Z04: 'Z04', Z12: 'D', Z14: '8716867000030', Z22: 'E17', Z23: 'A74', Z24: 'B72' },
    references: { LI: li, Z09: 'PERMISSION' }, customer: { id: customer.id, name: 'User', identityQualifier: 'SE1', idAgency: '260', country: 'SE' },
    installation: { address: 'Site', idAgency: '89' },
    dates: { reportStartDate: '202610010000', reportEndDate: '202701010000', observationLength: '15', observationLengthFormat: '806', permissionTimestamp: '202609191200' },
  })
  expect(built.validation.ok, JSON.stringify(built.validation)).toBe(true)
  const response = parseProdatMessage(built.rawEdifact).lineItems[0]
  expect(request).toMatchObject({ customerId: customer.id, lineItemReference: li, reportStartDate: '202609010000', reportEndDate: '202701010000' })
  expect(response).toMatchObject({ customerId: request.customerId, lineItemReference: request.lineItemReference, meteringPointId: 'A',
    reportStartDate: '202610010000', reportEndDate: request.reportEndDate, permissionId: 'PERMISSION' })
  const scope = { tenant: uid(1), principal: '21660', counterpart: '54321', point: 'A', reference: li, environment: 'test' as const }
  const networkStart = { scope, source: 'contract', basis: 'network_contract', verified: true, value: '202610010000' }
  const reply = { kind: 'Z14V', k02: '2026-09-19T12:00:00+02:00', f302: response.reportStartDate!,
    requested: { scope, source: 'original', basis: 'Z13V', verified: true, value: request.reportStartDate! }, networkStart } as const
  const shared = { rule: 'T.05', question: 'network_start', separate: 'F321', externalCode: null, route: null,
    deadline: { rule: 'KQ7', due: '2026-09-19T10:30:00.000Z' } }
  expect(reviewApplication(scope, reply)).toMatchObject({ ...shared, status: 'continue_checks' })
  for (const invalid of [null, { ...networkStart, verified: false }, { ...networkStart, value: '202610020000' },
    ...[{ point: 'B' }, { tenant: uid(2) }, { reference: 'OTHER' }, { principal: '99111' }].map(patch => ({ ...networkStart, scope: { ...scope, ...patch } }))]) {
    expect(reviewApplication(scope, { ...reply, networkStart: invalid })).toMatchObject({ ...shared, status: 'investigate' })
  }
})
