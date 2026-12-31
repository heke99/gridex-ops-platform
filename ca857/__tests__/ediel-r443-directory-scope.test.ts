import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createHash } from 'crypto'
import { createFakeSupabase, type Row } from './helpers/supabaseMock'
import { fetchReceiverCertificatesFromExpisoft } from '@/lib/ediel/security/expisoftCertificateDirectory'

// r4456 TR.15: databasens sökspärr (en sökning per adress och timme) modelleras i minnet; den riktiga prövas i
// ediel-r4456-certificate-search-and-plaintext.test.ts.
const ports = vi.hoisted(() => {
  const log = { answer: null as null | { searchId: string; searchedAt: string; result: string; certificates: string[] } }
  return { from: vi.fn(), search: vi.fn(), log, rpc: async (name: string, args: Record<string, unknown>) => {
    if (name.includes('_claim_')) {
      if (log.answer) return { data: { search: false, ...log.answer }, error: null }
      log.answer = { searchId: 'search', searchedAt: '2026-01-01T00:00:00Z', result: 'pending', certificates: [] }
      return { data: { search: true, searchId: 'search' }, error: null }
    }
    if (name.includes('_complete_')) Object.assign(log.answer!, { result: args.p_result, certificates: args.p_certificates })
    return { data: log.answer, error: null }
  } }
})
vi.mock('@/lib/supabase/service', () => ({ supabaseService: ports }))
vi.mock('ldapts', () => ({
  Client: class {
    search = ports.search
    async unbind() {}
  },
}))
vi.mock('crypto', async (real) => ({
  ...(await real<typeof import('crypto')>()),
  X509Certificate: class {
    constructor(raw: Buffer) {
      if (raw.toString() === 'old') this.validTo = '2020-02-01T00:00:00Z'
      if (raw.toString() === 'next') this.validFrom = '2098-01-01T00:00:00Z'
    }
    validFrom = '2020-01-01T00:00:00Z'
    validTo = '2099-01-01T00:00:00Z'
  },
}))

const bytes = Buffer.from('synthetic public directory fixture')
const fingerprint = createHash('sha256').update(bytes).digest('hex').toUpperCase()
const request = {
  companyId: 'company-a',
  edielId: '12345',
  smtpEmail: 'network@example.invalid',
  platformMarketActorId: 'network-a',
  subaddress: 'PRODAT',
}
const existing = {
  id: 'existing',
  company_id: request.companyId,
  fingerprint_sha256: fingerprint,
  source: 'expisoft_ldap',
  owner_ediel_id: request.edielId,
  owner_party_id: null,
  owner_subaddress: request.subaddress,
  environment: 'production',
  purpose: 'encryption',
  usage: 'outbound_recipient',
  status: 'active',
  encryption_status: 'valid',
  has_private_material: false,
  is_private_material_available: false,
  needs_verification: false,
  message_family: 'PRODAT',
  message_type: 'PRODAT',
  metadata: { lookupMail: request.smtpEmail },
}
const hit = {
  id: 'cached',
  company_id: request.companyId,
  smtp_email: request.smtpEmail,
  sha256_fingerprint: fingerprint,
  party_id: null,
  platform_market_actor_id: request.platformMarketActorId,
  ediel_id: request.edielId,
  subaddress: request.subaddress,
  environment: 'production',
  purpose: 'encryption',
  source: 'expisoft_ldap',
  lookup_status: 'found',
  not_before: '2020-01-01T00:00:00Z',
  not_after: '2099-01-01T00:00:00Z',
  fetched_at: new Date().toISOString(),
  certificate_id: existing.id,
  status: 'valid',
}
function setup(certificates: Row[], cache: Row[], onInsert?: () => {code:string;message:string}) {
  const mock = createFakeSupabase({
    tables: { ediel_certificates: certificates, ediel_certificate_directory_cache: cache },
  })
  ports.from.mockImplementation((table: string) => {
    const db = mock.client.from(table)
    return Object.assign(db, {
      upsert(payload: Row, options: { ignoreDuplicates?: boolean }) {
        if (table === 'ediel_certificates') {
          if (onInsert) {
            const error = onInsert()
            return {select: () => ({maybeSingle: async () => ({data:null,error})})}
          }
          // Model INSERT ON CONFLICT DO NOTHING at the primary key. A deferred
          // insert after this test would make the fake itself racy.
          const conflict = payload.id && certificates.some((row) => row.id === payload.id)
          if (!conflict) certificates.push({ ...payload })
          return {
            select: () => ({
              maybeSingle: async () => ({
                data: conflict ? null : { id: payload.id },
                error: conflict && !options.ignoreDuplicates ? { code: '23505' } : null,
              }),
            }),
          }
        }
        const match = cache.find(
          (r) => r.smtp_email === payload.smtp_email && r.sha256_fingerprint === payload.sha256_fingerprint,
        )
        if (!match) cache.push(payload)
        else if (!options.ignoreDuplicates) Object.assign(match, payload)
        return Promise.resolve({ data: null, error: null })
      },
    })
  })
  return mock.calls
}
beforeEach(() => {
  vi.stubEnv('EDIEL_EXPISOFT_LDAP_HOST', '127.0.0.1')
  vi.stubEnv('EDIEL_EXPISOFT_LDAP_PORT', '0')
  vi.clearAllMocks(); ports.log.answer = null
  ports.search.mockResolvedValue({ searchEntries: [{ mail: request.smtpEmail, userCertificate: bytes }] })
})

