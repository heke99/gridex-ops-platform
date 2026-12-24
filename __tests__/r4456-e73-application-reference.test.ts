// r4456: U-02, VU-02, V48-UTILTS-F02, TR.09
// Referensen i en E73 väljs vid sändning när rutten saknar en egen. Databasen är ersatt. Alla id är påhittade.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ tables: {} as Record<string, Record<string, unknown>[]>, structure: vi.fn() }))
vi.mock('@/lib/ediel/sources/dataRequestStructure', () => ({ requireDataRequestStructure: io.structure }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => {
  let rows = io.tables[table] ?? []
  const value = (row: Record<string, unknown>, key: string) => key.startsWith('terms->>') ? (row.terms as Record<string, unknown>)[key.slice(8)] : row[key]
  const query = {
    select: () => query, order: () => query, or: () => query, not: () => query,
    eq: (key: string, wanted: unknown) => { rows = rows.filter(row => value(row, key) === wanted); return query },
    lte: (key: string, limit: string) => { rows = rows.filter(row => String(row[key]) <= limit); return query },
    limit: (n: number) => { rows = rows.slice(0, n); return query },
    then: (resolve: (result: unknown) => unknown) => Promise.resolve({ data: rows, count: rows.length, error: null }).then(resolve),
  }
  return query
} } }))

import { selectE73ApplicationReference } from '@/lib/ediel/flows/e73ApplicationReference'
import { resolveSenderSettings } from '@/lib/ediel/senderSettingsResolver'

const A = 'company-a', B = 'company-b', NETWORK = '91101'
const route = (company_id: string, application_reference: string | null = null) => ({ company_id, environment: 'production', message_family: 'UTILTS', receiver_ediel_id: NETWORK, is_enabled: true, application_reference })
const agreement = (company_id: string, senderRole: string, legalEdielId = '11001') => ({ company_id, environment: 'production', counterparty_actor_id: 'network', capability_code: 'utilts_e73', is_enabled: true, valid_from: '2026-01-01',
  terms: { seriesId: 'point', requestedType: 'E66', senderRole, legalEdielId } })
const select = (more: object = {}) => selectE73ApplicationReference({ companyId: A, environment: 'production', actorUserId: 'user', requestedMessageCode: 'E66', customerId: 'customer', siteId: 'site', meteringPointId: 'point',
  periodStart: '2026-11-01', periodEnd: '2026-12-01', gridOwner: { ediel_id: NETWORK, platform_market_actor_id: 'network' }, ...more })
beforeEach(() => {
  io.tables = { ediel_route_profiles: [route(A), route(B)], tenant_bilateral_agreements: [agreement(A, 'DDQ'), agreement(B, 'DGI', '11002')] }
  io.structure.mockReset().mockResolvedValue({ resolution: '15' })
})

describe('a route without a reference', () => {
  it.each(['15', '60'])('a supplier and a meter with %s minutes gives T', async resolution => {
    io.structure.mockResolvedValue({ resolution })
    expect(await select()).toBe('23-DDQ-E66-T')
    expect(io.structure).toHaveBeenCalledWith(expect.objectContaining({ companyId: A, legalSupplier: '11001', legalNetwork: NETWORK, meteringPointId: 'point' }))
  })
  it("each company's own agreement decides, also with the same grid company", async () => {
    expect(await select({ companyId: B })).toBe('23-DGI-E66-T'); expect(io.structure).not.toHaveBeenCalled()
    expect(await select()).toBe('23-DDQ-E66-T')
  })
  it.each<[string, () => void]>([
    ['no agreement', () => { io.tables.tenant_bilateral_agreements = [agreement(B, 'DDQ')] }],
    ['two agreements', () => { io.tables.tenant_bilateral_agreements = [agreement(A, 'DDQ'), agreement(A, 'DGI')] }],
    ['an agreement for another role', () => { io.tables.tenant_bilateral_agreements = [agreement(A, 'MDR')] }],
    ['another resolution', () => { io.structure.mockResolvedValue({ resolution: 'P1M' }) }],
  ])('%s gives none, and nothing is guessed', async (_name, change) => { change(); expect(await select()).toBeNull() })
  it('a structure that cannot be read stops the request', async () => {
    io.structure.mockRejectedValue(new Error('utilts_dated_structure_resolution_unavailable')); await expect(select()).rejects.toThrow('utilts_dated_structure_resolution_unavailable')
  })
})
it('a route with its own reference, a request for S02 and an unknown grid company are left to the existing rules', async () => {
  expect(await select({ requestedMessageCode: 'S02' })).toBeNull(); expect(await select({ gridOwner: null })).toBeNull()
  io.tables.ediel_route_profiles = [route(A, '23-DDQ-E66-S')]; expect(await select()).toBeNull()
})

describe('the PRODAT default on the sender setting', () => {
  const setting = (application_reference: string, role = 'electricity_supplier') => { io.tables.ediel_actor_settings = [{ id: 'setting', company_id: A, environment: 'production', is_active: true, ediel_id: '11001', actor_ediel_id: '11001', actor_role: role, role, application_reference }] }
  const resolve = (applicationReference: string) => resolveSenderSettings({ companyId: A, environment: 'production', messageFamily: applicationReference.endsWith('PRODAT') ? 'PRODAT' : 'UTILTS', messageCode: applicationReference.endsWith('PRODAT') ? 'Z03' : 'E73', applicationReference })
  it('does not stop UTILTS in the same role', async () => { setting('23-DDQ-PRODAT'); expect(await resolve('23-DDQ-E66-T')).toMatchObject({ status: 'resolved' }) })
  it('never opens another role', async () => { setting('23-DDQ-PRODAT'); expect(await resolve('23-DGI-E66-T')).toMatchObject({ status: 'missing' }) })
  it('a UTILTS reference still binds', async () => { setting('23-DDQ-E66-S'); expect(await resolve('23-DDQ-E66-T')).toMatchObject({ status: 'missing' }) })
})
