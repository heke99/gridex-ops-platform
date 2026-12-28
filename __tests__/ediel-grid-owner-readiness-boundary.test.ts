import { afterEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: io }))

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetAllMocks()
})

function inventory(result: unknown) {
  const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(),
    or: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue(result) }
  io.from.mockReturnValue(query)
}

it.each([{ data: null, error: null }, { data: null, error: { code: '42P01', message: 'missing' } }])(
  'avbryter när en inventering uteblir eller saknar schema', async result => {
    inventory(result)
    const { refreshActorCertificateStatuses, refreshRouteProfileProductionReadiness } = await import('@/lib/ediel/operations/actorAutoReadiness')
    await expect(refreshRouteProfileProductionReadiness()).rejects.toBeDefined()
    await expect(refreshActorCertificateStatuses()).rejects.toBeDefined()
    expect(io.rpc).not.toHaveBeenCalled()
  })

it('godtar ett verifierat tomt profilsvar', async () => {
  inventory({ data: [], error: null })
  const { refreshRouteProfileProductionReadiness } = await import('@/lib/ediel/operations/actorAutoReadiness')
  expect(await refreshRouteProfileProductionReadiness()).toEqual({ checked: 0, ready: 0, blocked: 0, errors: [] })
})

it.each(['egen@example.invalid', 'delad@example.invalid'])('binder faktisk SMTP-identitet till %s', async mailbox => {
  const { verifiedMeteringSmtp } = await import('@/lib/ediel/gridOwnerMailbox')
  for (const [key, value] of Object.entries({ EDIEL_SMTP_FROM: mailbox, EDIEL_SMTP_USER: mailbox.toUpperCase(),
    EDIEL_SMTP_HOST: 'smtp.example.invalid', EDIEL_SMTP_PASS: 'syntetiskt', EDIEL_SMTP_PORT: '465' })) vi.stubEnv(key, value)
  expect(verifiedMeteringSmtp(mailbox)).toEqual({ host: 'smtp.example.invalid', from: mailbox, port: 465 })
  expect(verifiedMeteringSmtp(null)).toBeNull()
  expect(verifiedMeteringSmtp('annat@example.invalid')).toBeNull()
  vi.stubEnv('EDIEL_SMTP_USER', 'annan@example.invalid')
  expect(verifiedMeteringSmtp(mailbox)).toBeNull()
})

it.each(['approve','resume','complete'] as const)('stoppar %s före aktiveringsanropet vid fel SMTP-konto för väntande E73', async mode => {
  const { activateCompanyProduction } = await import('@/lib/ediel/productionActivation')
  const mailbox = 'pending@example.invalid'
  vi.stubEnv('EDIEL_SMTP_FROM', mailbox)
  vi.stubEnv('EDIEL_SMTP_USER', 'annan@example.invalid')
  vi.stubEnv('EDIEL_SMTP_PASS', 'syntetiskt')
  const identity = { approvalFormVersion: 2, edielAddresses: [mailbox] }
  const role = { actorRole: 'supplier', messageFamily: 'UTILTS', identity }
  const companyId = '51600000-0000-4000-8000-000000000001'
  io.rpc.mockResolvedValueOnce({ data: { companyId, items: [role], attestations: [role] }, error: null })
  await expect(activateCompanyProduction({ mode, companyId, actorUserId: '51600000-0000-4000-8000-000000000002',
    configurationSnapshotId: 'current', readinessCheckId: 'ready', dryRunId: 'dry',
    expectedStateVersion: 4, heldDigest: null })).rejects.toThrow('SMTP')
  expect(io.rpc.mock.calls.map(([name]) => name)).toEqual(['ediel_production_attestation_view_v1'])
})
