// Samlad åtgärdsplan 2026-12-19, avsnitt 8.1 och 13 (2v): the staff switch
// panel (createDynamicSupplierSwitchRequestAction) lets staff type the start
// date. A date inside a consumer's or sole trader's withdrawal period without
// an explicit early-start request is refused with a Swedish reason before any
// write; a limited company or an early-start request is not stopped. Signing
// 2026-12-11: last day 2026-12-28 (juldagen moved), first allowed start 2026-12-29.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb, type FakeDb } from '@/__tests__/helpers/poaMailFakeDb'

type Row = Record<string, unknown>
const CO = '41111111-1111-4111-8111-111111111111'
const OTHER = '4bbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const CU = '42222222-2222-4222-8222-222222222222'
const SI = '43333333-3333-4333-8333-333333333333'
const CT = '46666666-6666-4666-8666-666666666666'
const ATTEMPT = '47777777-7777-4777-8777-777777777777'
const USER = '48888888-8888-4888-8888-888888888888'
const io = vi.hoisted(() => ({ db: null as unknown as FakeDb }))

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => io.db.client.from(table) } }))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: USER } } }) } }),
}))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: async () => ({ userId: USER }) }))
vi.mock('@/lib/tenant/entityGuards', () => ({ assertCompanyAccessForGuard: async (companyId: string) => companyId }))
vi.mock('@/lib/operations/db', () => ({
  findCustomerSiteById: async () => ({ id: SI, company_id: CO, customer_id: CU }),
  createSupplierSwitchEvent: vi.fn(), findOpenSupplierSwitchRequestForSite: vi.fn(), listMeteringPointsForSite: vi.fn(),
  listPowersOfAttorneyByCustomerId: vi.fn(), syncOperationTasksFromReadiness: vi.fn(),
}))
// The first step after the withdrawal check: reaching it means the date was accepted.
vi.mock('@/lib/masterdata/selfSupplier', () => ({
  resolveOwnElectricitySupplier: async () => { throw new Error('passed_withdrawal_check') },
  setOwnElectricitySupplier: vi.fn(),
}))

import { createDynamicSupplierSwitchRequestAction } from '@/app/admin/customers/[id]/switch-create-actions'
import { EARLY_START_EVIDENCE_TYPE } from '@/lib/customer-legal/portalWithdrawal'

function seed(customer: Row, options: { earlyStart?: boolean; evidenceCompany?: string } = {}) {
  io.db = createFakeDb({
    customers: [{ id: CU, company_id: CO, ...customer }],
    customer_contracts: [{ id: CT, company_id: CO, customer_id: CU, status: 'signed', site_id: SI, customer_site_id: SI,
      signed_at: '2026-12-11T09:00:00.000Z', withdrawal_deadline_at: null, metadata: { signature_request_id: ATTEMPT } }],
    customer_contract_evidence: options.earlyStart === undefined ? [] : [{
      company_id: options.evidenceCompany ?? CO, customer_contract_id: CT, evidence_type: EARLY_START_EVIDENCE_TYPE,
      captured_at: '2026-12-11T08:59:00.000Z',
      evidence_snapshot: { signature_request_id: ATTEMPT, contract_id: CT, company_id: CO, requested: options.earlyStart, text_version: 'synthetic' } }],
    audit_logs: [],
  })
}

function submit(date: string | null, direction = 'to_us') {
  const form = new FormData()
  form.set('customer_id', CU)
  form.set('site_id', SI)
  form.set('switch_direction', direction)
  if (date) form.set('requested_start_date', date)
  return createDynamicSupplierSwitchRequestAction(form)
}

const consumer = { customer_type: 'private', org_number: null }

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-11T12:00:00.000Z'))
  seed(consumer)
})
afterEach(() => vi.useRealTimers())

describe('staff switch panel and the withdrawal period', () => {
  it('refuses a consumer start inside the period with a Swedish reason, before any write, and logs it', async () => {
    await expect(submit('2026-12-20')).rejects.toThrow(/Startdatumet 2026-12-20 ligger inom kundens ångerfrist[\s\S]*tidigast 2026-12-29/)
    expect(io.db.writes.filter(write => write.table !== 'audit_logs')).toEqual([])
    expect(io.db.tables.audit_logs).toEqual([expect.objectContaining({
      action: 'dynamic_switch_request_blocked_withdrawal_period', company_id: CO, actor_user_id: USER,
    })])
  })

  it('accepts the first allowed day', async () => {
    await expect(submit('2026-12-29')).rejects.toThrow('passed_withdrawal_check')
  })

  it('accepts the requested day when the customer asked for early start', async () => {
    seed(consumer, { earlyStart: true })
    await expect(submit('2026-12-20')).rejects.toThrow('passed_withdrawal_check')
  })

  it("does not accept another company's early-start evidence", async () => {
    seed(consumer, { earlyStart: true, evidenceCompany: OTHER })
    await expect(submit('2026-12-20')).rejects.toThrow(/ångerfrist/)
  })

  it('refuses a sole trader like a consumer', async () => {
    seed({ customer_type: 'business', org_number: '19800101-1234' })
    await expect(submit('2026-12-20')).rejects.toThrow(/ångerfrist/)
  })

  it('does not stop a limited company', async () => {
    seed({ customer_type: 'business', org_number: '556677-8899' })
    await expect(submit('2026-12-20')).rejects.toThrow('passed_withdrawal_check')
  })

  it('does not apply to a switch away from us', async () => {
    await expect(submit('2026-12-20', 'from_us')).rejects.toThrow('passed_withdrawal_check')
  })
})
