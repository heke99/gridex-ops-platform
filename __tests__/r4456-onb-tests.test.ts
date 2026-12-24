// r4456: NY.53, NY.68
import { expect, it, vi } from 'vitest'
import { supplierTestStatus } from '@/lib/ediel/tenant/supplierOnboarding'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
const prodat = { actor_role: 'supplier', message_family: 'PRODAT', portal_status: 'approved', evidence_approved_at: '2026-03-01', needs_retest: false }
const utilts = { ...prodat, actor_role: 'DDQ', message_family: 'UTILTS' }

it('kräver båda typerna för leverantörsrollen', () => {
  expect(supplierTestStatus([prodat, utilts])).toEqual({ done: true, missing: [] })
  expect(supplierTestStatus([prodat, { ...utilts, actor_role: 'esco' }])).toEqual({ done: false, missing: ['UTILTS'] })
  expect(supplierTestStatus([utilts])).toEqual({ done: false, missing: ['PRODAT'] })
  expect(supplierTestStatus([]).done).toBe(false)
})
it('kräver fortfarande aktuellt godkännande av båda bevisen', () => {
  expect(supplierTestStatus([prodat, { ...utilts, needs_retest: true }]).done).toBe(false)
  expect(supplierTestStatus([{ ...prodat, evidence_approved_at: null }, utilts]).done).toBe(false)
})