afterEach(() => vi.unstubAllEnvs())

it.each([
  { company_id: 'company-b' },
  { company_id: null },
  { party_id: 'other' },
  { platform_market_actor_id: 'network-b' },
  { ediel_id: '54321' },
  { subaddress: 'OTHER' },
  { environment: 'test' },
  { purpose: 'signing' },
])('does not read or replace a cache row belonging to another scope %j', async (changes) => {
  const other = { ...hit, ...changes }
  const cache = [{ ...other }]
  setup([], cache)
  const result = await fetchReceiverCertificatesFromExpisoft(request)
  expect(result.fetchedFromLdap).toBe(true)
  expect(result.certificates[0].certificateId).not.toBe(existing.id)
  expect(cache).toEqual([other])
})

it.each([
  { company_id: 'company-b' },
  { company_id: null },
  { owner_ediel_id: '54321' },
  { owner_subaddress: null },
  { owner_party_id: 'other' },
  { environment: 'test' },
  { usage: 'sender' },
  { purpose: 'signing' },
  { message_family: 'UTILTS' },
  { source: 'manual' },
  { has_private_material: true },
  { is_private_material_available: true },
])('never transfers a fingerprint from another owner or purpose %j', async (changes) => {
  const other = { ...existing, ...changes }
  const certificates: Row[] = [{ ...other }]
  setup(certificates, [])
  const result = await fetchReceiverCertificatesFromExpisoft(request)
  expect(certificates[0]).toEqual(other)
  expect(certificates[1]).toMatchObject({ company_id: request.companyId, owner_ediel_id: request.edielId })
  expect(result.certificates[0].certificateId).toBe(certificates[1].id)
})

it('preserves cache throttling and the existing scoped certificate on refresh', async () => {
  const cache: Row[] = [{ ...hit }]
  const certificates: Row[] = [{ ...existing }]
  setup(certificates, cache)
  expect(await fetchReceiverCertificatesFromExpisoft(request)).toMatchObject({ throttled: true, verifiedCacheHit: true, fetchedFromLdap: false })
  expect(ports.search).not.toHaveBeenCalled()
  const refreshed = await fetchReceiverCertificatesFromExpisoft({ ...request, forceRefresh: true })
  expect(refreshed.certificates[0].certificateId).toBe(existing.id)
  expect(cache).toHaveLength(1)
  expect(cache[0]).toMatchObject({
    company_id: request.companyId,
    certificate_id: existing.id,
    public_certificate_pem: expect.any(String),
  })
  expect(certificates).toHaveLength(1)
})

it.each([
  { status: 'revoked' },
  { encryption_status: 'revoked' },
  { metadata: { crlStatus: 'revoked' } },
  { needs_verification: true },
])('does not refresh away retained restrictions %j', async (changes) => {
  const blocked = { ...existing, ...changes }
  const certificates: Row[] = [{ ...blocked }]
  setup(certificates, [])
  await expect(fetchReceiverCertificatesFromExpisoft(request)).rejects.toThrow()
  expect(certificates).toEqual([blocked])
})

it.each([{ company_id: 'company-b' }, { owner_ediel_id: '54321' }, { environment: 'test' }])(
  'never trusts a cached link after certificate ownership changes %j',
  async (changes) => {
    setup([{ ...existing, ...changes }], [{ ...hit }])
    const result = await fetchReceiverCertificatesFromExpisoft(request)
    expect(result.throttled).toBe(false)
    expect(result.certificates[0].certificateId).not.toBe(existing.id)
  },
)
it('never returns a revoked certificate as valid from a recent cache hit', async () => {
  setup([{ ...existing, status: 'revoked' }], [{ ...hit }])
  await expect(fetchReceiverCertificatesFromExpisoft(request)).rejects.toThrow()
  expect(ports.search).not.toHaveBeenCalled()
})

it('shares a single insert identity for concurrent refreshes but not across companies', async () => {
  const certificates: Row[] = []
  setup(certificates, [])
  const lookup = (companyId: string) =>
    fetchReceiverCertificatesFromExpisoft({ ...request, companyId, forceRefresh: true })
  const [a, b] = await Promise.all([lookup('company-a'), lookup('company-a')])
  expect(a.certificates[0].certificateId).toBe(b.certificates[0].certificateId)
  expect(certificates).toHaveLength(1)
  expect((await lookup('company-a')).certificates[0].certificateId).toBe(a.certificates[0].certificateId)
  expect((await lookup('company-b')).certificates[0].certificateId).not.toBe(a.certificates[0].certificateId)
  expect(certificates).toHaveLength(2)
})

