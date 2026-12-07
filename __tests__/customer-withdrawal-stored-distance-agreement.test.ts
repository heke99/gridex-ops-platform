// LIFE variant (audit 2026-12-02): the customer card's contract withdrawal
// decision must use the contract's stored distance-agreement facts. Link-signed
// contracts are stored with is_distance_agreement=true and a withdrawal deadline
// by gridex_finalize_customer_contract_signature_v1/v2, while their source_type
// is often 'manual' (created in OPS, signed via secure link). The decision
// previously only matched agreement_channel/source_type against a word list,
// so such a withdrawal on day 10 was assessed as "no withdrawal right".
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  guard: vi.fn(), customerContext: vi.fn(), case: vi.fn(), rpc: vi.fn(), read: vi.fn(), contract: vi.fn(),
}))

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (path: string) => { throw new Error(path) } }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: io.guard }))
vi.mock('@/lib/tenant/entityGuards', () => ({
  loadCustomerTenantContext: io.customerContext,
  assertContractTenant: io.contract,
  assertCustomerSiteTenant: vi.fn(),
  assertMeteringPointTenant: vi.fn(),
}))
vi.mock('@/lib/tenant/scope', () => ({ assertUserCanOperateCompany: vi.fn() }))
vi.mock('@/lib/tenant/adminScope', () => ({}))
vi.mock('@/lib/supabase/server', () => ({}))
vi.mock('@/lib/operations/db', () => ({}))
vi.mock('@/lib/cis/db', () => ({}))
vi.mock('@/lib/cis/edielAutomation', () => ({}))
vi.mock('@/lib/audit/actionLogger', () => ({ logUsageEvent: vi.fn() }))
vi.mock('@/lib/customers/customerOperationEvents', () => ({}))
vi.mock('@/lib/customer-cases/db', () => ({ createCustomerCase: io.case }))
vi.mock('@/app/admin/customers/[id]/actions.part-1', () => ({
  formValue: (form: FormData, key: string) => {
    const value = form.get(key)
    return typeof value === 'string' ? value : null
  },
  toBoolean: (form: FormData, key: string) => form.get(key) === 'true',
  normalizeDateOrNull: (value: string | null) => value,
  insertAuditLog: vi.fn(),
}))
vi.mock('@/app/admin/customers/[id]/actions.part-2', () => ({}))
vi.mock('@/app/admin/customers/[id]/actions.part-3', () => ({}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    rpc: io.rpc,
    from: (table: string) => {
      const query = { select: () => query, eq: () => query, order: () => query, or: () => query,
        limit: () => query, maybeSingle: () => io.read(table) }
      return query
    },
  },
}))

import { registerCustomerLifecycleDecisionAction } from '@/app/admin/customers/[id]/actions'

const companyId = '00000000-0000-4000-8000-000000000011'
const customerId = '00000000-0000-4000-8000-000000000012'
const contractId = '00000000-0000-4000-8000-000000000013'
const siteId = '00000000-0000-4000-8000-000000000014'
const pointId = '00000000-0000-4000-8000-000000000015'
const intentId = '00000000-0000-4000-8000-000000000016'
const signedAt = '2026-11-10T09:00:00.000Z'
const storedDeadline = '2026-11-25T22:59:59.999Z'
const receivedDay10 = '2026-11-20T10:00:00.000Z'

let contractRow: Record<string, unknown>

function withdrawalForm(decisionType = 'withdrawal') {
  const form = new FormData()
  for (const [key, value] of Object.entries({
    customer_id: customerId, confirmed: 'true', decision_intent_id: intentId, received_at: receivedDay10,
    reason: 'Syntetisk ånger', decision_type: decisionType, scope_target: `contract:${contractId}`,
    withdrawal_impact_receipt: 'b'.repeat(64),
  })) form.set(key, value)
  return form
}

function sentAssessment() {
  const call = io.rpc.mock.calls.find(([name]) => name === 'gridex_register_contract_withdrawal_case_v1')
  expect(call).toBeDefined()
  return call![1].p_assessment as Record<string, unknown>
}

beforeEach(() => {
  vi.resetAllMocks()
  io.guard.mockResolvedValue({ userId: 'staff-a', isPlatformAdmin: false, permissions: ['masterdata.write'] })
  io.customerContext.mockResolvedValue({ companyId, customer: { company_id: companyId, id: customerId, status: 'active' } })
  io.contract.mockResolvedValue({ id: contractId })
  io.case.mockResolvedValue({ id: 'synthetic-case' })
  contractRow = { id: contractId, site_id: siteId, metering_point_id: pointId, signed_at: signedAt, updated_at: signedAt,
    source_type: 'manual', agreement_channel: null, is_distance_agreement: true, withdrawal_deadline_at: storedDeadline }
  io.read.mockImplementation(async (table: string) => ({ data: table === 'customer_contracts' ? contractRow : null, error: null }))
  io.rpc.mockResolvedValue({ data: { caseId: intentId, heldUnderlays: 0, existing: false }, error: null })
})

describe('contract withdrawal decision on the customer card', () => {
  it('treats a link-signed contract with a stored withdrawal deadline as a distance agreement', async () => {
    await registerCustomerLifecycleDecisionAction(withdrawalForm())
    expect(sentAssessment()).toMatchObject({ isDistanceAgreement: true, withdrawalPossible: true, scenario: 'before_prodat_sent' })
  })

  it('keeps the channel word list for older rows without stored facts', async () => {
    contractRow = { ...contractRow, source_type: 'website', is_distance_agreement: false, withdrawal_deadline_at: null }
    await registerCustomerLifecycleDecisionAction(withdrawalForm())
    expect(sentAssessment()).toMatchObject({ isDistanceAgreement: true, withdrawalPossible: true })
  })

  it.each([
    ['not a distance agreement', { is_distance_agreement: false, withdrawal_deadline_at: null }],
    ['distance agreement without a withdrawal right (no stored deadline, e.g. business customer)', { is_distance_agreement: true, withdrawal_deadline_at: null }],
    ['stored deadline but flag not set', { is_distance_agreement: false, withdrawal_deadline_at: storedDeadline }],
  ])('does not invent a withdrawal right: %s', async (_kind, patch) => {
    contractRow = { ...contractRow, ...patch }
    await registerCustomerLifecycleDecisionAction(withdrawalForm())
    expect(sentAssessment()).toMatchObject({ isDistanceAgreement: false, withdrawalPossible: false })
  })

  it('passes the same distance fact to a contract-scoped cancellation case', async () => {
    await registerCustomerLifecycleDecisionAction(withdrawalForm('cancelled'))
    expect(io.case).toHaveBeenCalledWith(expect.objectContaining({ customerContractId: contractId, isDistanceAgreement: true }))
  })
})
