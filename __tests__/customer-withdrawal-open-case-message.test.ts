// masterplan: G2-ANGERFUNKTION
// Samlad åtgärdsplan 2026-12-19, avsnitt 13 "2v": staff registering a
// withdrawal on a contract that already has an open withdrawal case get the
// database refusal contract_withdrawal_case_already_open (20261224170000). The
// customer card shows a plain Swedish message that names the open case, read in
// the same company for the same customer and contract, instead of the raw error.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  guard: vi.fn(), customerContext: vi.fn(), rpc: vi.fn(), read: vi.fn(), contract: vi.fn(),
  caseFilters: [] as Array<[string, string, unknown]>,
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
vi.mock('@/lib/customer-cases/db', () => ({ createCustomerCase: vi.fn() }))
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
      const record = (op: string) => (column: string, ...rest: unknown[]) => {
        if (table === 'customer_cases') io.caseFilters.push([op, column, rest.length > 1 ? rest : rest[0]])
        return query
      }
      const query: Record<string, unknown> = {
        select: () => query, eq: record('eq'), not: record('not'), order: () => query, or: () => query, limit: () => query,
        maybeSingle: () => io.read(table),
      }
      return query
    },
  },
}))

import { saveReviewedCustomerWithdrawalAction } from '@/app/admin/customers/[id]/actions'

const companyId = '00000000-0000-4000-8000-000000000011'
const customerId = '00000000-0000-4000-8000-000000000012'
const contractId = '00000000-0000-4000-8000-000000000013'
const siteId = '00000000-0000-4000-8000-000000000014'
const pointId = '00000000-0000-4000-8000-000000000015'
const intentId = '00000000-0000-4000-8000-000000000016'
const openCaseId = '00000000-0000-4000-8000-000000000017'

function withdrawalForm() {
  const form = new FormData()
  for (const [key, value] of Object.entries({
    customer_id: customerId, confirmed: 'true', decision_intent_id: intentId, received_at: '2026-12-15T10:00:00.000Z',
    reason: 'Syntetisk ånger', scope_target: `contract:${contractId}`, withdrawal_impact_receipt: 'b'.repeat(64),
  })) form.set(key, value)
  return form
}

let openCase: Record<string, unknown> | null

beforeEach(() => {
  vi.resetAllMocks()
  io.caseFilters = []
  io.guard.mockResolvedValue({ userId: 'staff-a', isPlatformAdmin: false, permissions: ['masterdata.write'] })
  io.customerContext.mockResolvedValue({ companyId, customer: { company_id: companyId, id: customerId, status: 'active' } })
  io.contract.mockResolvedValue({ id: contractId })
  openCase = { id: openCaseId, title: 'Ånger av elavtal', created_at: '2026-12-14T09:00:00.000Z' }
  io.read.mockImplementation(async (table: string) => {
    if (table === 'customer_contracts') {
      return { data: { id: contractId, site_id: siteId, metering_point_id: pointId, signed_at: '2026-12-05T10:00:00Z', updated_at: '2026-12-05T10:00:00Z',
        is_distance_agreement: true, withdrawal_deadline_at: '2026-12-19T22:59:59.999Z' }, error: null }
    }
    if (table === 'customer_cases') return { data: openCase, error: null }
    return { data: null, error: null }
  })
  io.rpc.mockResolvedValue({ data: null, error: { code: '23505', message: 'contract_withdrawal_case_already_open',
    hint: 'Avtalet har redan ett öppet ångerärende. Fortsätt i det ärendet.' } })
})

describe('staff withdrawal on a contract with an open withdrawal case', () => {
  it('returns a Swedish message that names the open case and where it is decided', async () => {
    const message = await saveReviewedCustomerWithdrawalAction(withdrawalForm())
    expect(message).toBe('Avtalet har redan ett öppet ångerärende "Ånger av elavtal" öppnat 14 december 2026. '
      + 'Registrera inte ångern igen; besluta om ångern gäller på avtalet, under Ånger.')
    // The case page is for support cases and answered 404 here.
    expect(message).not.toContain('/admin/customer-cases')
    expect(message).not.toContain('contract_withdrawal_case_already_open')
  })

  it('reads the open case only in the same company, customer and contract', async () => {
    await saveReviewedCustomerWithdrawalAction(withdrawalForm())
    expect(io.caseFilters).toEqual(expect.arrayContaining([
      ['eq', 'company_id', companyId], ['eq', 'customer_id', customerId], ['eq', 'customer_contract_id', contractId],
      ['eq', 'case_type', 'withdrawal'], ['not', 'status', ['in', '(resolved,cancelled,closed)']],
    ]))
  })

  it('still gives a plain message when the open case cannot be read', async () => {
    openCase = null
    expect(await saveReviewedCustomerWithdrawalAction(withdrawalForm()))
      .toBe('Avtalet har redan ett öppet ångerärende. Registrera inte ångern igen; besluta om ångern gäller på avtalet, under Ånger.')
  })

  it('other database errors are not turned into this message', async () => {
    io.rpc.mockResolvedValue({ data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "x"' } })
    await expect(saveReviewedCustomerWithdrawalAction(withdrawalForm())).rejects.toMatchObject({ code: '23505' })
  })
})
