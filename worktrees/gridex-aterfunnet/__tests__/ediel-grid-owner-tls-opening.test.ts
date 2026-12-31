import { beforeEach, expect, it, vi } from 'vitest'
import { finishVerifiedGridOwnerReadiness, syncVerifiedGridOwnerRoutes } from '@/lib/ediel/verifiedGridOwnerRoutes'

vi.mock('@/lib/actor-registry/registryMarketSource', () => ({
  requireElRegistryRouteSource: async (id: string) => {
    const row = id === meter.registry ? meter : prodat
    return { sourceSha256: row.source, actorId: row.actor, roles: ['grid_owner'],
      wire: { environment: 'production', family: row.family, address: row.address, transport: 'smtp', partyId: row.receiver,
        interchangePartyId: row.receiver, subaddress: row.subaddress, applicationReference: row.application } }
  },
}))
vi.mock('@/lib/ediel/core/actorRegistry', () => ({ resolveCanonicalActorContext: async () => ({
  actor: { id: prodat.setting }, actorRole: 'supplier', legalActorEdielId: '12345', transportActorEdielId: '12345',
}) }))

const io = vi.hoisted(() => ({ rpc: vi.fn(), smtp: vi.fn(), retry: vi.fn(), certificate: vi.fn() }))
vi.mock('@/lib/ediel/productionAttestation', () => ({ retryPendingProductionApprovals: io.retry }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))
vi.mock('@/lib/ediel/mailReadiness', () => ({ assertEdielSmtpReadiness: io.smtp }))
vi.mock('@/lib/ediel/security/outboundRecipientCertificate', () => ({ resolveOutboundRecipientCertificate: io.certificate }))
vi.mock('@/lib/ediel/capabilityFingerprint', () => ({ currentEdielCapabilityFingerprint: () => 'f'.repeat(64) }))

const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const company = id(1), other = id(2), approver = id(3), cert = id(4)
const smtp = { from: 'sender@example.invalid', host: 'smtp.example.invalid', port: 587 }
const prodat = {
  company, approver, live: true, registry: id(5), owner: id(6), actor: id(7), setting: id(8),
  sender: '12345', unb: '12345', receiver: '54321', address: 'receiver@example.invalid', subaddress: 'E', mailbox: smtp.from,
  role: 'supplier', family: 'PRODAT', code: null, codes: ['Z01', 'Z03'], application: null, prepared: null,
  receiverScopes: { [cert]: 'a'.repeat(64) }, source: 'b'.repeat(64), senderProof: { legal: id(9) },
}
const meter = { ...prodat, registry: id(10), family: 'UTILTS', codes: ['E73'], subaddress: null, receiverScopes: {} }
let targets: unknown[]
const live = () => syncVerifiedGridOwnerRoutes({ companyId: null, actorUserId: null })
const prepare = () => syncVerifiedGridOwnerRoutes({ companyId: company, actorUserId: approver })
const writes = () => io.rpc.mock.calls.filter(([name]) => name === 'ediel_open_verified_grid_owner_route_v1').map(([, args]) => args)

beforeEach(() => {
  vi.resetAllMocks()
  targets = [prodat]
  io.smtp.mockReturnValue({ ...smtp, password: 'REDACTED', user: 'excluded' })
  io.certificate.mockResolvedValue({ id: cert, fingerprintSha256: 'c'.repeat(64), ownerEdielId: '54321' })
  io.rpc.mockImplementation(async (name, args) => {
    if (name === 'ediel_verified_grid_owner_routes_v1') return { data: { targets, total: targets.length }, error: null }
    if (name !== 'ediel_open_verified_grid_owner_route_v1') throw Error('unexpected RPC')
    return { data: { status: args.p_actor_user_id ? 'prepared' : 'opened', routeProfileId: id(11), companyId: args.p_company_id }, error: null }
  })
})

it('binder godkänd Z03, mottagarcertifikat och kvittens till rätt bolag utan SMTP-hemligheter', async () => {
  expect(await live()).toMatchObject({ opened: 1, prepared: 0, held: 0 })
  expect(io.certificate).toHaveBeenCalledWith(expect.objectContaining({
    companyId: company, environment: 'production', ownEdielId: '12345', receiverEdielId: '54321',
    smtpTo: prodat.address, receiverSubaddress: 'E', businessCode: 'Z03', messageFamily: 'PRODAT',
  }))
  expect(writes()).toEqual([{
    p_company_id: company, p_actor_user_id: null, p_capability_fingerprint: 'f'.repeat(64), p_candidate: prodat,
    p_certificate_id: cert, p_certificate_fingerprint: 'c'.repeat(64),
    p_projection: { scope: 'supplier_switch', ack: 'contrl_and_aperak', application: '23-DDQ-PRODAT', smtp },
  }])
})

