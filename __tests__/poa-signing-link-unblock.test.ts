// Samlad åtgärdsplan 2026-12-19 (2v), gap L4: an accepted and archived link
// fullmakt continues work for the same company, customer, facility and contract
// that waited only for a fullmakt; it calls the existing entry points
// (queued switch job -> processSupplierSwitch, resumeCustomerIntake) instead of
// deciding readiness itself.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Call = { kind: 'select' | 'update'; company: string; table: string; values?: unknown; filters: Array<[string, ...unknown[]]> }
const mocks = vi.hoisted(() => ({ calls: [] as Call[], results: {} as Record<string, unknown>,
  rpc: null as unknown as ReturnType<typeof vi.fn<(...args: unknown[]) => unknown>> }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: (...args: unknown[]) => mocks.rpc(...args) } }))
vi.mock('@/lib/supabase/tenantQuery', () => {
  const chain = (call: Call) => {
    const query: Record<string, unknown> = {}
    for (const method of ['eq', 'in', 'gte', 'order', 'limit', 'select', 'is']) {
      query[method] = vi.fn((...args: unknown[]) => { call.filters.push([method, ...args]); return query })
    }
    const result = () => {
      const key = `${call.kind}:${call.table}`
      const value = mocks.results[key]
      return typeof value === 'function' ? (value as (c: Call) => unknown)(call) : value ?? { data: [], error: null }
    }
    query.maybeSingle = vi.fn(async () => result())
    query.then = (resolve: (value: unknown) => unknown) => Promise.resolve(result()).then(resolve)
    return query
  }
  return {
    tenantSelect: (company: string, table: string) => { const call: Call = { kind: 'select', company, table, filters: [] }; mocks.calls.push(call); return chain(call) },
    tenantUpdate: (company: string, table: string, values: unknown) => { const call: Call = { kind: 'update', company, table, values, filters: [] }; mocks.calls.push(call); return chain(call) },
  }
})

import { jobHeldForMissingPoa } from '@/lib/customers/heldForPoa'
import { unblockWorkWaitingForPoaSigningLink } from '@/lib/customers/poaSigningLinkUnblock'

const COMPANY = '00000000-0000-4000-8000-0000000000a1'
const CUSTOMER = '00000000-0000-4000-8000-0000000000c1'
const SITE = '00000000-0000-4000-8000-0000000000d1'
const CONTRACT = '00000000-0000-4000-8000-000000000101'
const OTHER_CONTRACT = '00000000-0000-4000-8000-000000000102'
const POA = '00000000-0000-4000-8000-000000000301'
const ACCEPTED_AT = '2026-12-19T12:00:00.000Z'
const BEFORE = '2026-12-18T09:00:00.000Z'
const AFTER = '2026-12-19T13:00:00.000Z'

const input = { companyId: COMPANY, customerId: CUSTOMER, siteId: SITE, contractId: CONTRACT, powerOfAttorneyId: POA, acceptedAt: ACCEPTED_AT }
const archivedPoa = { id: POA, customer_id: CUSTOMER, customer_site_id: SITE, site_id: SITE, status: 'signed', revoked_at: null, document_id: 'doc-1', source: 'ops_poa_signing_link' }
// The worker's stored outcome when the customer lacks both facility data and a fullmakt
// (automation.part-3, processSupplierSwitch): the facility intake stopped for the fullmakt.
const facilityAndPoa = {
  redirect: 'manual_facility_information_request', reason_code: 'facility_or_metering_point_missing', grid_owner_information_request_id: null,
  intake_state: 'needs_contract_or_poa', next_action: 'review_blocker',
  blockers: [{ code: 'valid_site_authorization_missing', message: 'x', source: 'authorization' }],
}
const poaOnly = { readiness: { issues: [{ code: 'power_of_attorney_missing', title: 'Fullmakt saknas' }] }, blockers: ['Fullmakt saknas'] }

