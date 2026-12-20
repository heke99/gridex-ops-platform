import { beforeEach, expect, it, vi } from 'vitest'
import { loadBillingCivilMonthAuthority } from '@/lib/billing/civilMonthAuthority'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc } }))

const start = '2026-06-30T22:00:00.000123Z'
const period = { id: 'supply-a', market_start_at: start, source_message_id: 'message-a' }
const witness = { period_id: period.id, market_start_at: start, source_message_id: period.source_message_id }
const read = () => loadBillingCivilMonthAuthority('company-a', '2026-07', [period])

beforeEach(() => { rpc.mockReset() })

it('keeps normal time when the scoped lookup returns no civil witness', async () => {
  rpc.mockResolvedValue({ data: [], error: null })
  expect(await read()).toEqual(new Set())
  expect(rpc).toHaveBeenCalledExactlyOnceWith('gridex_read_billing_civil_month_authority_v1', {
    p_company_id: 'company-a', p_month: '2026-07-01', p_period_ids: ['supply-a'],
  })
})

it('accepts the same instant at a different offset and retains the period identity', async () => {
  rpc.mockResolvedValue({ data: [{ ...witness, market_start_at: '2026-07-01T00:00:00.000123+02:00' }], error: null })
  expect(await read()).toEqual(new Set(['supply-a']))
})

it.each([
  { period_id: 'other' },
  { source_message_id: 'other' },
  { market_start_at: '2026-06-30T22:00:00.000124Z' },
])('stops if the monthly witness changes %j', async change => {
  rpc.mockResolvedValue({ data: [{ ...witness, ...change }], error: null })
  await expect(read()).rejects.toThrow('billing_civil_month_authority_changed')
})

it('never treats a failed lookup as permission to use normal time', async () => {
  rpc.mockResolvedValue({ data: null, error: new Error('unavailable') })
  await expect(read()).rejects.toThrow('unavailable')
})

it('refuses duplicate witnesses', async () => {
  rpc.mockResolvedValue({ data: [witness, witness], error: null })
  await expect(read()).rejects.toThrow('billing_civil_month_authority_changed')
})
