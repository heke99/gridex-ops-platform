// OPS-115: underlagets export hittas även när bolaget har många senare exporter.
import { beforeEach, expect, it, vi } from 'vitest'

const transport = vi.hoisted(() => vi.fn<typeof fetch>())
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return { supabaseService: createClient('https://f.invalid', 'k', { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: transport } }) }
})
import { listPartnerExportsForUnderlays } from '@/lib/cis/db-data'

beforeEach(() => { transport.mockReset() })
it('frågar efter exakt underlagen, i rätt bolag, utan radtak', async () => {
  const wanted = Array.from({ length: 120 }, (_, index) => `u${index}`)
  const stored = [...wanted, 'annat'].map((id) => ({ id: `e-${id}`, billing_underlay_id: id }))
  transport.mockImplementation(async (request) => {
    const query = new URL(String(request)).searchParams
    expect(query.get('company_id')).toBe('eq.c')
    expect(query.has('limit')).toBe(false)
    const ids = query.get('billing_underlay_id')!.slice(4, -1).split(',')
    return Response.json(stored.filter((row) => ids.includes(row.billing_underlay_id)))
  })
  expect((await listPartnerExportsForUnderlays('c', wanted)).map((row) => row.billing_underlay_id)).toEqual(wanted)
})
it('läser inget utan underlag', async () => {
  expect(await listPartnerExportsForUnderlays('c', [])).toEqual([])
  expect(transport).not.toHaveBeenCalled()
})