function job(id: string, extra: Record<string, unknown> = {}) {
  return { id, job_type: 'start_supplier_switch', status: 'needs_review', result: poaOnly, payload: { contract_id: CONTRACT }, updated_at: BEFORE, created_at: BEFORE, ...extra }
}

beforeEach(() => {
  mocks.calls.length = 0
  mocks.rpc = vi.fn(async () => ({ data: { outcome: 'resolved', resolved_blocker_ids: ['blocker-1'] }, error: null }))
  mocks.results = {
    'select:powers_of_attorney': { data: archivedPoa, error: null },
    'select:customer_operation_jobs': { data: [], error: null },
    'select:grid_owner_information_requests': { data: [], error: null },
    'update:customer_operation_jobs': (call: Call) => ({ data: [{ id: call.filters.find(([m, c]) => m === 'eq' && c === 'id')?.[2] }], error: null }),
  }
})

describe('which held work waits only for a fullmakt', () => {
  it.each([
    ['readiness issues of the worker', poaOnly, true],
    ['a dispatch blocker list', { reason_code: 'valid_power_of_attorney_missing', blockers: [{ code: 'valid_power_of_attorney_missing' }] }, true],
    ['an authorization-scope gap', { blockers: [{ code: 'authorization_scope_missing' }] }, true],
    ['a fullmakt and an unverified grid owner', { readiness: { issues: [{ code: 'power_of_attorney_missing', title: 'Fullmakt saknas' }] }, blockers: ['Fullmakt saknas', 'verifierad nätägare'] }, false],
    ['a route blocker', { reason_code: 'route_profile_missing', blockers: [{ code: 'route_profile_missing' }] }, false],
    ['missing facility data where the intake stopped only for the fullmakt', facilityAndPoa, true],
    ['missing facility data where the intake waits for the grid owner', { ...facilityAndPoa, intake_state: 'facility_lookup_waiting_response', blockers: [] }, false],
    ['missing facility data where the contract also stopped the intake', { ...facilityAndPoa, blockers: [...facilityAndPoa.blockers, { code: 'contract_not_signed', source: 'contract' }] }, false],
    ['no blocker at all', {}, false],
  ])('%s', (_name, result, expected) => {
    expect(jobHeldForMissingPoa(result)).toBe(expected)
  })
})

