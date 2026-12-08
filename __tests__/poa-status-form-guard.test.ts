// ediel-defect: D2-FULLMAKT-WEBBPASTAENDE
// A website fullmakt awaiting verification is signed only by "Verifiera" (decision, metadata and
// audit entry). The status form on the customer card (createPowerOfAttorneyAction and the status
// select in CustomerOperationsCard) must not set an unlocking status for it. The database trigger
// gridex_power_of_attorney_verified_before_signed_v1 refuses it too (ediel-s1e-identity-sql-twin-sql).
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getPowerOfAttorneyById: vi.fn(),
  savePowerOfAttorney: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => React.createElement('a', { href }, children) }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({}) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: async () => ({ userId: 'admin-1' }) }))
vi.mock('@/lib/tenant/entityGuards', () => ({ assertCustomerSiteTenant: vi.fn(async () => {}), assertPowerOfAttorneyTenant: vi.fn(async () => {}) }))
vi.mock('@/lib/masterdata/db', () => ({ getCustomerSiteById: vi.fn(), getMeteringPointById: vi.fn(), saveCustomerSite: vi.fn(), saveMeteringPoint: vi.fn() }))
vi.mock('@/lib/operations/db', () => ({
  getPowerOfAttorneyById: mocks.getPowerOfAttorneyById,
  savePowerOfAttorney: mocks.savePowerOfAttorney,
  syncCustomerOperationsForCustomer: vi.fn(async () => ({})),
  syncCustomerOperationsForSite: vi.fn(async () => ({})),
}))
vi.mock('@/lib/routes/routeDecisionEngine', () => ({ decideCommunicationRoute: vi.fn(), routeDecisionPayload: vi.fn() }))
vi.mock('@/lib/customers/dataTasks', () => ({ createMissingCustomerDataTasks: vi.fn() }))
vi.mock('@/lib/audit/actionLogger', () => ({ logAdminActionAndUsage: vi.fn(async () => {}) }))
vi.mock('@/lib/customers/customerOperationEvents', () => ({ emitCustomerOperationEvent: vi.fn() }))
vi.mock('@/lib/customer-sites/addressIntake', () => ({ applyCustomerSiteAddressCandidate: vi.fn() }))
vi.mock('@/lib/customer-operations/automation', () => ({ enqueueCustomerDataRequestAutomation: vi.fn() }))
vi.mock('@/lib/customer-operations/supplierSwitchOrchestration', () => ({ reconcileSupplierSwitchAfterCustomerDataChange: vi.fn() }))
vi.mock('@/app/admin/customers/[id]/actions.part-4', () => ({
  requireCustomerMutationContext: async () => ({ companyId: 'company-1' }),
}))
vi.mock('@/app/admin/customers/[id]/actions', () => ({
  createPowerOfAttorneyAction: async () => {},
  createSupplierSwitchRequestAction: async () => {},
  runSwitchReadinessAction: async () => {},
  updateOperationTaskStatusAction: async () => {},
}))

import { createPowerOfAttorneyAction } from '@/app/admin/customers/[id]/actions.part-1'
import { assertPoaStatusChangeAllowed, reviewPoaVerification } from '@/lib/customers/poaVerificationReview'
import CustomerOperationsCard from '@/components/admin/customers/CustomerOperationsCard'

function form(status: string) {
  const data = new FormData()
  data.set('customer_id', 'customer-1')
  data.set('id', 'poa-1')
  data.set('site_id', 'site-1')
  data.set('scope', 'supplier_switch')
  data.set('status', status)
  return data
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.getPowerOfAttorneyById.mockResolvedValue({ id: 'poa-1', status: 'pending_verification' })
  mocks.savePowerOfAttorney.mockImplementation(async (_client: unknown, input: Record<string, unknown>) => ({ id: 'poa-1', site_id: 'site-1', ...input }))
})

describe('the status form cannot sign a fullmakt awaiting verification', () => {
  it.each(['signed', 'active', 'accepted', 'completed', 'draft', 'sent'])('refuses %s without saving', async (status) => {
    await expect(createPowerOfAttorneyAction(form(status))).rejects.toThrow(/väntar på verifiering/)
    expect(mocks.savePowerOfAttorney).not.toHaveBeenCalled()
  })

  it('still lets the form revoke it or keep it pending', async () => {
    await createPowerOfAttorneyAction(form('revoked'))
    expect(mocks.savePowerOfAttorney).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: 'poa-1', status: 'revoked' }))
  })

  it('leaves the form unchanged for a fullmakt that is not awaiting verification', async () => {
    mocks.getPowerOfAttorneyById.mockResolvedValue({ id: 'poa-1', status: 'draft' })
    await createPowerOfAttorneyAction(form('sent'))
    expect(mocks.savePowerOfAttorney).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ status: 'sent' }))
    expect(() => assertPoaStatusChangeAllowed({ status: 'draft' }, 'signed')).not.toThrow()
    expect(() => assertPoaStatusChangeAllowed({ status: 'sent', metadata: {} }, 'signed')).not.toThrow()
  })

  it('follows the trigger rules: no detour via draft, no signing of an unverified claim from any status', () => {
    const claim = (status: string, verification: string) => ({ status, metadata: { poa_verification: { status: verification } } })
    expect(() => assertPoaStatusChangeAllowed(claim('pending_verification', 'pending_verification'), 'draft')).toThrow(/väntar på verifiering/)
    expect(() => assertPoaStatusChangeAllowed(claim('pending_verification', 'pending_verification'), 'signed')).toThrow(/väntar på verifiering/)
    for (const status of ['draft', 'sent', 'revoked', 'expired']) {
      expect(() => assertPoaStatusChangeAllowed(claim(status, 'pending_verification'), 'signed')).toThrow(/väntar på verifiering/)
    }
    for (const exit of ['revoked', 'expired', 'rejected']) {
      expect(() => assertPoaStatusChangeAllowed(claim('pending_verification', 'pending_verification'), exit)).not.toThrow()
    }
    expect(() => assertPoaStatusChangeAllowed(claim('revoked', 'verified'), 'signed')).not.toThrow()
  })

  it('requires a reasoned decision when the customer identity cannot be verified', () => {
    const review = reviewPoaVerification({ status: 'pending_verification',
      metadata: { poa_verification: { reasons: ['signature_not_verified', 'customer_identity_unverified'] } } })
    expect(review.requiresOverride).toBe(true)
  })

  it('does not offer Signerad on the card while the fullmakt awaits verification', () => {
    const html = renderToStaticMarkup(React.createElement(CustomerOperationsCard, {
      customerId: 'customer-1',
      sites: [{ id: 'site-1', customer_id: 'customer-1', site_name: 'Villa' }] as never,
      meteringPoints: [], tasks: [], switchRequests: [], switchEvents: [], readinessResults: [],
      powersOfAttorney: [{ id: 'poa-1', customer_id: 'customer-1', site_id: 'site-1', scope: 'supplier_switch', status: 'pending_verification',
        created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-01T10:00:00Z' }] as never,
    }))
    expect(html).toMatch(/<option value="signed" disabled="">Signerad<\/option>/)
    expect(html).toContain('<option value="pending_verification" selected="">Väntar på verifiering</option>')
    expect(html).toContain('Fullmakten väntar på verifiering.')
  })
})
