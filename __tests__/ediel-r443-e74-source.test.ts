import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildE74Request, type E74RequestInput } from '@/lib/ediel/utilts/e74Request'
import { reviewE74AgreementTerms, reviewE74AreaOwner, reviewE74RegisteredParties, reviewE74TenantSender, reviewE74Source, type E74Source } from '@/lib/ediel/utilts/e74SourceReview'

const now = new Date('2026-12-10T09:31:00Z')
const binding = {
  legalEdielId: '12345', networkEdielId: '54321', mandateId: 'mandate', agreementId: 'AGR',
  routeId: 'route', certificateId: 'cert', seriesId: 'source', documentId: 'DOC', transactionId: 'TX',
}
const scope = { ...binding, companyId: 'company', environment: 'test' as const, now }
const series = {
  product: 'L915', reason: 'Z01', gridArea: 'ZZQ', balanceResponsible: '88001', supplier: '12345',
  installationType: 'E17', periodStart: new Date('2026-10-31T23:00:00Z'), periodEnd: new Date('2026-11-30T23:00:00Z'),
}
const draft: E74RequestInput = {
  senderRole: 'DDQ', receiverRole: 'DEA', requestedType: 'S03', phase: 'E04',
  bilateralBasis: { verified: true, agreementId: 'AGR' },
  legalSenderEdielId: '12345', legalReceiverEdielId: '54321',
  transportSender: '45678', transportReceiver: '98765', senderSubAddress: 'AA', receiverSubAddress: 'BB',
  interchangeReference: 'ICR1', messageReference: '1', documentId: 'DOC',
  createdAt: new Date('2026-12-10T09:30:00Z'), now, environment: 'test',
  transactions: [{ ...series, transactionId: 'TX' }],
}
const proof: E74Source = {
  routeId: 'route', certificateId: 'cert', seriesId: 'source',
  companyId: 'company', environment: 'test', agreementId: 'AGR', mandateId: 'mandate',
  legalEdielId: '12345', networkEdielId: '54321', networkRole: 'DEA',
  transportSender: '45678', transportReceiver: '98765', senderSubAddress: 'AA', receiverSubAddress: 'BB',
  interchangeReference: 'ICR1', messageReference: '1', documentId: 'DOC', transactionId: 'TX',
  createdAt: new Date('2026-12-10T09:30:00Z'), validFrom: new Date('2026-12-10T09:00:00Z'),
  validUntil: new Date('2026-12-11T00:00:00Z'), requestedType: 'S03', phase: 'E04',
  series: { ...series }, mandateRole: 'DDQ', queryRight: true, receiveRight: true,
  uniqueDocument: true, uniqueTransaction: true, routeVerified: true, seriesVerified: true,
}
const payload = buildE74Request(draft).payload
const held = { matches: false, canSend: false, grantsAccess: false }
const match = { ...held, matches: true }

it('matches only the independent S03 draft without enabling AV08', () => {
  expect(reviewE74Source(scope, proof, payload)).toEqual(match)
})
it('matches a final E31 share only against its own source', () => {
  const change = { product: 'L917', reason: 'E43' }
  const header = { requestedType: 'E31', phase: 'E02' }
  const raw = buildE74Request({ ...draft, ...header, transactions: [{ ...draft.transactions[0], ...change }] }).payload
  expect(reviewE74Source(scope, proof, raw)).toEqual(held)
  expect(reviewE74Source(scope, { ...proof, ...header, series: { ...series, ...change } }, raw)).toEqual(match)
})
it.each([
  ['207', 'MS+12345', 'MS+45678'], ['208', 'MR+54321', 'MR+98765'],
  ['203', 'DOC', 'DOC2'], ['505', '24+TX', '24+TX2'], ['513', 'CAV+E17', 'CAV+E18'],
  ['260a', '239+ZZQ', '239+ZZR'], ['260b', '239+ZZQ', '232+ZZQ'], ['260c', '239+ZZQ', '233+ZZQ'],
  ['262', 'DDK+88001', 'DDK+88002'], ['510', 'DDQ+12345', 'DDQ+12346'],
  ['role', 'NAD+DDQ\'', 'NAD+DGI\''], ['period', '202611010000', '202611020000'],
  ['sender', '45678', '45679'], ['receiver', '98765', '98766'], ['subaddress', 'BB', 'BC'],
  ['phase', 'E04', 'E02'], ['duplicate', 'CAV+E17', "CAV+E18::260'CAV+E17"],
])('holds a different wire value for %s', (_, from, to) => {
  expect(payload).toContain(from)
  expect(reviewE74Source(scope, proof, payload.replace(from, to))).toEqual(held)
})
it.each(Object.keys(proof))('holds missing source value %s', key => {
  expect(reviewE74Source(scope, { ...proof, [key]: undefined }, payload)).toEqual(held)
})
it.each(['queryRight','receiveRight','uniqueDocument','uniqueTransaction','routeVerified','seriesVerified'])(
  'holds denied %s', key => expect(reviewE74Source(scope, { ...proof, [key]: false }, payload)).toEqual(held))
