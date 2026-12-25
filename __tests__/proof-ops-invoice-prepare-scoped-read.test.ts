// finding: OPS-1811-20
// A customer- or underlay-scoped preparation applies its scope in the database
// query; a failing page outside the chosen cohort cannot stop the scoped call.
import { beforeEach, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ rows: [] as Row[], underlayReads: [] as Array<Array<[string, unknown]>> }))
vi.mock('@/lib/ediel/retention/financeCopyRetention', () => ({ requireInvoiceSourceCopiesAvailable: vi.fn(async () => undefined) }))
vi.mock('@/lib/events/domainEvents', () => ({ emitDomainEvent: vi.fn() }))
vi.mock('@/lib/pricing/engine', () => ({ lockPricingPreview: vi.fn() }))
vi.mock('@/lib/pricing/underlayPricingAdapter', () => ({ calculateUnderlayPricingWithCore: vi.fn(), loadLockedUnderlayPricingWithCore: vi.fn() }))
vi.mock('@/lib/tenant/governance', () => ({ requireCompanyOperationalForWrites: vi.fn(async () => undefined) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { async rpc(name: string) { if (['gridex_acquire_automation_lock', 'gridex_release_automation_lock', 'gridex_billing_month_ready_v1'].includes(name)) return { data: true, error: null }; throw new Error(name) }, from(table: string) {
  const filters: Array<[string, unknown]> = []
  let after: string | null = null
  const q: Record<string, unknown> = {}
  Object.assign(q, {
    select: () => q, order: () => q, limit: () => q, neq: () => q, in: () => q,
    eq: (k: string, v: unknown) => { filters.push([k, v]); return q },
    gt: (_k: string, v: string) => { after = v; return q },
    then(resolve: (v: unknown) => unknown) {
      if (table !== 'billing_underlays') return Promise.resolve({ data: [], error: null }).then(resolve)
      io.underlayReads.push([...filters])
      const scoped = filters.some(([k]) => k === 'customer_id' || k === 'id')
      // The unscoped month read reaches a page of another customer that fails.
      if (!scoped && after !== null) return Promise.resolve({ data: null, error: { code: '57014', message: 'other_cohort_page_timeout' } }).then(resolve)
      const page = io.rows
        .filter(r => filters.every(([k, v]) => r[k] === v))
        .filter(r => after === null || String(r.id) > after)
        .sort((a, b) => String(a.id).localeCompare(String(b.id))).slice(0, 1)
      return Promise.resolve({ data: page, error: null }).then(resolve)
    },
  })
  return q
} } }))

import { prepareInvoiceDraftsForReview } from '@/lib/billing/invoiceReviewPrepare'

const row = (id: string, customer: string) => ({ id, company_id: 'c1', customer_id: customer, underlay_year: 2026, underlay_month: 11 })
beforeEach(() => {
  io.underlayReads = []
  io.rows = [row('u1', 'cust-a'), row('u2', 'cust-b'), row('u3', 'cust-b')]
})

it('an underlay-scoped call reads only that underlay and is not stopped by another cohort page', async () => {
  // Scope to an underlay that does not exist: the scoped answer, not the outside page error, must surface.
  await expect(prepareInvoiceDraftsForReview({ companyId: 'c1', billingMonth: '2026-11', billingUnderlayId: 'u9' }))
    .rejects.toThrow('Exakt faktureringsunderlag kunde inte hittas')
  expect(io.underlayReads.every(read => read.some(([k, v]) => k === 'id' && v === 'u9'))).toBe(true)
  expect(io.underlayReads.every(read => read.some(([k, v]) => k === 'company_id' && v === 'c1'))).toBe(true)
})

it('a customer-scoped call carries the customer filter on every underlay page', async () => {
  await prepareInvoiceDraftsForReview({ companyId: 'c1', billingMonth: '2026-11', customerId: 'cust-z' }).catch(() => undefined)
  expect(io.underlayReads.length).toBeGreaterThan(0)
  expect(io.underlayReads.every(read => read.some(([k, v]) => k === 'customer_id' && v === 'cust-z'))).toBe(true)
})
