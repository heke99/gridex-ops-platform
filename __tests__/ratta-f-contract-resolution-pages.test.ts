// PROD-307: avtal bakom databasens radgräns får inte försvinna, för då begärs månadsvärden till ett kvartsavtal.
import { beforeEach, expect, it, vi } from 'vitest'

const transport = vi.hoisted(() => vi.fn<typeof fetch>())
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return { supabaseService: createClient('https://f.invalid', 'k', { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: transport } }) }
})
import { loadMeteringResolutionRequirements } from '@/lib/metering/contractMeteringResolution'

const CAP = 50
const points = Array.from({ length: 130 }, (_, index) => ({ id: `p${String(index).padStart(3, '0')}`, company_id: 'c', reading_frequency: 'hourly' }))
const contracts = points.map((point, index) => ({ id: `a${String(index).padStart(3, '0')}`, company_id: 'c', customer_id: 'k', metering_point_id: point.id, contract_type: 'variable_monthly', price_snapshot: null, status: 'active', starts_at: '2026-01-01', ends_at: null as string | null, created_at: null }))
beforeEach(() => {
  transport.mockReset().mockImplementation(async (request) => {
    const url = new URL(String(request)), query = url.searchParams
    expect(query.get('company_id')).toBe('eq.c')
    const list = (key: string) => query.get(key)?.match(/^in\.\((.*)\)$/)?.[1].split(',')
    if (url.pathname.endsWith('/metering_points')) return Response.json(points.filter((row) => list('id')!.includes(row.id)))
    const after = query.get('id')?.slice(3) ?? ''
    return Response.json(contracts.filter((row) => list('metering_point_id')!.includes(row.metering_point_id) && row.id > after).slice(0, CAP))
  })
})
const load = (onDate = '2026-11-01') => loadMeteringResolutionRequirements({ companyId: 'c', meteringPointIds: points.map((point) => point.id), onDate })

it('varje punkt får sitt avtal även när svaret kapas', async () => {
  const result = await load()
  expect(result.size).toBe(130)
  expect([...result.values()].filter((row) => row.source === 'no_contract')).toEqual([])
  expect(result.get('p129')).toMatchObject({ contractId: 'a129', requestResolution: 'month' })
})
it('ett avtal som inte har börjat räknas inte, och ett läsfel stoppar', async () => {
  expect((await load('2025-12-31')).get('p001')?.source).toBe('no_contract')
  transport.mockImplementation(async () => Response.json({ message: 'nere' }, { status: 400 }))
  await expect(load()).rejects.toMatchObject({ message: 'nere' })
})
