import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { refreshActorCertificateStatuses } from '@/lib/ediel/operations/actorAutoReadiness'
import { refreshCertificatesForActor, refreshCertificatesForGridOwner } from '@/lib/ediel/certificates/actorCertificateRefresh'

const { fetchDirectory, from, insert } = vi.hoisted(() => ({
  fetchDirectory: vi.fn(), from: vi.fn(), insert: vi.fn(),
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: { from, rpc: async () => ({ data: { ok: true } }) },
}))
vi.mock('@/lib/ediel/security/expisoftCertificateDirectory', () => ({
  // The directory service always returns the address it searched for.
  fetchReceiverCertificatesFromExpisoft: async (input: { smtpEmail: string }) => ({
    lookupEmail: input.smtpEmail.trim().toLowerCase(), ...(await fetchDirectory(input)),
  }),
}))
vi.mock('@/lib/ediel/routeProfileProductionReadiness', () => ({ refreshProductionRouteProfileReadiness: vi.fn() }))

const start = '2026-12-01T00:00:00Z'
const soon = '2027-01-31T00:00:00Z'
const now = '2027-01-01T00:00:00Z'
const email = 'owner@example.invalid'

const publicRow = {
  company_id: null, scope: 'platform_shared', environment: 'production', purpose: 'encryption',
  usage: 'outbound_recipient', owner_subaddress: null, message_type: 'PRODAT', message_family: 'PRODAT',
  has_private_material: false, is_private_material_available: false, needs_verification: false,
}
function setup(row?: Record<string, unknown>, cache?: Record<string, unknown>[], count = cache?.length, certificateCount = row ? 1 : 0) {
  from.mockImplementation((table: string) => {
    const data = table === 'grid_owners' ? { id: 'g', company_id: 'a', ediel_id: cache ? '123' : null, communication_email: email }
      : table === 'ediel_certificate_directory_cache' ? cache?.map(r => ({
          platform_market_actor_id: 'actor', company_id: null, smtp_email: email, subaddress: null, ...r,
        }))
      : table === 'ediel_certificates' ? (row ? [{ ...publicRow, ...row }] : [])
      : table === 'ediel_blocked_grid_owner_certificate_refresh_candidates_v'
        ? [{ platform_market_actor_id: 'actor', ediel_id: '123', route_id: 'r', smtp_email: email, environment: 'production' }] : null
    const db = {
      data, count: table === 'ediel_certificates' ? certificateCount : count, error: null, is: () => db, select: () => db, in: () => db, eq: () => db, order: () => db,
      limit: () => db, maybeSingle: () => db,
      insert: (payload: unknown) => {
        if (table === 'platform_actor_certificates') insert(payload)
        return db
      },
    }
    return db
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(now))
  setup()
})
afterEach(() => { vi.useRealTimers() })

describe('R44.3 certificate inventory before the internal 45-day warning', () => {
  it.each([
    ['valid', start, soon, 'expires_soon'],
    ['valid', start, '2027-02-15T00:00:00.001Z', 'valid'],
    ['valid', start, '2027-02-15T00:00:00Z', 'expires_soon'],
    ['valid', start, '2027-02-14T23:59:59.999Z', 'expires_soon'],
    ['valid', start, now, 'expired'],
    ['valid', '2027-01-02T00:00:00Z', soon, 'invalid'],
    ['not_yet_valid', start, soon, 'invalid'],
    ['invalid', start, soon, 'invalid'],
    ['revoked', start, soon, 'invalid'],
    ['expired', start, soon, 'expired'],
    ['unknown', start, soon, 'unknown'],
    ['valid', null, soon, 'invalid'],
    ['valid', start, '2027-02-29T00:00:00Z', 'invalid'],
    ['valid', 'Dec  1 00:00:00 2026 GMT', 'Jan 31 00:00:00 2027 GMT', 'expires_soon'],
    ['valid', 'malformed', soon, 'invalid'],
    ['valid', start, 'malformed', 'invalid'],
    ['valid', start, null, 'invalid'],
  ])('%s from %s to %s yields %s', async (status, validFrom, validTo, expected) => {
    fetchDirectory.mockResolvedValue({
      throttled: false, fetchedFromLdap: true, certificatesFound: 1, certificates: [{ fingerprintSha256: 'AB', status, validFrom, validTo }],
    })
    await refreshActorCertificateStatuses()
    expect.soft(insert).toHaveBeenCalledWith(expect.objectContaining({ status: expected }))
    const result = await refreshCertificatesForGridOwner({ gridOwnerId: 'g', triggeredBy: 'manual' })
    expect(result).toMatchObject({
      found: 1, valid: Number(expected === 'valid' || expected === 'expires_soon'),
      expired: Number(expected === 'expired'), inserted: 0, updated: 0,
    })
  })

  it.each([
    ['revoked', 'valid', {}], ['active', 'revoked', {}], ['active', 'valid', { crlStatus: 'revoked' }],
  ] as const)('checks both statuses and metadata %s %s %j', async (status, encryption_status, metadata) => {
    setup({ id: 'x', owner_ediel_id: '123', fingerprint_sha256: 'AB', status, encryption_status,
      metadata, valid_from: start, valid_to: soon })
    fetchDirectory.mockResolvedValue({ certificatesFound: 0, certificates: [] })
    await refreshActorCertificateStatuses()
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ status: 'invalid' }))
  })
})

