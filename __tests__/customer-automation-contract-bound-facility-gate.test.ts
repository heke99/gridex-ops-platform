// Samlad åtgärdsplan 2026-12-19, avsnitt 13 delspår 7: callers that know the
// contract pass it to the facility gate and the intake, so a site with two
// contracts is no false review stop (automation.part-1.ts:608,740,
// automation.part-2.ts:138). Synthetic ids.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  facility: vi.fn(),
  resume: vi.fn(),
  event: vi.fn(),
}))

vi.mock('@/lib/supabase/service', () => ({
  supabaseService: { from: () => { throw new Error('no database access expected on the redirect path') }, rpc: () => { throw new Error('no rpc expected') } },
}))
vi.mock('@/lib/customer-operations/customerIntakeOrchestrator', () => ({ evaluateSiteFacilityIdentity: io.facility, resumeCustomerIntake: io.resume }))
vi.mock('@/lib/customers/customerOperationEvents', () => ({ emitCustomerOperationEvent: io.event }))

import { enqueueCustomerDataRequestAutomation, enqueueSupplierSwitchAutomation } from '@/lib/customer-operations/automation.part-1'
import type { JobRow } from '@/lib/customer-operations/automation.part-1'
import { processCustomerDataRequest } from '@/lib/customer-operations/automation.part-2'
import { payloadContractId } from '@/lib/customer-operations/payloadContract'

const COMPANY = '00000000-0000-4000-8000-0000000071a0'
const CUSTOMER = '00000000-0000-4000-8000-0000000071c1'
const SITE = '00000000-0000-4000-8000-0000000071d1'
const CONTRACT = '00000000-0000-4000-8000-0000000071e1'
const OTHER_CONTRACT = '00000000-0000-4000-8000-0000000071e2'
const ACTOR = '00000000-0000-4000-8000-0000000071f1'

beforeEach(() => {
  vi.clearAllMocks()
  io.facility.mockResolvedValue({ siteId: SITE, siteExists: true, facilityReady: false, facilityId: null, meteringPointIdentity: null })
  io.resume.mockResolvedValue({
    state: 'facility_lookup_waiting_response', nextAction: 'wait_for_grid_owner', customerMessage: 'x', adminMessage: 'y',
    blockers: [], warnings: [], references: { gridOwnerInformationRequestId: null },
  })
  io.event.mockResolvedValue(undefined)
})

const scope = { companyId: COMPANY, customerId: CUSTOMER, siteId: SITE }

describe('the contract reaches the facility gate and the intake', () => {
  it('customer data request enqueue', async () => {
    await enqueueCustomerDataRequestAutomation({ ...scope, actorUserId: ACTOR, contractId: CONTRACT })
    expect(io.facility).toHaveBeenCalledExactlyOnceWith({ ...scope, contractId: CONTRACT })
    expect(io.resume).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ ...scope, contractId: CONTRACT }))
  })

  it('supplier switch enqueue takes the contract from its payload context', async () => {
    await enqueueSupplierSwitchAutomation({ ...scope, actorUserId: ACTOR, payloadContext: { contract_id: CONTRACT } })
    expect(io.facility).toHaveBeenCalledExactlyOnceWith({ ...scope, contractId: CONTRACT })
    expect(io.resume).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ ...scope, contractId: CONTRACT }))
  })

  it('the queued customer data job uses the contract stored in its payload', async () => {
    const job = {
      id: '00000000-0000-4000-8000-000000007199', company_id: COMPANY, customer_id: CUSTOMER, customer_site_id: SITE,
      metering_point_id: null, job_type: 'request_customer_data', status: 'running', priority: 20, idempotency_key: 'k',
      payload: { customer_contract_id: CONTRACT }, result: null, attempts: 1, max_attempts: 3, run_after: '2026-12-19T00:00:00Z',
      locked_at: null, locked_by: null, last_error: null, created_by: ACTOR, operation_id: '00000000-0000-4000-8000-000000007198',
    } as unknown as JobRow
    await processCustomerDataRequest(job)
    expect(io.facility).toHaveBeenCalledExactlyOnceWith({ ...scope, contractId: CONTRACT })
    expect(io.resume).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ ...scope, contractId: CONTRACT }))
  })

  it('without a contract the gate and intake get none, as before', async () => {
    await enqueueSupplierSwitchAutomation({ ...scope, actorUserId: ACTOR })
    expect(io.facility).toHaveBeenCalledExactlyOnceWith({ ...scope, contractId: null })
    expect(io.resume).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ contractId: null }))
  })
})

describe('payloadContractId', () => {
  it('reads contract_id or customer_contract_id', () => {
    expect(payloadContractId({ contract_id: CONTRACT.toUpperCase() })).toBe(CONTRACT)
    expect(payloadContractId({ customer_contract_id: CONTRACT, contract_id: CONTRACT })).toBe(CONTRACT)
  })

  it('gives no contract for disagreeing, invalid or missing values', () => {
    expect(payloadContractId({ contract_id: CONTRACT, customer_contract_id: OTHER_CONTRACT })).toBeNull()
    expect(payloadContractId({ contract_id: 'not-a-uuid' })).toBeNull()
    expect(payloadContractId({})).toBeNull()
    expect(payloadContractId(null)).toBeNull()
    expect(payloadContractId(['x'])).toBeNull()
  })
})
