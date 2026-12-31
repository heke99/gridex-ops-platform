import { expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ running: 0, peak: 0, seen: [] as string[] }))
vi.mock('@/lib/ediel/automationActor', () => ({}))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: async () => ({ company_id: '0' }) }))
vi.mock('@/lib/ediel/flows/inboundProcessing', () => ({}))
vi.mock('@/lib/supabase/tenantQuery', () => ({}))
vi.mock('@/lib/customers/protectedIdentity', () => ({ protectedCustomerIds: async (id: string) => new Set([id]) }))
vi.mock('@/lib/customers/pointSearch', () => ({
  searchCustomersAndPoints: async (_client: unknown, { companyId, protectedIds }: { companyId: string; protectedIds: Set<string> }) => {
    expect(protectedIds.has(companyId)).toBe(true)
    io.peak = Math.max(io.peak, ++io.running)
    io.seen.push(companyId)
    await Promise.resolve()
    io.running--
    return { options: companyId === '1001' ? [{ key: 'a', label: 'Träff' }] : [], more: false }
  },
}))

import { searchAnswerPoints, type AnswerView } from '@/lib/ediel/answers/gridOwnerAnswer'

it('läser även bolag 1002 med högst fyra sökningar samtidigt, ordinarie handläggare söker endast i eget bolag', async () => {
  const companies = Array.from({ length: 1002 }, (_, index) => ({ id: String(index), name: 'Bolag ' + index }))
  const from = vi.fn((table: string) => {
    const data = table === 'companies' ? companies : []
    const query = {
      select: () => query, order: () => query, in: () => query, eq: () => query,
      limit: (count: number) => ({ data: data.slice(0, count), error: null }),
      range: (start: number, end: number) => ({ data: data.slice(start, end + 1), error: null }),
    }
    return query
  })
  const find = (isPlatformAdmin: boolean) => searchAnswerPoints({ from } as unknown as Parameters<typeof searchAnswerPoints>[0], { companyId: '0' } as AnswerView, { isPlatformAdmin, canReadCustomer: true }, 'Träff')
  expect(await find(false)).toEqual({ hits: [], more: false })
  expect(io.seen.splice(0)).toEqual(['0'])
  expect(from).not.toHaveBeenCalledWith('companies')
  expect(await find(true)).toMatchObject({ hits: [{ company: 'Bolag 1001', switches: [] }], more: false })
  expect(new Set(io.seen).size).toBe(1002)
  expect(io.peak).toBeLessThanOrEqual(4)
})