it.each([['valid', 'revoked'], ['revoked', 'valid']])('retains the block across %s then %s', async (first, last) => {
  setup({ id: 'x', owner_ediel_id: '123', fingerprint_sha256: ' ab ', status: first, encryption_status: 'valid',
    metadata: {}, valid_from: start, valid_to: soon })
  fetchDirectory.mockResolvedValue({
    throttled: false, fetchedFromLdap: true, certificatesFound: 1, certificates: [{ fingerprintSha256: 'AB', status: last, validFrom: start, validTo: soon }],
  })
  await refreshActorCertificateStatuses()
  expect(insert).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'invalid', fingerprint_sha256: 'AB' }))
})

it('does not attribute email-only cache hits to an actor', async () => {
  fetchDirectory.mockResolvedValue({
    throttled: true, fetchedFromLdap: false, certificatesFound: 1,
    certificates: [{ fingerprintSha256: 'AB', status: 'valid', validFrom: start, validTo: soon }],
  })
  await refreshActorCertificateStatuses()
  expect.soft(insert).not.toHaveBeenCalled()
  const result = await refreshCertificatesForGridOwner({ gridOwnerId: 'g', triggeredBy: 'manual' })
  expect(result.valid).toBe(0)
})

it('retains the revocation after 20 other candidates and later positive directory data', async () => {
  const base = { ediel_id: '123', environment: 'production', purpose: 'encryption', status: 'valid',
    valid_from: start, valid_to: soon }
  setup(undefined, [...Array.from({ length: 20 }, (_, i) => ({ ...base, fingerprint_sha256: String(i) })),
    { ...base, status: 'revoked', sha256_fingerprint: 'ab' }])
  fetchDirectory.mockResolvedValue({
    fetchedFromLdap: true, throttled: false, certificatesFound: 1,
    certificates: [{ fingerprintSha256: 'AB', status: 'valid', validFrom: start, validTo: soon }],
  })
  const result = await refreshCertificatesForActor({ actorId: 'actor', triggeredBy: 'manual' })
  expect(result.found).toBeGreaterThan(0)
  expect(result.valid).toBe(0)
  expect(insert).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'invalid', fingerprint_sha256: 'AB' }))
})

it('stops before lookup if the scoped cache response is incomplete', async () => {
  setup(undefined, [], 21)
  const result = await refreshCertificatesForActor({ actorId: 'actor', triggeredBy: 'manual' })
  expect(result.ok).toBe(false)
  expect(JSON.stringify(result.errors)).toContain('Ofullständigt underlag')
  expect(fetchDirectory).not.toHaveBeenCalled()
})

it('separates actors and environments within a refresh', async () => {
  const { InventoryRun } = await import('@/lib/ediel/certificates/inventoryStatus')
  const run = new InventoryRun()
  const scope = { actor_id: 'first', environment: 'production' }
  run.observe(scope, 'AB', 'invalid')
  expect(run.observe({ ...scope, actor_id: 'second' }, 'ab', 'valid')).toBe('valid')
  expect(run.observe({ ...scope, environment: 'test' }, 'ab', 'valid')).toBe('valid')
  expect(run.observe(scope, ' ab ', 'valid')).toBe('invalid')
})