it.each([
  { not_after: '2020-01-02T00:00:00Z' },
  { not_before: '2098-01-01T00:00:00Z' },
  { not_after: null },
  { not_before: 'unknown' },
  { fetched_at: '2098-01-01T00:00:00Z' },
  { status: 'not_yet_valid' },
])('requires current validity before throttling directory lookup %j', async (changes) => {
  setup([{ ...existing }], [{ ...hit, ...changes }])
  const result = await fetchReceiverCertificatesFromExpisoft(request)
  expect(result.throttled).toBe(false)
  expect(ports.search).toHaveBeenCalled()
})

it.each([true, false])('keeps only the usable rotation candidate registered, existing old row %s', async (registered) => {
  const old = Buffer.from('old')
  const expired = {
    ...existing,
    fingerprint_sha256: createHash('sha256').update(old).digest('hex').toUpperCase(),
    status: 'expired',
    encryption_status: 'expired',
  }
  const certificates: Row[] = registered ? [{ ...expired }] : []
  const cache: Row[] = []
  setup(certificates, cache)
  ports.search.mockResolvedValue({
    searchEntries: [{ mail: request.smtpEmail, userCertificate: [old, bytes, Buffer.from('next')] }],
  })
  const result = await fetchReceiverCertificatesFromExpisoft(request)
  expect(result.certificates).toMatchObject([
    { status: 'expired', certificateId: null },
    { status: 'valid', certificateId: expect.any(String), fingerprintSha256: fingerprint },
    { status: 'not_yet_valid', certificateId: null },
  ])
  expect(certificates).toHaveLength(registered ? 2 : 1)
  if (registered) expect(certificates[0]).toEqual(expired)
  expect(cache).toMatchObject([{ status: 'valid', sha256_fingerprint: fingerprint }])
  expect(cache[0].certificate_id).toBe(result.certificates[1].certificateId)
})

it.each([
  [request.companyId, 'tenant_owned'],
  [null, 'platform_shared'],
] as const)('sets explicit ownership for a new directory certificate, company %s', async (companyId, scope) => {
  const certificates: Row[] = []
  setup(certificates, [])
  const result = await fetchReceiverCertificatesFromExpisoft({ ...request, companyId })
  expect(certificates).toHaveLength(1)
  expect(certificates[0]).toMatchObject({ company_id: companyId, scope, usage: 'outbound_recipient' })
  expect(result.certificates[0].certificateId).toBe(certificates[0].id)
})

const duplicate = { code:'GX270', message:'ca_registration_shared_recipient_exists' }
const registered = { ...existing, id:'registered-leaf', company_id:null, scope:'platform_shared' }

it('re-reads only an exact concurrent shared registration after a guarded collision', async () => {
  const certificates: Row[] = [], cache: Row[] = []
  setup(certificates,cache,()=>{ certificates.push({...registered}); return duplicate })
  const result = await fetchReceiverCertificatesFromExpisoft({...request,companyId:null})
  expect(certificates).toEqual([registered])
  expect(result.certificates).toMatchObject([{certificateId:registered.id}])
  expect(cache).toMatchObject([{certificate_id:registered.id}])
})

it.each([
  {company_id:'company-other'}, {owner_ediel_id:'70105'}, {owner_subaddress:null},
  {owner_party_id:'other-party'}, {status:'revoked'}, {needs_verification:true},
  {metadata:{lookupMail:'other@example.invalid'}}, {metadata:{...registered.metadata,crlStatus:'revoked'}},
  {metadata:{...registered.metadata,crlStatus:'suspended'}}, {metadata:{...registered.metadata,crl_status:'inactive'}},
  {metadata:{...registered.metadata,crlStatus:'invalid'}}, {metadata:{...registered.metadata,crl_status:'validation_failed'}},
  {metadata:{...registered.metadata,ownerEdielId:'70102'}}, {metadata:{...registered.metadata,owner_ediel_id:'70102'}},
  {metadata:{...registered.metadata,lookupEmail:'other@example.invalid'}},
  {fingerprint_sha256:'F'.repeat(64)},
])('never adopts a conflicting concurrent registration %j', async changes => {
  const certificates: Row[] = [], cache: Row[] = []
  const other = { ...registered, ...changes }
  setup(certificates,cache,()=>{certificates.push(other);return duplicate})
  await expect(fetchReceiverCertificatesFromExpisoft({...request,companyId:null})).rejects.toThrow()
  expect(certificates).toEqual([other])
  expect(cache).toHaveLength(0)
})

it.each([{...duplicate,code:'23505'},{...duplicate,message:'another_error'}])(
  'does not treat unrelated database errors as safe duplication %j', async error => {
    const certificates: Row[] = [], cache: Row[] = []
    setup(certificates,cache,()=>{certificates.push({...registered});return error})
    await expect(fetchReceiverCertificatesFromExpisoft({...request,companyId:null})).rejects.toEqual(error)
    expect(cache).toHaveLength(0)
  })