describe('unblocking after the link fullmakt is archived', () => {
  it('requeues one supplier-switch job of this facility held only for a fullmakt before the acceptance, for this contract', async () => {
    mocks.results['select:customer_operation_jobs'] = { data: [
      job('job-poa'),
      job('job-unbound', { payload: {} }),
      job('job-after', { updated_at: AFTER }),
      job('job-other-contract', { payload: { contract_id: OTHER_CONTRACT } }),
      job('job-route', { result: { reason_code: 'route_profile_missing', blockers: [{ code: 'route_profile_missing' }] } }),
    ], error: null }
    const resumeCustomerIntake = vi.fn()

    const result = await unblockWorkWaitingForPoaSigningLink(input, { resumeCustomerIntake })

    expect(result.requeuedJobIds).toEqual(['job-poa'])
    expect(resumeCustomerIntake).not.toHaveBeenCalled()
    const updates = mocks.calls.filter((call) => call.kind === 'update')
    expect(updates).toHaveLength(1)
    for (const update of updates) {
      expect(update).toMatchObject({ company: COMPANY, table: 'customer_operation_jobs', values: expect.objectContaining({ status: 'queued', lock_token: null }) })
      // Compare-and-set within the link's customer and facility.
      expect(update.filters).toEqual(expect.arrayContaining([['eq', 'customer_id', CUSTOMER], ['eq', 'customer_site_id', SITE],
        ['eq', 'status', 'needs_review'], ['eq', 'updated_at', BEFORE]]))
    }
    const jobRead = mocks.calls.find((call) => call.table === 'customer_operation_jobs' && call.kind === 'select')!
    expect(jobRead.filters).toEqual(expect.arrayContaining([['eq', 'customer_id', CUSTOMER], ['eq', 'customer_site_id', SITE],
      ['in', 'job_type', ['start_supplier_switch', 'recheck_switch_readiness']]]))
    expect(mocks.calls.every((call) => call.company === COMPANY)).toBe(true)
  })

  it('requeues the job held for both facility data and the fullmakt, and leaves the lookup to that job', async () => {
    mocks.results['select:customer_operation_jobs'] = { data: [job('job-unbound', { payload: {} }), job('job-facility', { result: facilityAndPoa })], error: null }
    mocks.results['select:grid_owner_information_requests'] = { data: [{ id: 'gir-1', customer_contract_id: null, updated_at: BEFORE }], error: null }
    const resumeCustomerIntake = vi.fn()
    // The contract's own job before the unbound one; the worker asks the grid owner itself.
    expect(await unblockWorkWaitingForPoaSigningLink(input, { resumeCustomerIntake }))
      .toMatchObject({ requeuedJobIds: ['job-facility'], resumedFacilityRequestIds: [] })
    expect(resumeCustomerIntake).not.toHaveBeenCalled()
  })

  it('requeues nothing while a switch job of the same contract is queued; another contract’s job does not stop it', async () => {
    mocks.results['select:customer_operation_jobs'] = { data: [job('job-active', { status: 'queued', result: null }), job('job-poa')], error: null }
    expect((await unblockWorkWaitingForPoaSigningLink(input, { resumeCustomerIntake: vi.fn() })).requeuedJobIds).toEqual([])
    mocks.results['select:customer_operation_jobs'] = { data: [job('job-active', { status: 'queued', result: null, payload: { contract_id: OTHER_CONTRACT } }), job('job-poa')], error: null }
    expect((await unblockWorkWaitingForPoaSigningLink(input, { resumeCustomerIntake: vi.fn() })).requeuedJobIds).toEqual(['job-poa'])
  })

  it('a job another run moved in the meantime is not reported as requeued', async () => {
    mocks.results['select:customer_operation_jobs'] = { data: [job('job-poa')], error: null }
    mocks.results['update:customer_operation_jobs'] = { data: [], error: null }
    expect((await unblockWorkWaitingForPoaSigningLink(input, { resumeCustomerIntake: vi.fn() })).requeuedJobIds).toEqual([])
  })

  it('re-runs the scoped intake for a facility request held as blocked_missing_poa, with the link contract', async () => {
    mocks.results['select:grid_owner_information_requests'] = { data: [
      { id: 'gir-1', customer_contract_id: null, updated_at: BEFORE },
      { id: 'gir-after', customer_contract_id: null, updated_at: AFTER },
      { id: 'gir-other', customer_contract_id: OTHER_CONTRACT, updated_at: BEFORE },
    ], error: null }
    const resumeCustomerIntake = vi.fn()
    const result = await unblockWorkWaitingForPoaSigningLink(input, { resumeCustomerIntake })
    expect(result.resumedFacilityRequestIds).toEqual(['gir-1'])
    expect(resumeCustomerIntake).toHaveBeenCalledTimes(1)
    expect(resumeCustomerIntake).toHaveBeenCalledWith({ companyId: COMPANY, customerId: CUSTOMER, siteId: SITE, contractId: CONTRACT, actorUserId: null })
    const read = mocks.calls.find((call) => call.table === 'grid_owner_information_requests')!
    expect(read).toMatchObject({ company: COMPANY })
    expect(read.filters).toEqual(expect.arrayContaining([['eq', 'customer_id', CUSTOMER], ['eq', 'customer_site_id', SITE], ['eq', 'status', 'blocked_missing_poa']]))
  })

  it('does not re-run the intake when no request waits for a fullmakt from before the acceptance', async () => {
    mocks.results['select:grid_owner_information_requests'] = { data: [{ id: 'gir-after', customer_contract_id: null, updated_at: AFTER }], error: null }
    const resumeCustomerIntake = vi.fn()
    await unblockWorkWaitingForPoaSigningLink(input, { resumeCustomerIntake })
    expect(resumeCustomerIntake).not.toHaveBeenCalled()
  })

  it.each([
    ['not yet archived', { document_id: null }],
    ['revoked', { revoked_at: '2026-12-19T12:30:00Z' }],
    ['not signed', { status: 'pending_signature' }],
    ['bound to another facility', { customer_site_id: '00000000-0000-4000-8000-0000000000d2', site_id: null }],
    ['not a link fullmakt', { source: 'admin_upload' }],
  ])('does nothing while the fullmakt is %s', async (_name, change) => {
    mocks.results['select:powers_of_attorney'] = { data: { ...archivedPoa, ...change }, error: null }
    mocks.results['select:customer_operation_jobs'] = { data: [job('job-poa')], error: null }
    mocks.results['select:grid_owner_information_requests'] = { data: [{ id: 'gir-1', customer_contract_id: null, updated_at: BEFORE }], error: null }
    const resumeCustomerIntake = vi.fn()
    expect(await unblockWorkWaitingForPoaSigningLink(input, { resumeCustomerIntake })).toEqual({ requeuedJobIds: [], resumedFacilityRequestIds: [], resolvedBlockerIds: [] })
    expect(resumeCustomerIntake).not.toHaveBeenCalled()
    expect(mocks.rpc).not.toHaveBeenCalled()
    expect(mocks.calls.filter((call) => call.kind === 'update')).toEqual([])
  })

  it('reads the fullmakt only within the link company and customer and refuses an incomplete scope', async () => {
    mocks.results['select:powers_of_attorney'] = { data: null, error: null }
    expect(await unblockWorkWaitingForPoaSigningLink(input, { resumeCustomerIntake: vi.fn() })).toEqual({ requeuedJobIds: [], resumedFacilityRequestIds: [], resolvedBlockerIds: [] })
    expect(mocks.calls[0]).toMatchObject({ company: COMPANY, table: 'powers_of_attorney' })
    expect(mocks.calls[0].filters).toEqual(expect.arrayContaining([['eq', 'customer_id', CUSTOMER], ['eq', 'id', POA]]))
    await expect(unblockWorkWaitingForPoaSigningLink({ ...input, acceptedAt: 'x' }, { resumeCustomerIntake: vi.fn() })).rejects.toThrow('poa_signing_link_unblock_scope_invalid')
  })
})