const shared = { id: 'public', owner_ediel_id: '123', fingerprint_sha256: 'AB', status: 'active',
  encryption_status: 'valid', valid_from: start, valid_to: soon, metadata: { lookupMail: email } }
function noLiveCertificates() {
  fetchDirectory.mockResolvedValue({ throttled: false, fetchedFromLdap: true, certificatesFound: 0, certificates: [] })
}

it.each([
  { company_id: 'tenant-b' }, { company_id: 'a' }, { scope: 'private' }, { usage: 'outbound_sender' },
  { owner_subaddress: 'OTHER' }, { environment: 'test' }, { purpose: 'signing' },
  { message_type: 'Z03' }, { message_family: 'UTILTS' }, { metadata: { lookupMail: 'other@example.invalid' } },
  { has_private_material: true }, { is_private_material_available: true }, { needs_verification: true },
])('keeps unrelated evidence out of shared actor inventory for both refreshes %j', async (changes) => {
  setup({ ...shared, ...changes }, [])
  noLiveCertificates()
  await refreshActorCertificateStatuses()
  await refreshCertificatesForActor({ actorId: 'actor', triggeredBy: 'manual' })
  expect(insert).not.toHaveBeenCalled()
})

it('copies a qualified shared certificate in both refreshes without retaining arbitrary source metadata', async () => {
  setup({ ...shared, metadata: { lookupMail: email, unrelated: 'private-note' } }, [])
  noLiveCertificates()
  await refreshActorCertificateStatuses()
  expect(insert).toHaveBeenCalledWith(expect.objectContaining({ actor_id: 'actor', status: 'expires_soon' }))
  expect(JSON.stringify(insert.mock.calls)).not.toContain('private-note')
  for (const [payload] of insert.mock.calls) {
    expect(payload.metadata).not.toHaveProperty('route')
    expect(JSON.stringify(payload.metadata)).not.toMatch(/company_id|grid_owner_id/)
  }
  insert.mockClear()
  await refreshCertificatesForActor({ actorId: 'actor', triggeredBy: 'manual' })
  expect(insert).toHaveBeenCalledWith(expect.objectContaining({ actor_id: 'actor', status: 'expires_soon' }))
  expect(JSON.stringify(insert.mock.calls)).not.toContain('private-note')
  for (const [payload] of insert.mock.calls) {
    expect(payload.metadata).not.toHaveProperty('route')
    expect(JSON.stringify(payload.metadata)).not.toMatch(/company_id|grid_owner_id/)
  }
})

it('stops both refresh paths on truncated certificate evidence before writing or looking up', async () => {
  setup(shared, [], 0, 2)
  noLiveCertificates()
  await expect(refreshActorCertificateStatuses()).rejects.toThrow('Ofullständigt underlag')
  const result = await refreshCertificatesForActor({ actorId: 'actor', triggeredBy: 'manual' })
  expect(result.ok).toBe(false)
  expect(insert).not.toHaveBeenCalled()
  expect(fetchDirectory).not.toHaveBeenCalled()
})

it.each([{company_id: 'a'}, {company_id: 'b'}, {smtp_email: 'other@example.invalid'}, {platform_market_actor_id: 'other'}])(
  'does not promote a scoped or mismatched directory row to the global actor %j', async changes => {
    setup(undefined, [{ ediel_id: '123', environment: 'production', purpose: 'encryption', status: 'valid',
      fingerprint_sha256: 'AB', valid_from: start, valid_to: soon, ...changes }])
    noLiveCertificates()
    await refreshCertificatesForActor({ actorId: 'actor', triggeredBy: 'manual' })
    expect(insert).not.toHaveBeenCalled()
  },
)

