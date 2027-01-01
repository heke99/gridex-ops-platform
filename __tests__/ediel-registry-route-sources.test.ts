import { beforeEach, expect, it, vi } from 'vitest'
import { readRegistryRouteSources } from '@/lib/actor-registry/registryMarketSource'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc } }))

const id = (i: number) => '25000000-0000-4000-8000-' + String(i).padStart(12, '0')
const held = (routeId: string) => ({ routeId, status: 'held', reason: 'prospective_route_market_basis_required' })
beforeEach(() => {
  rpc.mockReset().mockImplementation(async (_name, args) => ({ data: args.p_route_ids.map(held), error: null }))
})

it('läser aktörssidans 300 vägar på en gång utan att tappa ordning eller dubbletter', async () => {
  const ids = Array.from({ length: 300 }, (_, i) => id(i % 200))
  expect(await readRegistryRouteSources(ids)).toEqual(ids.map(held))
  expect(rpc.mock.calls).toEqual([['ediel_registry_route_sources_v1', { p_route_ids: ids }]])
})

it('väntar in varje grupp och behåller den sista vägen', async () => {
  const ids = Array.from({ length: 601 }, (_, i) => id(i))
  let active = 0, peak = 0
  rpc.mockImplementation(async (_name, args) => {
    peak = Math.max(peak, ++active)
    await Promise.resolve()
    active--
    return { data: args.p_route_ids.map(held), error: null }
  })
  expect(await readRegistryRouteSources(ids)).toEqual(ids.map(held))
  expect(rpc.mock.calls.map(([,args]) => args.p_route_ids.length)).toEqual([300,300,1])
  expect(peak).toBe(1)
})

it('gör ingen läsning för en tom eller ogiltig lista', async () => {
  expect(await readRegistryRouteSources([])).toEqual([])
  await expect(readRegistryRouteSources([id(1),'saknas'])).rejects.toThrow('route_id_required')
  expect(rpc).not.toHaveBeenCalled()
})

it('nekar trunkerat, felordnat och ofullständigt svar och döljer inte databasfel', async () => {
  const ids = [id(1),id(2)]
  for (const data of [[held(id(1))], [held(id(2)),held(id(1))], [held(id(1)), { status: 'source_qualified', routeId: id(2) }]]) {
    rpc.mockResolvedValueOnce({ data, error: null })
    await expect(readRegistryRouteSources(ids)).rejects.toThrow('route_source_result_invalid')
  }
  rpc.mockResolvedValueOnce({ data: [], error: new Error('testfel') })
  await expect(readRegistryRouteSources(ids)).rejects.toThrow('testfel')
})