describe('a fullmakt chosen to start on a later day (owner decision 2026-12-19)', () => {
  it('queues the held switch job for the start of the first valid Stockholm day and keeps facility requests held', async () => {
    mocks.results['select:powers_of_attorney'] = { data: { ...archivedPoa, valid_from: '2027-01-04' }, error: null }
    mocks.results['select:customer_operation_jobs'] = { data: [job('job-later')], error: null }
    mocks.results['select:grid_owner_information_requests'] = { data: [{ id: 'req-1', customer_contract_id: CONTRACT, updated_at: BEFORE, created_at: BEFORE }], error: null }
    const result = await unblockWorkWaitingForPoaSigningLink(input, undefined, new Date('2026-12-19T13:00:00Z'))
    expect(result).toEqual({ requeuedJobIds: ['job-later'], resumedFacilityRequestIds: [], resolvedBlockerIds: [] })
    // Blockers stay open until the first valid day.
    expect(mocks.rpc).not.toHaveBeenCalled()
    const update = mocks.calls.find((call) => call.kind === 'update' && call.table === 'customer_operation_jobs')
    // 2027-01-04 00:00 in Stockholm (CET) is 2027-01-03 23:00 UTC.
    expect(update?.values).toMatchObject({ status: 'queued', run_after: '2027-01-03T23:00:00.000Z' })
    expect(mocks.calls.some((call) => call.table === 'grid_owner_information_requests')).toBe(false)
    expect(mocks.calls.every((call) => call.company === COMPANY)).toBe(true)
  })

  it('a fullmakt valid from today unblocks at once', async () => {
    mocks.results['select:powers_of_attorney'] = { data: { ...archivedPoa, valid_from: '2026-12-19' }, error: null }
    mocks.results['select:customer_operation_jobs'] = { data: [job('job-now')], error: null }
    const result = await unblockWorkWaitingForPoaSigningLink(input, undefined, new Date('2026-12-19T13:00:00Z'))
    expect(result.requeuedJobIds).toEqual(['job-now'])
    const update = mocks.calls.find((call) => call.kind === 'update' && call.table === 'customer_operation_jobs')
    expect(Date.parse(String((update?.values as Record<string, unknown>).run_after))).toBeLessThanOrEqual(Date.now())
    // The requeued job asks the grid owner itself.
    expect(mocks.calls.some((call) => call.table === 'grid_owner_information_requests')).toBe(false)
    expect(result.resolvedBlockerIds).toEqual(['blocker-1'])
  })
})

