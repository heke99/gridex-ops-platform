// ediel-defect: C2-TJANSTEROLL-BOLAGSFILTER
// The service-role route lookups read by id alone when the company is missing.
// These tests call the real lookups with a finite storage port that records the
// predicates, and prove that no call can run without the company filter.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  tables: {} as Record<string, Array<Record<string, unknown>>>,
  reads: [] as Array<{ table: string; filters: Array<[string, unknown]> }>,
  actor: vi.fn(), runtime: vi.fn(), fallback: vi.fn(),
}))

function storage(table: string) {
  const filters: Array<[string, unknown]> = []
  io.reads.push({ table, filters })
  const rows = () => (io.tables[table] ?? []).filter((row) => filters.every(([key, value]) => row[key] === value))
  const query = {
    select: () => query,
    eq: (key: string, value: unknown) => { filters.push([key, value]); return query },
    maybeSingle: async () => {
      const selected = rows()
      if (selected.length > 1) return { data: null, error: new Error('ambiguous finite row') }
      return { data: selected[0] ?? null, error: null }
    },
  }
  return query
}

vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: storage } }))
vi.mock('@/lib/ediel/core/actorRegistry', () => ({ resolveCanonicalActorContext: io.actor }))
vi.mock('@/lib/ediel/config', () => ({ getEdielRouteRuntimeByCommunicationRouteId: io.runtime }))
vi.mock('@/lib/cis/db-routes', () => ({ findBestCommunicationRoute: io.fallback }))

import { getEdielRouteProfileByCommunicationRouteId } from '@/lib/ediel/db'
import { resolveCanonicalRouteContext } from '@/lib/ediel/core/routeRegistry'

const companyA = '10000000-0000-4000-8000-00000000000a'
const companyB = '10000000-0000-4000-8000-00000000000b'
const routeA = '20000000-0000-4000-8000-00000000000a'
const routeB = '20000000-0000-4000-8000-00000000000b'

beforeEach(() => {
  io.reads = []
  io.tables = {
    ediel_route_profiles: [
      { id: 'profile-a', communication_route_id: routeA, company_id: companyA },
      { id: 'profile-b', communication_route_id: routeB, company_id: companyB },
      // A second profile on the same route id from another tenant: an unscoped
      // maybeSingle() would fail or pick the wrong tenant's row.
      { id: 'profile-b-shadow', communication_route_id: routeA, company_id: companyB },
    ],
    communication_routes: [
      { id: routeA, company_id: companyA, is_active: true, environment_type: 'tgt_test', route_name: 'A' },
      { id: routeB, company_id: companyB, is_active: true, environment_type: 'tgt_test', route_name: 'B' },
    ],
  }
  io.actor.mockReset().mockResolvedValue({ senderEdielId: '11111' })
  io.runtime.mockReset()
  io.fallback.mockReset().mockResolvedValue(null)
})

describe('getEdielRouteProfileByCommunicationRouteId', () => {
  it('always filters on the company and returns only that tenant\'s profile', async () => {
    await expect(getEdielRouteProfileByCommunicationRouteId(routeA, { companyId: companyA }))
      .resolves.toMatchObject({ id: 'profile-a', company_id: companyA })
    await expect(getEdielRouteProfileByCommunicationRouteId(routeB, { companyId: companyA })).resolves.toBeNull()
    expect(io.reads.map((read) => read.filters)).toEqual([
      [['communication_route_id', routeA], ['company_id', companyA]],
      [['communication_route_id', routeB], ['company_id', companyA]],
    ])
  })

  it.each([undefined, null, '', '   '])('refuses a lookup without company (%j) before any read', async (companyId) => {
    await expect(getEdielRouteProfileByCommunicationRouteId(routeA, { companyId } as unknown as { companyId: string }))
      .rejects.toThrow('ediel_route_profile_company_required')
    await expect((getEdielRouteProfileByCommunicationRouteId as unknown as (id: string) => Promise<unknown>)(routeA))
      .rejects.toThrow('ediel_route_profile_company_required')
    expect(io.reads).toEqual([])
  })
})

describe('resolveCanonicalRouteContext explicit route lookup', () => {
  it('reads the preferred route with the company filter and never adopts another tenant\'s route', async () => {
    await expect(resolveCanonicalRouteContext({
      requestType: 'supplier_switch', preferredRouteId: routeB, companyId: companyA, environment: 'test',
    })).rejects.toThrow('Ingen aktiv communication_route')

    expect(io.reads.filter((read) => read.table === 'communication_routes').map((read) => read.filters))
      .toEqual([[['id', routeB], ['company_id', companyA]]])
    expect(io.fallback).toHaveBeenCalledWith(expect.objectContaining({ companyId: companyA }))
    expect(io.runtime).not.toHaveBeenCalled()
  })
})
