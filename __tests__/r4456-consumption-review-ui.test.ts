// r4456: 15.4, NY.29
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import ConsumptionReviews from '@/app/admin/billing/underlays/ConsumptionReviews'

const io = vi.hoisted(() => ({ allowed: vi.fn(), eq: vi.fn(), read: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({}))
vi.mock('@/lib/tenant/adminScope', () => ({}))
vi.mock('@/lib/admin/actionPresentation', () => ({ canPresentCompanyOperationalAction: io.allowed }))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({ from: (table: string) => {
    expect(table).toBe('customer_operation_tasks')
    return {
      select() { return this }, in() { return this },
      eq(key: string, value: string) { io.eq(key, value); return this },
      order(key: string) { return key === 'id' ? io.read() : this },
    }
  } }),
}))

it.each([
  ['negative_day', true, false],
  ['annual_limit', false, false],
  ['history_limit', true, true],
  ['annual_limit', true, true],
] as const)('shows a release form only for a reviewable peak and a writer (%s, %s)', async (reason, allowed, show) => {
  io.allowed.mockResolvedValue(allowed)
  io.read.mockResolvedValue({ data: [{ id: 'T', title: 'Dag 1', metadata: { hourKwh: '25', dayKwh: '88', point: 'P1', reason, version: 'v1' } }] })
  const html = renderToStaticMarkup(await ConsumptionReviews({ companyId: 'company-one' }))
  expect(io.eq).toHaveBeenCalledWith('company_id', 'company-one')
  expect(io.eq).toHaveBeenCalledWith('task_type', 'billing_consumption_review')
  expect(io.allowed).toHaveBeenCalledWith(['billing_underlay.write'], 'company-one')
  expect(html).toContain('Mätpunkt P1')
  expect(html.includes('Godkänn dygnets värden')).toBe(show)
  expect(html.includes('name="reason"')).toBe(show)
  expect(html.includes('value="v1"')).toBe(show)
})

it('keeps database errors out and distinguishes empty results from a read failure', async () => {
  io.read.mockResolvedValueOnce({ data: [] }).mockResolvedValueOnce({ error: { message: 'raw database detail' } })
  expect(await ConsumptionReviews({ companyId:'company-one' })).toBeNull()
  const html = renderToStaticMarkup(await ConsumptionReviews({ companyId:'company-one' }))
  expect(html).toContain('role="alert"')
  expect(html).not.toContain('raw database detail')
})
