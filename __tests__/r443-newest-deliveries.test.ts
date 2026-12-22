// r443: vilka av två överlappande leveranser som räknas i månaden
import { expect, it, vi } from 'vitest'
import { newestDeliveries } from '@/lib/billing/newestDeliveries'

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
const at = (n: number) => new Date(Date.UTC(2026, 10, n)).toISOString()
const value = (id: string, from: number, until: number, more: Record<string, unknown> = {}) => ({ id, metering_point_id: 'p', direction: 'consumption', register_code: null, product_code: 'x', period_start: at(from), period_end: at(until), ...more })
const kept = async (rows: ReturnType<typeof value>[], versions: Record<string, number | null>) => {
  const read = vi.fn(async (ids: string[]) => new Map(ids.map((id) => [id, versions[id] ? at(versions[id]!) : null])))
  return { ids: (await newestDeliveries(rows, read)).map((row) => row.id), read }
}
const month = value('month', 1, 31), days = Array.from({ length: 30 }, (_, i) => value(`d${i}`, i + 1, i + 2))
const versions = (n: number) => Object.fromEntries(days.map((row) => [row.id, n]))

it('den nyaste leveransen räknas när den täcker hela den äldre, åt båda håll', async () => {
  expect((await kept([month, ...days], { month: 1, ...versions(2) })).ids).toEqual(days.map((row) => row.id))
  expect((await kept([month, ...days], { month: 3, ...versions(2) })).ids).toEqual(['month'])
})
it('inget räknas bort när täckningen har en lucka, ordningen är okänd eller leveransen är densamma', async () => {
  const all = [month, ...days]
  expect((await kept([month, ...days.slice(1)], { month: 1, ...versions(2) })).ids).toHaveLength(30)
  expect((await kept(all, { month: null, ...versions(2) })).ids).toHaveLength(31)
  expect((await kept(all, { month: 2, ...versions(2) })).ids).toHaveLength(31)
})
it('olika register, produkt, riktning eller mätpunkt ersätter aldrig varandra', async () => {
  for (const more of [{ register_code: 'N' }, { product_code: 'y' }, { direction: 'production' }, { metering_point_id: 'q' }]) {
    const { ids, read } = await kept([month, value('other', 1, 31, more)], { month: 1, other: 2 })
    expect(ids).toEqual(['month', 'other'])
    expect(read).not.toHaveBeenCalled()
  }
})