it('låter inte Z01 låna Z03-kvittensen och byter inte ut en deklarerad referens', async () => {
  targets = [{ ...prodat, code: 'Z01' }, { ...prodat, company: other, code: 'Z03', application: '23-DGI-PRODAT' }]
  await live()
  expect(writes()).toHaveLength(1)
  expect(writes()[0].p_projection).toMatchObject({ ack: 'contrl_only', application: '23-DDQ-PRODAT' })
})

it('förbereder enbart intygsgivarens bolag och tar aldrig ett mottagarcertifikat för nätägarens UTILTS', async () => {
  targets = [{ ...meter, live: false }, { ...meter, live: false, company: other }, prodat]
  expect(await prepare()).toMatchObject({ prepared: 1, opened: 0 })
  expect(io.rpc.mock.calls[0][1]).toMatchObject({ p_actor_user_id: approver, p_company_id: company })
  expect(io.certificate).not.toHaveBeenCalled()
  expect(io.smtp).not.toHaveBeenCalled()
  expect(writes()).toHaveLength(1)
  expect(writes()[0]).toMatchObject({
    p_actor_user_id: approver, p_company_id: company, p_certificate_id: null, p_certificate_fingerprint: null,
    p_projection: { scope: 'meter_values', application: null },
  })
})

it('isolerar ett certifikatfel och ett ändrat underlag från nästa bolag', async () => {
  targets = [prodat, { ...meter, company: other }]
  io.certificate.mockRejectedValue(Error('held'))
  expect(await live()).toMatchObject({ opened: 1, held: 1 })
  expect(writes().map(row => row.p_company_id)).toEqual([other])
  io.certificate.mockResolvedValue({ id: id(12), fingerprintSha256: 'a'.repeat(64), ownerEdielId: '54321' })
  expect(await live()).toMatchObject({ opened: 1, held: 1 })
  expect(writes().map(row => row.p_company_id)).toEqual([other, other])
})

it('väljer aldrig godtyckligt mellan alternativ eller skriver vid motsägande transport', async () => {
  targets = [prodat, { ...prodat, registry: id(13) }, { ...meter, receiverScopes: prodat.receiverScopes }]
  await live()
  expect(writes()).toEqual([])
})

it('håller en äldre generisk väg med motstridiga kodkrav och behåller den befintliga profilen', async () => {
  targets = [{ ...prodat, prepared: id(15) }]
  expect(await live()).toMatchObject({ held: 1 })
  expect(writes()).toHaveLength(0)
})

it('räknar inte en spärr eller ett svar från ett annat bolag som en öppnad väg', async () => {
  targets = [meter, prodat]
  io.rpc.mockResolvedValueOnce({ data: { targets, total: 3 } })
    .mockResolvedValueOnce({ data: { status: 'held' } })
    .mockResolvedValueOnce({ data: { status: 'opened', companyId: other, routeProfileId: id(14) } })
  expect(await live()).toMatchObject({ opened: 0, held: 1, failed: 1, remaining: 1 })
})

const checked = { ok: true, run_id: id(42) }
const full = {
  ok: true, blankSubaddresses: { ok: true }, backfill: checked,
  certificates: { ...checked, external_certificate_lookup: { failed: 0 } },
  routeProfiles: { checked: 1, ready: 1, blocked: 0, errors: [] }, autoSend: checked,
}

it('kör inget öppnande eller godkännande efter ett misslyckat eller ofullständigt förarbete', async () => {
  for (const change of [
    { backfill: { ...checked, ok: false } },
    { certificates: { ...full.certificates, ok: false } },
    { certificates: { ...checked, external_certificate_lookup: { failed: 1 } } },
    { routeProfiles: { ...full.routeProfiles, errors: [{ routeProfileId: id(1), error: 'prov' }] } },
    { autoSend: { ...checked, ok: false } },
    { autoSend: { ok: true } },
  ]) {
    expect(await finishVerifiedGridOwnerReadiness({ ...full, ...change })).toMatchObject({ ok: false, gridOwnerRoutes: null })
  }
  expect(io.retry).not.toHaveBeenCalled()
  expect(io.rpc).not.toHaveBeenCalled()
})

it('redovisar fel vid öppning även när alla förkontroller lyckades', async () => {
  io.retry.mockResolvedValue({ activated: 0, failed: 0, waiting: 0, remaining: 0 })
  io.rpc.mockResolvedValueOnce({ data: { targets: [meter], total: 1 } }).mockResolvedValueOnce({ error: Error('fel') })
  expect(await finishVerifiedGridOwnerReadiness(full)).toMatchObject({ ok: false, gridOwnerRoutes: { failed: 1 } })
})
