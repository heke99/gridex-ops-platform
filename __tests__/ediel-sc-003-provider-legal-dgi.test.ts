// masterplan: SC-003
import { emptyQuery } from './helpers/emptyQuery'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ServicePermissionOriginBasis } from '@/lib/ediel/services/permissionOrigin'
import type { EdielMessageIntent } from '@/lib/ediel/intent/types'
import type { resolveCanonicalOutboundContext } from '@/lib/ediel/core/kernel'
import type { createEdielMessageIntent } from '@/lib/ediel/intent/intentEngine'
import type { finalizeOutboundDraft } from '@/lib/ediel/flows/shared'

// Only authority/route and persistence ports are finite. The command adapters,
// captured-timing check, gateway, reporting context, renderer and codec run.
// This file does not mint legal authority or replace the genuine #497 proof.
const ports = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), actor: vi.fn(), route: vi.fn(),
  createIntent: vi.fn(), loadIntent: vi.fn(), validate: vi.fn(), update: vi.fn(),
  createRequest: vi.fn(), finalize: vi.fn(), queue: vi.fn(), version: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: ports.rpc, from: ports.from } }))
vi.mock('@/lib/ediel/services/authorization', () => ({ assertEdielTenantActor: ports.actor }))
vi.mock('@/lib/ediel/core/kernel', () => ({ resolveCanonicalOutboundContext: ports.route }))
vi.mock('@/lib/ediel/core/versionRegistry', () => ({ resolveCanonicalOutboundVersion: ports.version }))
vi.mock('@/lib/ediel/intent/intentEngine', () => ({ createEdielMessageIntent: ports.createIntent,
  getEdielMessageIntentById: ports.loadIntent, evaluateIntentValidation: ports.validate, updateIntentLifecycle: ports.update }))
vi.mock('@/lib/cis/db', () => ({ createOutboundRequest: ports.createRequest }))
vi.mock('@/lib/ediel/flows/shared', () => ({ finalizeOutboundDraft: ports.finalize, queuePreparedEdielMessage: ports.queue }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: vi.fn(() => { throw Error('unexpected retained-message read') }) }))
// Reads go through the real company filter. A write is still unexpected.
vi.mock('@/lib/supabase/tenantDb', async original => {
  const { tenantDb } = await original<typeof import('@/lib/supabase/tenantDb')>(), mutation = () => { throw Error('unexpected tenant mutation') }
  return { tenantDb: (companyId: string) => ({ from: (table: string) => ({ select: tenantDb(companyId).from(table).select, insert: mutation, update: mutation, upsert: mutation, delete: mutation }) }) }
})

