import { beforeEach, expect, it, vi } from 'vitest'
const db = vi.hoisted(() => ({ rows: [] as Array<{ id: string; customer_id: string | null }>, companies: [] as string[], error: null as Error | null }))
vi.mock('@/lib/supabase/tenantQuery', () => ({ tenantSelect: (company: string) => {
  db.companies.push(company)
  return { in: async (_column: string, ids: string[]) => ({ data: db.error ? null : db.rows.filter(row => ids.includes(row.id)), error: db.error }) }
} }))
import { countMeteringStops, countStoppedCustomers } from '@/lib/billing/stoppedCustomers'

const metering = (...decisions: Array<[string, string | null, string]>) => ({
  review: decisions.filter(row => row[2] === 'REVIEW').length, stopped: decisions.filter(row => row[2] === 'STOP').length,
  requested: decisions.filter(row => row[2] === 'RETRY').length,
  decisions: decisions.map(([meteringPointId, customerId, decision]) => ({ meteringPointId, customerId, decision })),
})
const review = (underlayId: string | null, heldPoint?: { meteringPointId: string }) => ({ underlayId, status: 'needs_review', ...(heldPoint ? { heldPoint } : {}) })
beforeEach(() => { db.rows = [{ id: 'u1', customer_id: 'k1' }, { id: 'u2', customer_id: 'k2' }, { id: 'u3', customer_id: 'k1' }]; db.companies = []; db.error = null })

it('räknar samma kund en gång när flera kontroller stoppar', async () => {
  expect(await countStoppedCustomers('b', metering(['p1', 'k1', 'REVIEW'], ['p2', 'k1', 'STOP']), { results: [review('u1'), review('u3')] }, ['k1'])).toBe(1)
  expect(db.companies).toEqual(['b'])
})
it('räknar olika kunder var för sig', async () => {
  expect(await countStoppedCustomers('b', metering(['p1', 'k1', 'REVIEW']), { results: [review('u2')] }, ['k3'])).toBe(3)
})
it('tappar inget stopp som saknar kund', async () => {
  expect(await countStoppedCustomers('b', metering(['p1', null, 'STOP']), { results: [review(null), review('okänt')], priceTimelineReviewContractIds: ['a1'] }, [])).toBe(3)
})
it('räknar en hållen mätpunkt på kunden, eller för sig när kunden är okänd', async () => {
  const held = { meteringPointId: 'p1' }
  expect(await countStoppedCustomers('b', metering(['p1', 'k1', 'AUTO']), { results: [review(null, held)], heldPoints: [held] }, [])).toBe(1)
  expect(await countStoppedCustomers('b', metering(), { results: [review(null, held)], heldPoints: [held] }, [])).toBe(1)
})
it('ger noll utan stopp och slår inte upp något', async () => {
  expect(await countStoppedCustomers('b', metering(['p1', 'k1', 'AUTO'], ['p2', 'k2', 'WAIT']), { results: [{ underlayId: 'u1', status: 'ready_for_pricing' }] }, [])).toBe(0)
  expect(db.companies).toEqual([])
})
it('gissar inte när kunden inte kan läsas', async () => {
  db.error = Error('läsfel')
  await expect(countStoppedCustomers('b', metering(), { results: [review('u1')] }, [])).rejects.toThrow('läsfel')
})

// Bolag med fakturafil: fakturaförberedelsen räknar de sparade underlagen, här räknas bara resten.
const stops = (decisions: Array<[string, string | null, string]>, underlays: Array<ReturnType<typeof review> | { underlayId: string; status: string }>, failed: string[] = []) =>
  countMeteringStops('b', metering(...decisions), { results: underlays }, new Set(failed))
it('fakturafil: kunden på ett stoppat underlag räknas inte en gång till', async () => {
  expect(await stops([['p1', 'k1', 'REVIEW']], [review('u1')])).toBe(0)
  expect(db.companies).toEqual(['b'])
})
it('fakturafil: två kunder på samma mätpunkt räknas som två', async () => {
  // Underlaget för k1 räknas av förberedelsen. Mätvärdesstoppet gäller k2.
  expect(1 + await stops([['p1', 'k2', 'REVIEW']], [review('u1')])).toBe(2)
  expect(await stops([['p1', 'k1', 'REVIEW'], ['p1', 'k2', 'STOP']], [])).toBe(2)
})
it('fakturafil: ett stopp utan känd kund försvinner aldrig', async () => {
  expect(await stops([['p1', null, 'STOP'], ['p2', 'k1', 'REVIEW']], [review('u1'), review('okänt'), review(null)])).toBe(1)
  expect(await countMeteringStops('b', { review: 2, stopped: 0, requested: 0, decisions: [] }, { results: [review('u1')] }, new Set())).toBe(2)
})
it('fakturafil: en kund som föll ur körningen eller har klart underlag räknas här', async () => {
  expect(await stops([['p1', 'k1', 'REVIEW']], [review('u1')], ['k1'])).toBe(1)
  expect(await stops([['p1', 'k1', 'RETRY']], [{ underlayId: 'u1', status: 'ready_for_pricing' }])).toBe(1)
})
it('fakturafil: ett läsfel ger inget antal', async () => {
  db.error = Error('läsfel')
  await expect(stops([['p1', 'k1', 'STOP']], [review('u1')])).rejects.toThrow('läsfel')
})
