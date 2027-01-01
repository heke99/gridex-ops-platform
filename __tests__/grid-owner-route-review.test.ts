import { readFileSync } from 'node:fs'
import { parseActorRegistryXml } from '@/lib/actor-registry/parseActorRegistryXml'
import { beforeEach, expect, it, vi } from 'vitest'
import { reviewGridOwnerRoutes } from '@/app/admin/network-owners/route-review-actions'
import type { RouteReviews } from '@/lib/ediel/security/certificateRouteMoves'

const { rpc, guard, refresh } = vi.hoisted(() => ({ rpc: vi.fn(), guard: vi.fn(), refresh: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc } }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: guard }))
vi.mock('next/cache', () => ({ revalidatePath: refresh }))

const actor = {
  userId: '00000000-0000-4000-8000-000000000001', companyId: '00000000-0000-4000-8000-000000000002',
  isAdmin: true, isPlatformAdmin: true, roles: ['super_admin'],
}
const duplicates = ['14900', '17700', '18100', '18400', '25500', '35800', '39100', '41800']
const addresses = ['16900', '25800', '30800', '32800', '33400', '39600', '40400', '51700']
const candidates = ['19200', '23900', '30500']
let data: RouteReviews
let missingReceipt: string | undefined
const moves = () => rpc.mock.calls.filter(([name]) => name === 'ediel_certificate_route_move_v1').map(([, args]) => args)
const run = (action: string, proof = '') => {
  const form = new FormData()
  form.set('action', action)
  form.set('proof', proof)
  form.set('receiverEdielId', duplicates[0]) // Valet måste komma från den nya läsningen.
  return reviewGridOwnerRoutes(null, form)
}
async function preview() {
  const state = await run('preview')
  if (state?.kind !== 'preview') throw Error('Väntade förhandsvisning')
  return state
}

beforeEach(() => {
  data = {
    reviews: [...duplicates.map(receiverEdielId => ({ receiverEdielId, problem: 'duplicate' as const })),
      ...addresses.map(receiverEdielId => ({ receiverEdielId, problem: 'address' as const }))],
    moves: candidates.map((receiverEdielId, i) => ({ receiverEdielId, key: String(i).repeat(64), certificates: i + 1 })),
  }
  missingReceipt = undefined
  guard.mockReset().mockResolvedValue(actor)
  refresh.mockReset()
  rpc.mockReset().mockImplementation(async (name, args) => {
    if (name === 'ediel_certificate_route_reviews_v1') return { data, error: null }
    if (name !== 'ediel_certificate_route_move_v1') throw Error('Okänt anrop')
    return { data: args.p_receiver === missingReceipt ? null :
      { receiptId: '00000000-0000-4000-8000-000000000003', receiverEdielId: args.p_receiver }, error: null }
  })
})

it('visar 19 simulerade fall och flyttar bara de tre entydiga efter godkännande', async () => {
  const view = await preview()
  expect(view.holds).toEqual(data.reviews)
  expect(view.moves).toEqual(candidates.map((receiverEdielId, i) => ({ receiverEdielId, certificates: i + 1 })))
  expect(moves()).toEqual([])
  expect(await run('approve', view.proof)).toMatchObject({ kind: 'result', confirmed: candidates })
  expect(moves()).toEqual(data.moves.map(row => ({
    p_receiver: row.receiverEdielId, p_key: row.key, p_actor_user_id: actor.userId, p_company_id: actor.companyId,
  })))
  expect(rpc.mock.calls).toHaveLength(5)
  expect(refresh).toHaveBeenCalledWith('/admin/network-owners')
})

it('håller kvar dubbla flyttförslag, motstridiga besked och ändrade underadresser', async () => {
  data.moves.push(data.moves[0])
  data.reviews.push({ receiverEdielId: candidates[1], problem: 'subaddress' },
    { receiverEdielId: candidates[2], problem: 'address_and_subaddress' })
  const view = await preview()
  expect(view.moves).toEqual([])
  expect(view.holds).toHaveLength(19)
  expect(view.holds).toContainEqual({ receiverEdielId: candidates[0], problem: 'ambiguous' })
  expect(await run('approve', view.proof)).toMatchObject({ kind: 'error' })
  expect(moves()).toEqual([])
})

it('kräver samma person, bolag och underlag för hela urvalet', async () => {
  const { proof } = await preview()
  for (const change of [{ userId: actor.companyId }, { companyId: actor.userId }]) {
    guard.mockResolvedValueOnce({ ...actor, ...change })
    expect(await run('approve', proof)).toMatchObject({ kind: 'error' })
  }
  data.moves[2].key = 'f'.repeat(64)
  expect(await run('approve', proof)).toMatchObject({ kind: 'error' })
  expect(await run('approve')).toMatchObject({ kind: 'error' })
  expect(moves()).toEqual([])
})

it('visar inget och gör ingen ändring utan superadministratör och bolag', async () => {
  for (const change of [{ roles: ['platform_admin'] }, { isAdmin: false }]) {
    guard.mockResolvedValue({ ...actor, ...change })
    expect(await run('preview')).toMatchObject({ kind: 'error' })
    expect(await run('approve')).toMatchObject({ kind: 'error' })
  }
  guard.mockResolvedValue({ ...actor, companyId: null })
  for (const action of ['preview', 'approve']) {
    expect(await run(action)).toEqual({ kind: 'error', message: 'Välj ett bolag först.' })
  }
  expect(rpc).not.toHaveBeenCalled()
})

it('stannar vid första uteblivna kvittot och redovisar redan bekräftade flyttar', async () => {
  missingReceipt = candidates[1]
  expect(await run('approve', (await preview()).proof)).toEqual({
    kind: 'result', confirmed: [candidates[0]], uncertain: candidates[1],
  })
  expect(moves().map(row => row.p_receiver)).toEqual(candidates.slice(0, 2))
})

it('flyttar högst de fem som visats', async () => {
  data.moves.push(...data.moves.map(row => ({ ...row, receiverEdielId: '9' + row.receiverEdielId.slice(1) })))
  const view = await preview()
  expect(view.remaining).toBe(1)
  await run('approve', view.proof)
  expect(moves().map(row => row.p_receiver)).toEqual(view.moves.map(row => row.receiverEdielId))
})

it('skiljer den äldre registerfilens 19 unika nätägare från eventuella lokala kopior', () => {
  const xml = readFileSync('__tests__/fixtures/ediel-actor-registry/companies.xml', 'utf8')
  const owners = parseActorRegistryXml(xml).filter(row =>
    row.market === 'EL' && row.countryCode === 'SE' && row.roles.includes('grid_owner'))
  const withSubaddress = ['14900', '17700', '39100', '41800', '25800', '30800', '32800', '40400', '51700', '30500']
  for (const id of [...duplicates, ...addresses, ...candidates]) {
    const matches = owners.filter(row => row.edielId === id)
    expect(matches.length, id).toBe(1)
    expect(owners.filter(row => row.orgNumber === matches[0].orgNumber).length, id).toBe(1)
    for (const family of ['PRODAT', 'UTILTS']) {
      const routes = matches[0].routes.filter(route => route.messageFamily === family)
      expect(routes.length, id).toBe(1)
      expect(routes[0].partyId, id).toBe(id)
      expect(routes[0].interchangePartyId, id).toBe(id)
      expect(Boolean(routes[0].communicationAddress), id).toBe(true)
      if (family === 'PRODAT') expect(Boolean(routes[0].subaddress), id).toBe(withSubaddress.includes(id))
    }
  }
})
