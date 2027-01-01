import { afterEach, expect, it, vi } from 'vitest'
import { scopedServiceFetch } from '@/lib/supabase/scopedServiceFetch'
import { syncVerifiedGridOwnerRoutes } from '@/lib/ediel/verifiedGridOwnerRoutes'
import { approveSendingAction } from '@/app/admin/ediel/certificate-trust/platform/send-actions'
import { approvalMessage } from '@/app/admin/ediel/certificate-trust/platform/SendApproval'

const io = vi.hoisted(() => ({ rpc: vi.fn(), source: vi.fn(), sender: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: async () => ({ userId: '00000000-0000-4000-8000-000000000001', isPlatformAdmin: true }) }))
vi.mock('@/lib/actor-registry/registryMarketSource', () => ({ requireElRegistryRouteSource: io.source }))
vi.mock('@/lib/ediel/core/actorRegistry', () => ({ resolveCanonicalActorContext: io.sender }))
vi.mock('@/lib/ediel/capabilityFingerprint', () => ({ currentEdielCapabilityFingerprint: () => 'test' }))
vi.mock('@/lib/ediel/routeProfileProductionReadiness', () => ({ checkPlannedProductionRoute: vi.fn() }))
vi.mock('@/lib/ediel/gridOwnerMailbox', () => ({ verifiedMeteringSmtp: () => ({}) }))

afterEach(() => { vi.restoreAllMocks(); vi.resetAllMocks() })
const target = { company: 'test', role: 'supplier', live: true, family: 'UTILTS', codes: ['E73'], receiverScopes: {}, application: null,
  actor: 'actor', source: 'source', setting: 'settings', sender: '12345', unb: '12345:1', receiver: '54321', address: 'test@example.invalid', subaddress: null }
const source = { actorId: target.actor, roles: ['grid_owner'], sourceSha256: target.source,
  wire: { ...target, environment: 'production', transport: 'smtp', partyId: target.receiver, interchangePartyId: target.receiver, applicationReference: null } }
const batch = { data: { targets: [target], total: 1, unmoved: [{ company: 'test', family: 'UTILTS', receiver: target.receiver, reason: 'waiting_for_check' }] } }
it('startar inte nästa kontroll när registerläsningen tog resten av tiden', async () => {
  let now = 0
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  io.rpc.mockResolvedValue(batch)
  io.source.mockImplementation(async () => { now = 20001; return source })
  expect(await syncVerifiedGridOwnerRoutes()).toMatchObject({ remaining: 1, failed: 0, opened: 0 })
  expect(io.source).toHaveBeenCalledOnce()
  expect(io.sender).not.toHaveBeenCalled()
  expect(io.rpc).toHaveBeenCalledOnce()
})
it('låter en påbörjad skrivning bli klar, utan en ny läsning efter tidsgränsen', async () => {
  let now = 0
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  io.source.mockResolvedValue(source)
  io.sender.mockResolvedValue({ actor: { id: target.setting }, actorRole: 'supplier', legalActorEdielId: '12345', transportActorEdielId: '12345' })
  io.rpc.mockResolvedValueOnce(batch).mockImplementationOnce(async () => {
    now = 20001
    return { data: { status: 'opened', companyId: 'test', routeProfileId: '00000000-0000-4000-8000-000000000002' } }
  }).mockResolvedValue(batch)
  expect(await syncVerifiedGridOwnerRoutes()).toMatchObject({ opened: 1, failed: 0, remaining: 0 })
  expect(io.rpc).toHaveBeenCalledTimes(2)
})
it('sätter egen tidsgräns för anrop och behåller den ursprungliga avbrytaren', async () => {
  const parent = new AbortController()
  let signal: AbortSignal | undefined
  const send = scopedServiceFetch('https://test.invalid', async (_url, init) => { signal = init?.signal ?? undefined; return new Response() })
  io.rpc.mockImplementation(async () => { await send('https://test.invalid', { signal: parent.signal }); return { data: { targets: [], total: 0 } } })
  await syncVerifiedGridOwnerRoutes()
  expect(signal).toBeInstanceOf(AbortSignal)
  expect(signal).not.toBe(parent.signal)
  parent.abort()
  expect(signal?.aborted).toBe(true)
})
it.each(['55P03', '57014', '42501'])('ger enbart upptagen databas en uppmaning att försöka igen (%s)', async code => {
  io.rpc.mockResolvedValue({ data: null, error: { code } })
  const result = await approveSendingAction({ planId: '00000000-0000-4000-8000-000000000001', listSha256: 'a'.repeat(64) })
  expect(result.status).toBe(code === '42501' ? 'unavailable' : 'busy')
  if (result.status === 'busy') expect(approvalMessage(result)).toContain('Försök igen om en stund')
})