import { prepareAndQueueServicePermissionZ13 } from '@/lib/ediel/flows/prodatServicePermission'
import { segmentComposite, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ids = { provider: uid(1), beneficiary: uid(2), assignment: uid(3), actor: uid(4), permission: uid(5),
  legal: uid(6), dso: uid(7), customer: uid(8), evidence: uid(9), intent: uid(10), request: uid(11), message: uid(12) }
const command = { providerCompanyId: ids.provider, assignmentId: ids.assignment, actorUserId: ids.actor, expectedVersion: 2 }
const basis = (): ServicePermissionOriginBasis => ({ status: 'authorized', companyId: ids.provider,
  assignmentId: ids.assignment, assignmentVersion: 2, scopeBasisVersion: 1, permissionId: ids.permission,
  permissionStateVersion: 1, code: 'Z13', environment: 'test', providerActorId: ids.legal, dsoActorId: ids.dso,
  legalSenderId: '21660', legalReceiverId: '54321', customerId: ids.customer,
  customer: { org_number: '5560360793', company_name: 'Synthetic contracted customer', country: 'SE' },
  mode: 'V', agreementReference: 'SYNTHETIC-REVIEWED-AGREEMENT', requestedMethod: 'Z04', purposeCode: 'B72',
  frequency: 'D', reportingTerm: 'bounded', customerClassification: 'nonprivate', terminationReason: null,
  evidenceId: ids.evidence, evidenceSha256: 'a'.repeat(64), evidenceVersion: 'SYNTHETIC-SOURCE-ONLY', li: null,
  requestTiming: { version: 1, evidenceId: ids.evidence, sourceHash: 'a'.repeat(64),
    sourceReference: 'synthetic://reviewed-network-contract', sourceVersion: 'SYNTHETIC-SOURCE-ONLY',
    networkStart: '2026-05-01', networkEnd: null, reviewId: uid(13), reviewerUserId: uid(14),
    reviewSequence: 1, scopeBasisVersion: 1, requestDay: '2026-10-01' },
  objects: [{ point: null, permissionId: null, product: '8716867000030', gridArea: 'TES',
    reportStart: '2026-09-01T00:00:00+01:00', reportEnd: '2027-01-01T00:00:00+01:00' }] })
const route = () => ({ companyId: ids.provider, environment: 'test',
  actor: { tenantIdentity: { legalActorId: ids.legal }, legalActorEdielId: '21660', marketRoles: ['energy_service_company'] },
  senderEdielId: '99111', receiverEdielId: '54321', senderSubAddress: null, receiverSubAddress: null,
  receiverMessageSubAddress: null, applicationReference: '23-DGI-PRODAT', route: { id: uid(15) },
  routeRuntime: { route_profile_id: uid(16) }, mailbox: null, receiverEmail: 'dso@example.invalid',
}) as Awaited<ReturnType<typeof resolveCanonicalOutboundContext>>
let origin: ServicePermissionOriginBasis | { status: 'held'; missing: string[] }
let coordinated: Record<string, unknown>, resolved: Record<string, unknown>, rendered = false
let intent: EdielMessageIntent

beforeEach(() => {
  vi.clearAllMocks(); origin = basis(); rendered = false
  coordinated = { status: 'permission_required', permissionId: ids.permission }
  resolved = { status: 'permission_required', permissionId: ids.permission }
  ports.actor.mockResolvedValue(undefined); ports.route.mockResolvedValue(route())
  ports.version.mockResolvedValue('26.A'); ports.validate.mockReturnValue({ ok: true }); ports.update.mockResolvedValue(undefined)
  ports.rpc.mockImplementation(async (name: string) => {
    if (name === 'ediel_coordinate_service_permission_v1') return { data: coordinated, error: null }
    if (name === 'ediel_resolve_service_permission_command_v1') return { data: resolved, error: null }
    if (name === 'ediel_service_permission_origin_v1') return { data: origin, error: null }
    if (name === 'ediel_reserve_service_permission_origin_v1') return { data: { status: 'reserved', messageId: rendered ? ids.message : null }, error: null }
    if (name === 'gridex_sharing_start_question_open_v1') return { data: false, error: null }
    throw Error('unexpected authority RPC: ' + name)
  })
  ports.from.mockImplementation((table: string) => {
    if (table === 'metering_permissions' || table === 'ediel_assignment_permission_links') return emptyQuery()
    if (table !== 'outbound_requests') throw Error('unexpected table access: ' + table)
    const query = { select: vi.fn(), eq: vi.fn(), contains: vi.fn(), order: vi.fn(), limit: vi.fn() }
    for (const key of ['select', 'eq', 'contains', 'order'] as const) query[key].mockReturnValue(query)
    query.limit.mockResolvedValue({ data: [], error: null }); return query
  })
  ports.createIntent.mockImplementation(async (input: Parameters<typeof createEdielMessageIntent>[0]) => {
    intent = { ...input, id: ids.intent, validationStatus: 'validated', renderStatus: 'not_rendered',
      outboxStatus: 'not_queued', direction: 'outbound' } as EdielMessageIntent
    return intent
  })
  ports.loadIntent.mockImplementation(async () => intent)
  ports.createRequest.mockResolvedValue({ id: ids.request })
  ports.finalize.mockImplementation(async ({ draft }: Parameters<typeof finalizeOutboundDraft>[0]) => {
    rendered = true
    return { id: ids.message, company_id: draft.companyId, intent_id: draft.intentId,
      outbound_request_id: draft.outboundRequestId, status: 'draft', external_reference: draft.externalReference }
  })
  ports.queue.mockResolvedValue(undefined)
})
const noWire = () => {
  expect(ports.createIntent).not.toHaveBeenCalled(); expect(ports.createRequest).not.toHaveBeenCalled()
  expect(ports.finalize).not.toHaveBeenCalled(); expect(ports.queue).not.toHaveBeenCalled()
}

import {getEdielMessageById} from '@/lib/ediel/db'
const march = '2027-03-31T21:59:59Z'
const april = '2027-03-31T22:00:00Z'
function boundary(at:string) {
  vi.useFakeTimers({toFake:['Date']})
  vi.setSystemTime(new Date(at))
  const b = basis()
  b.requestTiming = {...b.requestTiming!,requestDay:at===march?'2027-03-31':'2027-04-01'}
  b.objects[0].reportStart='2027-03-20T00:00:00+01:00'
  b.objects[0].reportEnd='2027-05-01T00:00:00+01:00'
  origin=b
  ports.version.mockResolvedValue(at===march?'26.A':'27.A')
  return b
}
it('R21 March original retains LI, period and parties and cannot be queued twice in April',async()=>{
  try {
    boundary(march)
    expect(await prepareAndQueueServicePermissionZ13(command)).toMatchObject({status:'queued'})
    const draft=ports.finalize.mock.calls[0][0].draft
    for(const field of ['CAV+S17','RFF+LI:'+intent.transactionReference,'21660:160:SVK','54321:160:SVK','202703200000','202705010000']) expect(draft.rawPayload).toContain(field)
    vi.setSystemTime(new Date(april))
    const retained={id:ids.message,company_id:ids.provider,status:'sent',message_sent_at:march,raw_payload:draft.rawPayload}
    vi.mocked(getEdielMessageById).mockResolvedValueOnce(retained as unknown as Awaited<ReturnType<typeof getEdielMessageById>>)
    ports.createIntent.mockResolvedValueOnce(intent)
    const query=emptyQuery()
    query.limit=()=>Promise.resolve({data:[{id:ids.request,company_id:ids.provider}],error:null})
    ports.from.mockReturnValueOnce(emptyQuery()).mockReturnValueOnce(query)
    expect(await prepareAndQueueServicePermissionZ13(command)).toMatchObject({status:'existing',message:retained})
    expect(ports.queue).toHaveBeenCalledTimes(1)
    expect(ports.finalize).toHaveBeenCalledTimes(1)
    expect(ports.createRequest).toHaveBeenCalledTimes(1)
  } finally {vi.useRealTimers()}
})
it('R21 new April request cannot repeat unapproved March Z13 on the same DSO',async()=>{
  try {
    boundary(april)
    const prior=emptyQuery(), sent=emptyQuery()
    prior.not=()=>Promise.resolve({data:[{id:uid(38),outbound_z13_message_id:uid(39)}],error:null})
    sent.in=()=>Promise.resolve({data:[{id:uid(39),message_sent_at:march,receiver_ediel_id:'54321'}],error:null})
    ports.from.mockReturnValueOnce(prior).mockReturnValueOnce(sent)
    expect(await prepareAndQueueServicePermissionZ13(command)).toEqual({status:'held',missing:['z13_repeat_within_21_days'],earliestRepeatDate:'2027-04-22'})
    noWire()
  } finally {vi.useRealTimers()}
})
import {loadServiceReportingValidationContext} from '@/lib/ediel/services/reporting'
import type {EdielMessageRow} from '@/lib/ediel/types'
it.each([null,undefined,'S','unexpected','vh','VH '])('R21 holds unsupported mode %s before routing and before revalidation',async mode=>{
  const b=basis()
  if(mode===undefined) Reflect.deleteProperty(b,'mode')
  else Object.assign(b,{mode})
  origin=b
  await expect(prepareAndQueueServicePermissionZ13(command)).rejects.toThrow('ediel_permission_origin_result_invalid')
  expect(ports.route).not.toHaveBeenCalled()
  noWire()
  ports.rpc.mockResolvedValueOnce({data:{basis:b,intentId:ids.intent},error:null})
  const message={company_id:ids.provider,direction:'outbound',message_code:'Z13',intent_id:ids.intent,
    parsed_payload:{sourcePermissionBasis:b}} as unknown as EdielMessageRow
  await expect(loadServiceReportingValidationContext(message,ids.actor)).rejects.toThrow('ediel_permission_origin_result_invalid')
  expect(ports.from).not.toHaveBeenCalled()
})
it('R21 explicitly authorized VH still renders S18',async()=>{
  const b=basis()
  b.mode='VH'
  b.objects[0].reportStart='2026-06-01T00:00:00+01:00'
  b.objects[0].reportEnd='2026-09-01T00:00:00+01:00'
  origin=b
  expect(await prepareAndQueueServicePermissionZ13(command)).toMatchObject({status:'queued'})
  expect(ports.finalize.mock.calls[0][0].draft.rawPayload).toContain('CAV+S18')
})

describe('SC003 provider command through actual source gateway and DGI renderer', () => {
  it('retains the K assignment internally while P alone is the legal DGI actor on the queued wire', async () => {
    // The assignment-to-K relationship is an explicit fixture fact here; its
    // genuine native publication/linkage is qualified separately from #497.
    const mission = { providerCompanyId: ids.provider, beneficiaryCompanyId: ids.beneficiary, assignmentId: ids.assignment }
    expect(await prepareAndQueueServicePermissionZ13(command)).toMatchObject({ status: 'queued', message: { id: ids.message } })
    expect(ports.rpc).toHaveBeenCalledWith('ediel_coordinate_service_permission_v1', expect.objectContaining({
      p_provider_company_id: mission.providerCompanyId, p_assignment_id: mission.assignmentId, p_actor_user_id: ids.actor }))
    expect(ports.createRequest).toHaveBeenCalledWith(expect.objectContaining({ customerId: ids.customer,
      operationId: ids.permission, payload: expect.objectContaining({ serviceAssignmentId: mission.assignmentId }) }))
    const draft = ports.finalize.mock.calls[0][0].draft
    expect(draft.companyId).toBe(ids.provider); expect(draft.parsedPayload.sourcePermissionBasis.assignmentId).toBe(mission.assignmentId)
    const wire = tokenizeEdifact(draft.rawPayload)
    const fr = wire.segments.find(s => s.tag === 'NAD' && segmentComposite(s, 1, wire.una)[0] === 'FR')!
    expect(segmentComposite(fr, 2, wire.una)).toEqual(['21660', '160', 'SVK'])
    expect(draft.rawPayload).toContain('23-DGI-PRODAT')
    expect(draft.rawPayload).toContain('UNB+UNOC:3+99111:ZZ+54321:ZZ')
    for (const id of Object.values(ids)) expect(draft.rawPayload).not.toContain(id)
    expect(ports.queue).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ messageId: ids.message,
      actorUserId: ids.actor, intentId: ids.intent, outboundRequestId: ids.request }))
  })
  it.each(['customer_contract_absent', 'dso_contract_absent', 'privacy_roles_absent'])('holds %s before route, intent or wire effects', async missing => {
    origin = { status: 'held', missing: [missing] }
    expect(await prepareAndQueueServicePermissionZ13(command)).toEqual(origin)
    expect(ports.route).not.toHaveBeenCalled(); noWire()
  })
  it('a SaaS-only mission cannot become a market permission merely by asking the provider', async () => {
    coordinated = { status: 'held', permissionId: null, missing: ['assignment_evidence_unqualified'] }
    expect(await prepareAndQueueServicePermissionZ13(command)).toMatchObject({ status: 'held', missing: ['assignment_evidence_unqualified'] })
    expect(ports.rpc).toHaveBeenCalledOnce(); noWire()
  })
  it('rejects a K UUID substituted for the legal ESCO even with an ESCO role label', async () => {
    const forged = route(); forged.actor.legalActorEdielId = ids.beneficiary; ports.route.mockResolvedValue(forged)
    await expect(prepareAndQueueServicePermissionZ13(command)).rejects.toThrow('ediel_permission_canonical_legal_esco_required')
    noWire()
  })
  it('compatible market-permission reuse grants no beneficiary access and creates no second request or wire', async () => {
    resolved = { status: 'reuse_permission', permissionId: ids.permission, marketPermissionState: 'approved', accessGranted: false }
    expect(await prepareAndQueueServicePermissionZ13(command)).toEqual(resolved)
    expect(ports.route).not.toHaveBeenCalled(); noWire()
    expect(ports.rpc.mock.calls.map(([name]) => name)).toEqual(['ediel_coordinate_service_permission_v1', 'ediel_resolve_service_permission_command_v1'])
  })
  it('rejects a malformed reuse response that claims unrestricted access', async () => {
    resolved = { status: 'reuse_permission', permissionId: ids.permission, marketPermissionState: 'approved', accessGranted: true }
    await expect(prepareAndQueueServicePermissionZ13(command)).rejects.toThrow('ediel_service_permission_resolution_invalid')
    noWire()
  })
})