it.each([
  { companyId: 'other' }, { environment: 'production' }, { mandateRole: 'DGI' }, { networkRole: 'DDQ' },
  { validUntil: now }, { validFrom: now }, { validUntil: new Date(NaN) }, { agreementId: ' ' }, { mandateId: '' },
  { series: { ...series, gridAreaOut: 'ZZX' } }, { series: { ...series, gridAreaIn: 'ZZY' } },
])('holds inconsistent evidence %j', change => {
  expect(reviewE74Source(scope, { ...proof, ...change } as E74Source, payload)).toEqual(held)
})
it('holds a second message and absent evidence', () => {
  expect(reviewE74Source(scope, proof, payload + payload)).toEqual(held)
  expect(reviewE74Source(scope, null, payload)).toEqual(held)
})
it('holds even a matching DDQ exchange draft in this restricted comparator', () => {
  const exchange = { product: 'L120Q', reason: 'E44', gridAreaOut: 'ZZX', gridAreaIn: 'ZZY',
    installationType: 'E20', periodStart: series.periodStart, periodEnd: new Date('2026-11-01T23:00:00Z') }
  const header = { requestedType: 'E31', phase: 'E02' }
  const raw = buildE74Request({ ...draft, ...header, transactions: [{ ...exchange, transactionId: 'TX' }] }).payload
  expect(reviewE74Source(scope, { ...proof, ...header, series: exchange }, raw)).toEqual(held)
})
it.each(Object.keys(binding))('holds another decision binding for %s even with the correct wire', key => {
  expect(reviewE74Source({ ...scope, [key]: 'other' }, proof, payload)).toEqual(held)
})
it('holds a different account even when the draft and source agree on it', () => {
  const tx = { ...series, supplier: '11111' }
  const raw = buildE74Request({ ...draft, transactions: [{ ...tx, transactionId: 'TX' }] }).payload
  expect(reviewE74Source(scope, { ...proof, series: tx }, raw)).toEqual(held)
})

// V.D20 rows 51 and 55 identify losses by supplier and area, without F262.
it.each([
  ['L916', 'S03', 'E04', 'Z01'],
  ['L918', 'E31', 'E02', 'E43'],
])('%s matches without F262 and holds extraneous F262', (product, requestedType, phase, reason) => {
  const tx = { ...series, product, reason, balanceResponsible: null }
  const header = { requestedType, phase }
  const raw = buildE74Request({ ...draft, ...header, transactions: [{ ...tx, transactionId: 'TX' }] }).payload
  expect(raw).not.toContain('NAD+DDK')
  expect(reviewE74Source(scope, { ...proof, ...header, series: tx }, raw)).toEqual(match)
  expect(reviewE74Source(scope, { ...proof, ...header, series: { ...tx, balanceResponsible: '88001' } }, raw)).toEqual(held)
  expect(reviewE74Source(scope, { ...proof, ...header, series: tx }, raw.replace('NAD+DDQ+12345', "NAD+DDK+88001:SVK:260'NAD+DDQ+12345"))).toEqual(held)
})
it('holds missing F262 when the product requires it', () => {
  expect(reviewE74Source(scope, { ...proof, series: { ...series, balanceResponsible: null } }, payload)).toEqual(held)
})