it('keeps company lookup details off global actor certificates from directory results', async () => {
  setup(undefined, [])
  fetchDirectory.mockResolvedValue({
    lookupEmail: email, ldapUrl: 'ldap://directory.invalid/' + email, throttled: false, fetchedFromLdap: true,
    certificatesFound: 1, certificates: [{ fingerprintSha256: 'AB', status: 'valid', validFrom: start, validTo: soon }],
  })
  await refreshCertificatesForActor({ actorId: 'actor', triggeredBy: 'manual' })
  expect(insert).toHaveBeenCalled()
  for (const [payload] of insert.mock.calls) {
    expect(payload.source_url).toBeNull()
    expect(JSON.stringify(payload.metadata)).not.toContain(email)
    expect(payload.metadata).not.toHaveProperty('route')
  }
})

const liveHit = {
  lookupEmail: email, fetchedFromLdap: true, throttled: false, certificatesFound: 1,
  certificates: [{ certificateId: 'registered', fingerprintSha256: 'AB', status: 'valid', validFrom: start, validTo: soon, pem: 'fixture' }],
}

it('accepts an owner-checked cache repeat without reporting a new LDAP fetch', async () => {
  setup(undefined, [])
  const cached = { ...liveHit, fetchedFromLdap: false, throttled: true, verifiedCacheHit: true }
  fetchDirectory.mockResolvedValueOnce(liveHit).mockResolvedValue(cached)
  await refreshActorCertificateStatuses()
  const second = await refreshActorCertificateStatuses()
  expect.soft(second.external_certificate_lookup).toMatchObject({ failed: 0, certificatesFound: 1 })
  const actor = await refreshCertificatesForActor({ actorId: 'actor', triggeredBy: 'certificate_refresh' })
  expect(actor.found).toBeGreaterThan(0)
  expect(actor.valid).toBe(actor.found)
})

it.each(['invalid', 'mismatch', 'crlStatus', 'crl_status', 'race', 'valid'])(
  'preserves stored restrictions across independent refreshes (%s)', async condition => {
    setup(undefined, [])
    const fallback = from.getMockImplementation()!
    let stored: Record<string, unknown> | undefined
    let writes = 0
    from.mockImplementation((table: string) => {
      if (table !== 'platform_actor_certificates') return fallback(table)
      const filters: Record<string, unknown> = {}
      let patch: Record<string, unknown> | undefined
      const db = {
        select: () => db, limit: () => db,
        eq: (key: string, value: unknown) => { filters[key] = value; return db },
        insert: (value: Record<string, unknown>) => { stored = { ...value, id: 'row' }; return { error: null } },
        update: (value: Record<string, unknown>) => {
          if (condition === 'race') stored = { ...stored, status: 'invalid', updated_at: 'later' }
          patch = value
          return db
        },
        maybeSingle: () => db,
        then: (resolve: (value: unknown) => void) => {
          const matches = stored && Object.entries(filters).every(([key,value]) =>
            (key === 'metadata' ? JSON.stringify(stored?.metadata) : stored?.[key]) === value)
          if (matches && patch) { writes++; stored = { ...stored, ...patch } }
          resolve({ data: matches ? { ...stored } : null, error: null })
        },
      }
      return db
    })
    fetchDirectory.mockResolvedValue(liveHit)
    await refreshActorCertificateStatuses()
    expect(stored).toMatchObject({ status: 'expires_soon' })
    if (condition.startsWith('crl')) stored = { ...stored, metadata: { [condition]: 'revoked' } }
    else if (condition !== 'race') stored = { ...stored, status: condition }
    const actor = await refreshCertificatesForActor({ actorId: 'actor', triggeredBy: 'certificate_refresh' })
    await refreshActorCertificateStatuses()
    expect(actor.found).toBeGreaterThan(0)
    expect(actor.valid).toBe(condition === 'valid' ? actor.found : 0)
    if (condition === 'valid') expect(writes).toBe(actor.found + 1)
    else {
      expect(writes).toBe(0)
      if (condition.startsWith('crl')) expect(stored?.metadata).toEqual({ [condition]: 'revoked' })
    }
  },
)

