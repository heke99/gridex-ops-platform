// finding: OPS-1811-07
// The locked pricing read returns the complete interval evidence beyond the API row cap,
// and refuses a short read instead of freezing an incomplete list with the right total.
import { beforeEach, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const db = vi.hoisted(() => ({ evidence: [] as Row[], cap: 1000, dropAfter: Infinity }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from(table: string) {
  let from = 0, to = Infinity, wantCount = false
  const q: Record<string, unknown> = {}
  const resolveRows = () => {
    if (table === 'pricing_runs') return [{ id: 'run-1', status: 'locked', total_ex_vat: 1809.51, vat_amount: 0, total_inc_vat: 1809.51 }]
    if (table === 'pricing_preview_lines') return []
    if (table === 'billing_underlays') return [{ energy_direction: 'consumption', settlement_type: 'invoice' }]
    const visible = db.evidence.slice(0, db.dropAfter)
    return visible.slice(from, Math.min(to + 1, from + db.cap))
  }
  Object.assign(q, {
    select: (_c: string, o?: { count?: string }) => { wantCount = o?.count === 'exact'; return q },
    eq: () => q, order: () => q, limit: () => q,
    range: (a: number, b: number) => { from = a; to = b; return q },
    maybeSingle: async () => ({ data: resolveRows()[0] ?? null, error: null }),
    single: async () => ({ data: resolveRows()[0] ?? null, error: null }),
    then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: resolveRows(), error: null, count: wantCount ? db.evidence.length : null }).then(resolve),
  })
  return q
} } }))

import { loadLockedUnderlayPricingWithCore } from '@/lib/pricing/underlayPricingAdapter'

beforeEach(() => {
  db.dropAfter = Infinity
  db.evidence = Array.from({ length: 2688 }, (_, i) => ({ id: `e-${String(i).padStart(5, '0')}`, metering_interval_start: `t${i}`, metering_interval_end: `t${i + 1}`, consumption_kwh: 1, price_sek_per_kwh: 1, amount_ex_vat: 1 }))
})

it('returns all 2,688 evidence rows despite a 1,000-row response cap', async () => {
  const result = await loadLockedUnderlayPricingWithCore({ companyId: 'c1', billingUnderlayId: 'u1' })
  expect(result?.intervalEvidence).toHaveLength(2688)
  expect(new Set(result?.intervalEvidence?.map(row => row.id)).size).toBe(2688)
})

it('refuses a read that ends before the counted evidence', async () => {
  db.dropAfter = 2000
  await expect(loadLockedUnderlayPricingWithCore({ companyId: 'c1', billingUnderlayId: 'u1' })).rejects.toThrow('kunde inte läsas fullständigt')
})