// Exercise the actual tenant actor and identity readers. Only the DB port is synthetic.
const store = vi.hoisted(() => ({ rows: {} as Record<string, Record<string, unknown>[]>, allowed: true, onRead: vi.fn(), registry: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  rpc: async (name: string, args: Record<string, string>) => name === 'ediel_read_network_registry_source_v1' ? store.registry(args) : ({
    data: name === 'gridex_actor_has_company_permission' && args.p_permission === 'communication.write' && store.allowed,
    error: null,
  }),
  from: (table: string) => {
    store.onRead(table)
    let rows = store.rows[table] ?? []
    const query = {
      select: () => query,
      eq: (key: string, value: unknown) => { rows = rows.filter(r => r[key] === value); return query },
      not: (key: string) => { rows = rows.filter(r => r[key] != null); return query },
      limit: () => query,
      abortSignal: () => query,
      maybeSingle: async () => ({ data: rows.length === 1 ? rows[0] : null, error: null }),
      then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: rows, count: rows.length, error: null }).then(resolve),
    }
    return query
  },
} }))

describe('F207 actual DDQ sender review', () => {
  const companyId = '00000000-0000-4000-8000-000000000001'
  const actorUserId = '00000000-0000-4000-8000-000000000002'
  const selection = { ...binding, companyId, actorUserId, environment: 'test' as const,
    legalActorId: 'own', transportActorId: 'agent', transportRelationId: 'relation' }
  const candidate = { ...proof, companyId }
  const review = () => reviewE74TenantSender(selection, candidate, payload)
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(now)
    const dated = { company_id: companyId, environment: 'test', valid_from: '2026-01-01T00:00:00Z', valid_to: null }
    store.allowed = true
    store.onRead.mockReset()
    store.rows = {
      company_memberships: [{ company_id: companyId, user_id: actorUserId, status: 'active', is_active: true, accepted_at: dated.valid_from }],
      user_profiles: [{ id: actorUserId, user_status: 'active' }],
      tenant_ediel_profiles: [{ ...dated, id: 'profile', market: 'electricity', is_enabled: true }],
      tenant_actor_identifiers: [{ ...dated, id: 'id', actor_id: 'own', identifier_type: 'EdielId', identifier_value: '12345' }],
      tenant_actor_roles: ['electricity_supplier', 'energy_service_company'].map(role_code =>
        ({ ...dated, role_code, id: role_code, actor_id: 'own' })),
      tenant_counterparty_relations: [{ ...dated, id: 'relation', counterparty_actor_id: 'agent',
        relation_type: 'ediel_transport_agent', is_enabled: true, edi_agreement_reference: 'EDI',
        edi_agreement_signed_on: '2026-01-01', svk_approved_on: '2026-01-01', mandate_roles: ['electricity_supplier'] }],
      platform_actor_identifiers: [{ id: 'transport', actor_id: 'agent', identifier_type: 'EdielId',
        identifier_value: '45678', is_verified: true, valid_from: '2026-01-01', valid_to: null }],
    }
  })
  afterEach(() => { vi.useRealTimers() })
  it('distinguishes delegated UNB from the current registered MS without enabling AV08', async () => {
    expect(await review()).toEqual(match)
  })
  it.each([
    ['tenant_actor_identifiers', 'identifier_value', '33333'],
    ['tenant_actor_identifiers', 'company_id', 'other'],
    ['tenant_actor_identifiers', 'environment', 'production'],
    ['tenant_counterparty_relations', 'mandate_roles', ['energy_service_company']],
    ['tenant_counterparty_relations', 'id', 'other'],
    ['tenant_counterparty_relations', 'valid_to', now.toISOString()],
    ['tenant_counterparty_relations', 'edi_agreement_signed_on', '2026-12-11'],
    ['tenant_counterparty_relations', 'svk_approved_on', '2026-12-11'],
    ['tenant_counterparty_relations', 'svk_approved_on', '2026-02-29'],
    ['platform_actor_identifiers', 'identifier_value', '55555'],
    ['platform_actor_identifiers', 'is_verified', false],
  ] as const)('holds changed %s.%s despite identical wire and candidate', async (table, key, value) => {
    store.rows[table][0][key] = value
    expect(reviewE74Source({ ...scope, companyId }, candidate, payload)).toEqual(match)
    expect(await review()).toEqual(held)
  })
  it('holds a source expiring while resolving the transport identity', async () => {
    store.onRead.mockImplementation((table: string) => {
      if (table === 'platform_actor_identifiers') vi.setSystemTime(candidate.validUntil)
    })
    expect(await review()).toEqual(held)
    expect(Date.now()).toBe(candidate.validUntil.getTime())
  })

  it('requires an active actor and permission in this tenant', async () => {
    store.allowed = false
    expect(await review()).toEqual(held)
    store.allowed = true
    store.onRead.mockReset()
    store.rows.company_memberships = []
    expect(await review()).toEqual(held)
  })

  const registry = {
    artifactId: '00000000-0000-4000-8000-000000000003', networkActorId: '00000000-0000-4000-8000-000000000004',
    sourceHash: 'a'.repeat(64), claimsHash: 'b'.repeat(64),
  }
  const registered = { ...registry, networkEdielId: '54321', environment: 'test', status: 'authorized', missing: [],
    validFrom: '2026-12-01T00:00:00+00:00', validUntil: '2027-01-01T00:00:00Z', byteLength: 100 }
  const compare = () => reviewE74RegisteredParties({ ...selection, ...registry }, candidate, payload)
  it('F208 reads metadata only after checking the sender and operator', async () => {
    store.registry.mockReset().mockResolvedValue({ data: registered, error: null })
    store.allowed = false
    expect(await compare()).toEqual(held)
    expect(store.registry).not.toHaveBeenCalled()
    store.allowed = true
    expect(await compare()).toEqual(match)
    expect(store.registry).toHaveBeenCalledWith({ p_company_id: companyId, p_actor_user_id: actorUserId,
      p_artifact_id: registry.artifactId, p_include_bytes: false })
  })
  it.each([{ status: 'held' }, { status: 'archived' }, { status: 'rejected' }, { missing: ['scope'] },
    { networkEdielId: '98765' }, { networkActorId: companyId }, { environment: 'production' },
    { sourceHash: 'c'.repeat(64) }, { claimsHash: 'd'.repeat(64) }, { artifactId: actorUserId },
    { validUntil: now.toISOString() }, { validFrom: '2026-12-10T09:30:00.000001Z' },
    { validFrom: 'invalid' }, { bytesBase64: '' }])('F208 holds registry mismatch %j', async patch => {
    store.registry.mockReset().mockResolvedValue({ data: { ...registered, ...patch }, error: null })
    expect(await compare()).toEqual(held)
  })

  const area = { grid_area_code: 'ZZQ', is_active: true, grid_owner_id: actorUserId,
    valid_from: '2026-11-01', valid_to: '2026-11-30' }
  const owner = { id: actorUserId, is_active: true, market_actor_id: registry.networkActorId, ediel_id: '54321' }
  const areaReview = () => reviewE74AreaOwner({ ...selection, ...registry }, candidate, payload)
  describe('F260a period and F208', () => {
    beforeEach(() => {
      store.registry.mockReset().mockResolvedValue({ data: registered, error: null })
      store.rows.platform_grid_areas = [{ ...area }]
      store.rows.platform_grid_owners = [{ ...owner }]
    })
    it('includes the last covered market day but excludes the next midnight', async () => {
      expect(await areaReview()).toEqual(match)
    })
    it.each([{ valid_from: '2026-11-02' }, { valid_to: '2026-11-29' }, { valid_to: '2026-11-15' },
      { valid_from: null }, { valid_from: '2026-02-29' }, { grid_area_code: 'ZZR' }, { is_active: false },
      { grid_owner_id: companyId }])('holds incomplete area coverage %j', async patch => {
      Object.assign(store.rows.platform_grid_areas[0], patch)
      expect(await areaReview()).toEqual(held)
    })
    it.each([{ market_actor_id: companyId }, { ediel_id: '98765' }, { is_active: false }])(
      'holds owner mismatch %j', async patch => {
        Object.assign(store.rows.platform_grid_owners[0], patch)
        expect(await areaReview()).toEqual(held)
      })
    it('holds conflicting mappings', async () => {
      store.rows.platform_grid_areas.push({ ...area, grid_owner_id: companyId })
      expect(await areaReview()).toEqual(held)
    })

    const agreementRowId = '00000000-0000-4000-8000-000000000008'
    const terms = {
      agreementId: 'AGR', mandateId: 'mandate', seriesId: 'source', legalEdielId: '12345', networkEdielId: '54321',
      senderRole: 'DDQ', receiverRole: 'DEA', requestedType: 'S03', phase: 'E04', queryRight: true, receiveRight: true,
      series: { ...series, periodStart: series.periodStart.toISOString(), periodEnd: series.periodEnd.toISOString() },
    }
    const contract = { id: agreementRowId, environment: 'test', company_id: companyId, is_enabled: true,
      counterparty_actor_id: registry.networkActorId, capability_code: 'utilts_e74', source_reference: 'signed',
      valid_from: '2026-12-01T00:00:00Z', valid_to: null, terms }
    const compareTerms = (patch = {}) => {
      store.rows.tenant_bilateral_agreements = [{ ...contract, ...patch }]
      return reviewE74AgreementTerms({ ...selection, ...registry, agreementRowId, sourceReference: 'signed' }, candidate, payload)
    }
    it.each(['platform_grid_owners', 'tenant_bilateral_agreements'])(
      'holds when registry expires during %s lookup', async table => {
        const expiry = new Date(now.getTime() + 1000)
        store.registry.mockResolvedValue({ data: { ...registered, validUntil: expiry.toISOString() }, error: null })
        store.onRead.mockImplementation((name: string) => {
          if (name === table) vi.setSystemTime(expiry)
        })
        expect(await (table === 'platform_grid_owners' ? areaReview() : compareTerms())).toEqual(held)
        expect(Date.now()).toBe(expiry.getTime())
      })
    it.each(['tenant_actor_roles', 'tenant_counterparty_relations', 'tenant_actor_identifiers'])(
      'holds when %s expires during agreement lookup', async table => {
        const expiry = new Date(now.getTime() + 1000)
        store.rows[table][0].valid_to = expiry.toISOString()
        store.onRead.mockImplementation((name: string) => {
          if (name === 'tenant_bilateral_agreements') vi.setSystemTime(expiry)
        })
        expect(await compareTerms()).toEqual(held)
        expect(Date.now()).toBe(expiry.getTime())
      })
    it('matches exact local terms without activating AV08', async () => {
      expect(await compareTerms()).toEqual(match)
    })
    it.each([{ is_enabled: false }, { counterparty_actor_id: actorUserId }, { company_id: actorUserId },
      { environment: 'production' }, { capability_code: 'utilts_e73' }, { source_reference: 'other' },
      { valid_to: now.toISOString() }, { valid_from: '2026-12-10T09:30:00.000001Z' }, { terms: null }])(
      'holds agreement mismatch %j', async patch => { expect(await compareTerms(patch)).toEqual(held) })
    it.each([{ queryRight: false }, { receiveRight: false }, { receiverRole: 'DDQ' }, { mandateId: 'other' },
      { seriesId: 'other' }, { series: { ...terms.series, gridArea: 'ZZR' } }, { series: { ...terms.series, product: 'L917' } },
      { series: { ...terms.series, periodStart: '2026-11-01T00:00:00Z' } }, { revoked: true }])(
      'holds changed or additional agreement terms %j', async change => {
        expect(await compareTerms({ terms: { ...terms, ...change } })).toEqual(held)
      })
  })
})