describe('closing the blockers the fullmakt resolves (row 3v)', () => {
  it('calls the company-bound system command with the link scope and reports the closed blockers', async () => {
    const rpc = vi.fn(async () => ({ data: { outcome: 'resolved', resolved_blocker_ids: ['b-1', 'b-2'] }, error: null }))
    const result = await unblockWorkWaitingForPoaSigningLink(input, { resumeCustomerIntake: vi.fn(), rpc })
    expect(result.resolvedBlockerIds).toEqual(['b-1', 'b-2'])
    expect(rpc).toHaveBeenCalledTimes(1)
    expect(rpc).toHaveBeenCalledWith('gridex_resolve_poa_signing_link_blockers_v1', {
      p_company_id: COMPANY, p_customer_id: CUSTOMER, p_site_id: SITE, p_contract_id: CONTRACT, p_power_of_attorney_id: POA,
      p_request_id: `poa-signing-link-unblock:${POA}`,
    })
  })

  it('a refused command fails the unblock so the scheduled follow-up retries it', async () => {
    const rpc = vi.fn(async () => ({ data: null, error: { message: 'poa_not_found' } }))
    await expect(unblockWorkWaitingForPoaSigningLink(input, { resumeCustomerIntake: vi.fn(), rpc })).rejects.toThrow('poa_not_found')
  })

  it('another company calling with its own scope never sends the first company to the command', async () => {
    const OTHER_COMPANY = '00000000-0000-4000-8000-0000000000a2'
    const rpc = vi.fn(async () => ({ data: { outcome: 'resolved', resolved_blocker_ids: [] }, error: null }))
    await unblockWorkWaitingForPoaSigningLink({ ...input, companyId: OTHER_COMPANY }, { resumeCustomerIntake: vi.fn(), rpc })
    expect(rpc).toHaveBeenCalledWith('gridex_resolve_poa_signing_link_blockers_v1', expect.objectContaining({ p_company_id: OTHER_COMPANY }))
    expect(mocks.calls.every((call) => call.company === OTHER_COMPANY)).toBe(true)
  })
})

describe('grid-owner follow-ups that waited for a fullmakt', () => {
  it('are started for the link’s company, customer and facility, but not before the first valid day', async () => {
    const startFollowups = vi.fn(async () => ['request-1'])
    const deps = { resumeCustomerIntake: vi.fn(), startFollowups }
    await unblockWorkWaitingForPoaSigningLink(input, deps, new Date('2026-12-19T13:00:00Z'))
    expect(startFollowups).toHaveBeenCalledExactlyOnceWith({ companyId: COMPANY, customerId: CUSTOMER, siteId: SITE, actorUserId: null })
    mocks.results['select:powers_of_attorney'] = { data: { ...archivedPoa, valid_from: '2027-01-04' }, error: null }
    await unblockWorkWaitingForPoaSigningLink(input, deps, new Date('2026-12-19T13:00:00Z'))
    expect(startFollowups).toHaveBeenCalledTimes(1)
  })
})