it('does not count a positive lookup when a concurrent registration wins the unique key', async () => {
  setup(undefined, [])
  const fallback = from.getMockImplementation()!
  from.mockImplementation((table: string) => {
    const db = fallback(table)
    if (table === 'platform_actor_certificates') db.insert = () => ({ error: { code: '23505' } })
    return db
  })
  fetchDirectory.mockResolvedValue(liveHit)
  const result = await refreshCertificatesForActor({ actorId: 'actor', triggeredBy: 'certificate_refresh' })
  expect(result.found).toBeGreaterThan(0)
  expect(result.errors?.length).toBeGreaterThan(0)
  expect(result).toMatchObject({ valid: 0, inserted: 0, updated: 0 })
})

it('rejects a directory answer for another address without writing the actor register', async () => {
  setup()
  fetchDirectory.mockResolvedValue({ ...liveHit, lookupEmail: 'other@example.invalid' })
  const result = await refreshCertificatesForActor({ actorId: 'actor', triggeredBy: 'manual' })
  expect(result).toMatchObject({ ok: false, valid: 0 })
  expect(insert).not.toHaveBeenCalled()
})

it('records the shared route address but compares an address owned by one company only', async () => {
  setup(undefined, [])
  const fallback = from.getMockImplementation()!
  const update = vi.fn()
  let stored: Record<string, unknown> | null = null
  from.mockImplementation((table: string) => {
    const db = fallback(table)
    if (table === 'platform_actor_routes') db.data = [{ id: 'r', actor_id: 'actor', message_family: 'PRODAT',
      environment: 'production', communication_address: 'route@example.invalid', status: 'active' }]
    if (table === 'platform_actor_certificates') {
      db.data = stored
      db.update = (value: unknown) => { update(value); return db }
    }
    return db
  })
  fetchDirectory.mockImplementation(async ({ smtpEmail }: { smtpEmail: string }) => ({ ...liveHit, lookupEmail: smtpEmail }))
  await refreshCertificatesForActor({ actorId: 'actor', triggeredBy: 'manual' })
  const addresses = insert.mock.calls.map(([payload]) => payload.metadata.lookupEmail)
  expect(addresses).toContain('route@example.invalid')
  expect(addresses).not.toContain(email)

  // The company address differs from the recorded one: hold, and do not overwrite.
  stored = { id: 'row', status: 'valid', updated_at: 'now', metadata: { lookupEmail: 'recorded@example.invalid' } }
  await refreshCertificatesForActor({ actorId: 'actor', triggeredBy: 'manual' })
  expect(update).not.toHaveBeenCalled()
})

it.each([true, false])('redovisar inte en sökning som klar när slutbeskedet inte kan sparas (databasen svarar: %s)', async works => {
  setup(undefined, [])
  const fallback = from.getMockImplementation()!
  const audits: string[] = []
  from.mockImplementation((table: string) => {
    if (table === 'ediel_certificate_refresh_jobs') {
      const row = { data: { id: 'job' }, error: null }
      return { insert: () => ({ select: () => ({ single: async () => row, maybeSingle: async () => row }) }),
        update: () => ({ eq: async () => ({ error: works ? null : { code: '57014', message: 'timeout' } }) }) }
    }
    const db = fallback(table)
    if (/audit/.test(table)) return { ...db, insert: (row: Record<string, unknown>) => { audits.push(JSON.stringify(row)); return { error: null } } }
    return db
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  fetchDirectory.mockImplementation(async ({ smtpEmail }: { smtpEmail: string }) => ({ ...liveHit, lookupEmail: smtpEmail }))
  const result = await refreshCertificatesForActor({ actorId: 'actor', triggeredBy: 'manual' })
  expect(result.ok).toBe(works)
  expect(result.outcome).toBe(works ? 'valid_certificate' : 'failed')
  expect(audits.some(row => row.includes('actor_completed'))).toBe(works)
})

it('skiljer ett hittat men utgånget certifikat från en lyckad uppdatering', async () => {
  setup(undefined, [])
  fetchDirectory.mockImplementation(async ({ smtpEmail }: { smtpEmail: string }) => ({ ...liveHit, lookupEmail: smtpEmail, certificates: [{ ...liveHit.certificates[0], validTo: '2026-12-15T00:00:00Z' }] }))
  const result = await refreshCertificatesForActor({ actorId: 'actor', triggeredBy: 'manual' })
  expect(result).toMatchObject({ valid: 0, outcome: 'no_valid_certificate' })
  expect(result.found).toBeGreaterThan(0)
})