// The review and the command are independent safety boundaries. The RPC and
// route fixtures do not establish native authority or a persisted case watch.
describe('R09 B.Q20 producer mandate without a DGI role', () => {
  it.each(['Z13', 'Z18'] as const)('keeps %s under review and rejects the same legal actor without DGI before intent', async code => {
    const { reviewApplication } = await import('@/lib/ediel/rulebook/applicationReview')
    const { prepareAndQueueServicePermissionZ18 } = await import('@/lib/ediel/flows/prodatServicePermission')
    const operation = code === 'Z13' ? 'start' : 'end'
    const scope = { tenant: ids.provider, principal: ids.legal, counterpart: ids.dso,
      point: '735999999999999991', reference: ids.assignment, environment: 'test' as const }
    const mandate = { scope, source: ids.evidence, basis: 'producer_mandate', verified: true }
    expect(reviewApplication(scope, { kind: 'producer', operation, mandate })).toMatchObject({
      rule: 'B.Q20', status: 'investigate', watch: operation, route: null, externalCode: null,
      standaloneChecks: ['legal_person', 'mandate', 'injection_point', 'direction', 'recipient', 'format'],
    })

    // Even an affirmative source response and a DGI application reference
    // must not substitute for the canonical actor's missing market role.
    const source = basis()
    origin = { ...source, code, objects: source.objects.map(object => ({ ...object, point: scope.point })) }
    const candidate = route()
    ports.route.mockResolvedValue({ ...candidate, actor: { ...candidate.actor, marketRoles: [] } })
    const attempt = code === 'Z13'
      ? prepareAndQueueServicePermissionZ13(command)
      : prepareAndQueueServicePermissionZ18({ ...command, permissionId: ids.permission })
    await expect(attempt).rejects.toThrow('ediel_permission_canonical_legal_esco_required')
    expect(ports.rpc).toHaveBeenCalledWith('ediel_service_permission_origin_v1', {
      p_company_id: scope.tenant, p_assignment_id: scope.reference, p_actor_user_id: ids.actor,
      p_expected_version: command.expectedVersion, p_permission_id: ids.permission, p_code: code,
    })
    expect(ports.route).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      companyId: scope.tenant, environment: scope.environment, receiverEdielId: source.legalReceiverId,
    }))
    expect(ports.rpc.mock.calls.map(([name]) => name)).not.toContain('ediel_reserve_service_permission_origin_v1')
    noWire()
  })
})
