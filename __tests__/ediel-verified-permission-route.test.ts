import { beforeEach, expect, it, vi } from 'vitest'
import type { ServicePermissionOriginBasis } from '@/lib/ediel/services/permissionOrigin'
import { resolvePermissionRoute } from '@/lib/ediel/flows/verifiedPermissionRoute'
import { resolveApplicationReferenceForProcess } from '@/lib/ediel/intent/applicationReferencePolicy'

const stubs = vi.hoisted(() => ({ rpc: vi.fn(), resolve: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: stubs.rpc } }))
vi.mock('@/lib/ediel/core/kernel', () => ({ resolveCanonicalOutboundContext: stubs.resolve }))
vi.mock('@/lib/ediel/capabilityFingerprint', () => ({ currentEdielCapabilityFingerprint: () => 'same-build' }))

const uid = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const origin = { providerCompanyId: uid(1), assignmentId: uid(2), expectedVersion: 7, actorUserId: uid(3),
  permissionId: uid(4), code: 'Z13' as const }
const basis: ServicePermissionOriginBasis = {
  status: 'authorized', companyId: uid(1), assignmentId: uid(2), assignmentVersion: 7, scopeBasisVersion: 1,
  permissionId: uid(4), permissionStateVersion: 1, code: 'Z13', environment: 'production',
  providerActorId: uid(5), dsoActorId: uid(6), legalSenderId: '11111', legalReceiverId: '22222',
  customerId: uid(7), customer: {}, mode: 'V', purposeCode: null, frequency: null, terminationReason: null,
  evidenceId: uid(8), evidenceSha256: 'a'.repeat(64), evidenceVersion: '1', li: null, reportingTerm: null,
  customerClassification: null, objects: [],
}
const app = resolveApplicationReferenceForProcess('metering_permission')
const proof = { companyId: uid(1), assignmentId: uid(2), permissionId: uid(4), dsoActorId: uid(6),
  messageCode: 'Z13', receiver: '22222', applicationReference: app, ackMode: 'contrl_and_aperak',
  gridOwnerId: uid(9), senderSettingId: uid(10), communicationRouteId: uid(11), routeProfileId: uid(12),
  registryRouteId: uid(13), sourceSha256: 'b'.repeat(64), capabilityFingerprint: 'same-build' }
const resolved = { companyId: uid(1), environment: 'production', actor: { actor: { id: uid(10) } },
  routeSelectionSource: 'explicit_route', route: { id: uid(11), grid_owner_id: uid(9), company_id: uid(1), route_scope: 'metering_access' },
  routeRuntime: { route_profile_id: uid(12) }, receiverEdielId: '22222', applicationReference: app, ackMode: 'contrl_and_aperak' }

beforeEach(() => {
  stubs.rpc.mockReset().mockResolvedValue({ data: proof, error: null })
  stubs.resolve.mockReset().mockResolvedValue(resolved)
})

it.each(['Z13', 'Z18'] as const)('väljer rätt nätägare från uppdraget för %s', async code => {
  stubs.rpc.mockResolvedValue({ data: { ...proof, messageCode: code } })
  expect(app).toBe('23-DGI-PRODAT')
  expect(await resolvePermissionRoute({ ...origin, code }, { ...basis, code }, app)).toBe(resolved)
  expect(stubs.rpc).toHaveBeenCalledWith('ediel_verified_permission_route_v1', {
    p_company_id: uid(1), p_assignment_id: uid(2), p_actor_user_id: uid(3), p_expected_version: 7,
    p_permission_id: uid(4), p_code: code,
  })
  expect(stubs.resolve).toHaveBeenCalledWith({ companyId: uid(1), requestType: 'metering_access', environment: 'production',
    receiverEdielId: '22222', preferredRouteId: uid(11), applicationReference: app })
})

it.each([{ companyId: uid(99) }, { assignmentId: uid(99) }, { permissionId: uid(99) }, { messageCode: 'Z18' },
  { dsoActorId: uid(99) }, { receiver: '11111' }, { communicationRouteId: null }, { applicationReference: '23-DDQ-PRODAT' },
  { capabilityFingerprint: 'old' }, { ackMode: 'none' }, { sourceSha256: '' }])('stoppar felaktigt underlag %j', async patch => {
  stubs.rpc.mockResolvedValue({ data: { ...proof, ...patch } })
  expect(await resolvePermissionRoute(origin, basis, app)).toBeNull()
  expect(stubs.resolve).not.toHaveBeenCalled()
})

it('stoppar återkallat uppdrag och främmande vägval före kanoniskt uppslag', async () => {
  expect(await resolvePermissionRoute(origin, basis, app, uid(99))).toBeNull()
  stubs.rpc.mockResolvedValue({ data: null, error: null })
  expect(await resolvePermissionRoute(origin, basis, app)).toBeNull()
  expect(stubs.resolve).not.toHaveBeenCalled()
})

it.each([{ routeSelectionSource: 'auto_route' }, { routeRuntime: null }, { companyId: uid(99) },
  { actor: { actor: { id: uid(99) } } }, { route: { ...resolved.route, grid_owner_id: uid(99) } },
  { route: { ...resolved.route, id: uid(99) } }, { route: { ...resolved.route, route_scope: 'supplier_switch' } }])(
  'ingen reservväg när uppslaget har ändrats %j', async patch => {
    stubs.resolve.mockResolvedValue({ ...resolved, ...patch })
    expect(await resolvePermissionRoute(origin, basis, app, uid(11))).toBeNull()
  })

it('lämnar testmiljöns ordinarie vägval orört', async () => {
  await resolvePermissionRoute(origin, { ...basis, environment: 'test' }, app, uid(14))
  expect(stubs.rpc).not.toHaveBeenCalled()
  expect(stubs.resolve).toHaveBeenCalledWith(expect.objectContaining({ environment: 'test', preferredRouteId: uid(14) }))
})
