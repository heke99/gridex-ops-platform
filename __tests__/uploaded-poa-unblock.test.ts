// Plan §11, owner decision 3 (2026-12-20): a signed fullmakt uploaded on the customer card
// restarts switch work held for a missing fullmakt, bound to the upload's company, customer
// and facility (and the fullmakt's contract). Calls unblockWorkWaitingForUploadedPoa with a
// company-filtered table double: two companies, synthetic ids. Checked: which held jobs
// count (also a job the facility intake stopped for the fullmakt), one requeue per facility,
// none while a switch job is queued/running, idempotency, contract binding, the blocked
// facility request resumed once through resumeCustomerIntake, a later first valid day, and
// every refusal of the fullmakt (not signed, other facility, scope, ended, not an upload,
// no active document). Company B rows are never read or written for company A.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
type Filter = [string, string, unknown]
const db = vi.hoisted(() => ({ tables: {} as Record<string, Row[]>, updates: [] as Array<{ company: string; table: string; id: unknown }> }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: () => { throw new Error('unscoped read') }, rpc: vi.fn() } }))
vi.mock('@/lib/supabase/tenantQuery', () => {
  const matches = (row: Row, filters: Filter[]) => filters.every(([op, key, value]) => op === 'eq'
    ? row[key] === value
    : op === 'in' ? (value as unknown[]).includes(row[key]) : (row[key] ?? null) === value)
  const build = (company: string, table: string, update?: Row) => {
    const filters: Filter[] = [['eq', 'company_id', company]]
    let one = false
    const run = () => {
      const rows = (db.tables[table] ?? []).filter((row) => matches(row, filters))
      if (update) {
        for (const row of rows) { Object.assign(row, update); db.updates.push({ company, table, id: row.id }) }
        return { data: rows.map((row) => ({ id: row.id })), error: null }
      }
      return { data: one ? rows[0] ?? null : rows, error: null }
    }
    const query: Record<string, unknown> = {
      select: () => query, order: () => query, limit: () => query,
      eq: (key: string, value: unknown) => { filters.push(['eq', key, value]); return query },
      is: (key: string, value: unknown) => { filters.push(['is', key, value]); return query },
      in: (key: string, value: unknown[]) => { filters.push(['in', key, value]); return query },
      maybeSingle: async () => { one = true; return run() },
      then: (resolve: (value: unknown) => unknown) => Promise.resolve(run()).then(resolve),
    }
    return query
  }
  return {
    tenantSelect: (company: string, table: string) => build(company, table),
    tenantUpdate: (company: string, table: string, values: Row) => build(company, table, values),
  }
})

import { jobHeldForMissingPoa, jobHeldForPoaBeforeFacilityLookup } from '@/lib/customers/heldForPoa'
import { runUploadedPoaStartsForCompany, unblockWorkWaitingForUploadedPoa, type UploadedPoaUnblockDeps } from '@/lib/customers/uploadedPoaUnblock'

const A = '00000000-0000-4000-8000-0000000000a1'
const B = '00000000-0000-4000-8000-0000000000b1'
const CUSTOMER = '00000000-0000-4000-8000-0000000000c1'
const CUSTOMER_B = '00000000-0000-4000-8000-0000000000c2'
const SITE = '00000000-0000-4000-8000-0000000000d1'
const OTHER_SITE = '00000000-0000-4000-8000-0000000000d2'
const SITE_B = '00000000-0000-4000-8000-0000000000d3'
const CONTRACT = '00000000-0000-4000-8000-000000000101'
const OTHER_CONTRACT = '00000000-0000-4000-8000-000000000102'
const POA = '00000000-0000-4000-8000-000000000301'
const DOC = '00000000-0000-4000-8000-000000000401'
const STAFF = '00000000-0000-4000-8000-000000000501'
const UPLOADED_AT = '2026-12-20T12:00:00.000Z'
const BEFORE = '2026-12-19T09:00:00.000Z'
const AFTER = '2026-12-20T13:00:00.000Z'
const NOW = new Date('2026-12-20T12:00:05.000Z')

const poaOnly = { readiness: { issues: [{ code: 'power_of_attorney_missing', title: 'Fullmakt saknas' }] }, blockers: ['Fullmakt saknas'] }
const intakePoa = {
  redirect: 'manual_facility_information_request', reason_code: 'facility_or_metering_point_missing', intake_state: 'needs_contract_or_poa',
  blockers: [{ code: 'valid_site_authorization_missing', message: 'x', source: 'authorization' }],
}

const input = { companyId: A, customerId: CUSTOMER, siteId: SITE, powerOfAttorneyId: POA, authorizationDocumentId: DOC, uploadedAt: UPLOADED_AT, actorUserId: STAFF }

function poa(extra: Row = {}): Row {
  return {
    id: POA, company_id: A, customer_id: CUSTOMER, customer_site_id: null, site_id: SITE, customer_contract_id: CONTRACT, contract_id: null,
    status: 'signed', revoked_at: null, method: 'pdf_upload', scope: 'supplier_switch',
    scope_summary: { scopes: ['supplier_switch', 'facility_information_lookup'], supplier_switch: true, facility_information_lookup: true },
    signed_scope_snapshot: ['supplier_switch', 'facility_information_lookup'], valid_from: '2026-12-01', valid_to: null, valid_until: null, expires_at: null,
    ...extra,
  }
}
function job(id: string, extra: Row = {}): Row {
  return { id, company_id: A, customer_id: CUSTOMER, customer_site_id: SITE, job_type: 'start_supplier_switch', status: 'needs_review',
    result: poaOnly, payload: { contract_id: CONTRACT }, updated_at: BEFORE, created_at: BEFORE, ...extra }
}

let resumeCustomerIntake: ReturnType<typeof vi.fn<UploadedPoaUnblockDeps['resumeCustomerIntake']>>
beforeEach(() => {
  db.updates.length = 0
  resumeCustomerIntake = vi.fn<UploadedPoaUnblockDeps['resumeCustomerIntake']>(async () => ({}))
  db.tables = {
    powers_of_attorney: [poa(), { ...poa(), id: '00000000-0000-4000-8000-000000000302', company_id: B, customer_id: CUSTOMER_B, site_id: SITE_B }],
    customer_authorization_documents: [
      { id: DOC, company_id: A, customer_id: CUSTOMER, site_id: SITE, power_of_attorney_id: POA, document_type: 'power_of_attorney', status: 'active' },
    ],
    customer_operation_jobs: [],
    grid_owner_information_requests: [],
  }
})

const run = (overrides: Partial<typeof input> = {}) => unblockWorkWaitingForUploadedPoa({ ...input, ...overrides }, { resumeCustomerIntake }, NOW)

describe('which held switch jobs the uploaded fullmakt unblocks', () => {
  it.each([
    ['readiness held only for the fullmakt', poaOnly, true],
    ['facility intake stopped only for the fullmakt', intakePoa, true],
    ['facility intake stopped for a missing authorization document', { ...intakePoa, blockers: [{ code: 'authorization_document_missing_for_site', source: 'authorization' }] }, true],
    ['facility intake stopped for the contract', { ...intakePoa, blockers: [{ code: 'contract_not_signed', source: 'contract' }] }, false],
    ['facility intake waiting for the grid owner', { ...intakePoa, intake_state: 'facility_lookup_waiting_response', blockers: [] }, false],
    ['fullmakt and unverified grid owner', { ...poaOnly, blockers: ['Fullmakt saknas', 'verifierad nätägare'] }, false],
    ['nothing named', {}, false],
  ])('%s', (_name, result, expected) => {
    expect(jobHeldForMissingPoa(result)).toBe(expected)
  })

  it('the facility-intake predicate needs the intake redirect', () => {
    expect(jobHeldForPoaBeforeFacilityLookup({ ...intakePoa, redirect: null })).toBe(false)
  })
})

describe('unblockWorkWaitingForUploadedPoa', () => {
  it('requeues one held job of this facility and contract; a second call does nothing (idempotent)', async () => {
    db.tables.customer_operation_jobs = [
      job('job-intake', { result: intakePoa, created_at: '2026-12-19T10:00:00.000Z' }),
      job('job-poa'),
      job('job-after', { updated_at: AFTER }),
      job('job-other-contract', { payload: { contract_id: OTHER_CONTRACT } }),
      job('job-other-site', { customer_site_id: OTHER_SITE }),
      job('job-company-b', { company_id: B, customer_id: CUSTOMER_B, customer_site_id: SITE }),
    ]
    const first = await run()
    expect(first).toMatchObject({ status: 'done', contractId: CONTRACT, requeuedJobIds: ['job-intake'], resumedFacilityRequestIds: [], waitsUntil: null })
    expect(db.tables.customer_operation_jobs.find((row) => row.id === 'job-intake')).toMatchObject({ status: 'queued', run_after: NOW.toISOString(), lock_token: null })
    expect(db.tables.customer_operation_jobs.find((row) => row.id === 'job-poa')).toMatchObject({ status: 'needs_review' })
    expect(db.tables.customer_operation_jobs.find((row) => row.id === 'job-company-b')).toMatchObject({ status: 'needs_review' })
    expect(db.updates.every((update) => update.company === A)).toBe(true)
    expect(resumeCustomerIntake).not.toHaveBeenCalled()

    // The requeued job is now queued: nothing else is requeued and no lookup is started.
    const second = await run()
    expect(second).toMatchObject({ status: 'done', requeuedJobIds: [], resumedFacilityRequestIds: [] })
    expect(db.updates).toHaveLength(1)
    expect(resumeCustomerIntake).not.toHaveBeenCalled()
  })

  it('requeues nothing while a switch job of the facility is queued or running', async () => {
    db.tables.customer_operation_jobs = [job('job-running', { status: 'running', result: null }), job('job-poa')]
    db.tables.grid_owner_information_requests = [{ id: 'req-1', company_id: A, customer_id: CUSTOMER, customer_site_id: SITE, status: 'blocked_missing_poa', customer_contract_id: CONTRACT, updated_at: BEFORE }]
    expect(await run()).toMatchObject({ requeuedJobIds: [], resumedFacilityRequestIds: [] })
    expect(db.updates).toEqual([])
    expect(resumeCustomerIntake).not.toHaveBeenCalled()
  })

  it('without a held job, resumes the facility request blocked for the fullmakt once, in the fullmakt contract', async () => {
    db.tables.grid_owner_information_requests = [
      { id: 'req-1', company_id: A, customer_id: CUSTOMER, customer_site_id: SITE, status: 'blocked_missing_poa', customer_contract_id: null, updated_at: BEFORE },
      { id: 'req-other-contract', company_id: A, customer_id: CUSTOMER, customer_site_id: SITE, status: 'blocked_missing_poa', customer_contract_id: OTHER_CONTRACT, updated_at: BEFORE },
      { id: 'req-open', company_id: A, customer_id: CUSTOMER, customer_site_id: SITE, status: 'waiting_manual_response', customer_contract_id: null, updated_at: BEFORE },
      { id: 'req-b', company_id: B, customer_id: CUSTOMER_B, customer_site_id: SITE, status: 'blocked_missing_poa', customer_contract_id: null, updated_at: BEFORE },
    ]
    const result = await run()
    expect(result).toMatchObject({ requeuedJobIds: [], resumedFacilityRequestIds: ['req-1'] })
    expect(resumeCustomerIntake).toHaveBeenCalledTimes(1)
    expect(resumeCustomerIntake).toHaveBeenCalledWith({ companyId: A, customerId: CUSTOMER, siteId: SITE, contractId: CONTRACT, actorUserId: STAFF })
  })

  it('a fullmakt without a contract unblocks only unbound jobs', async () => {
    db.tables.powers_of_attorney[0] = poa({ customer_contract_id: null })
    db.tables.customer_operation_jobs = [job('job-bound'), job('job-unbound', { payload: {} })]
    expect(await run()).toMatchObject({ contractId: null, requeuedJobIds: ['job-unbound'] })
  })

  it('a fullmakt that starts later queues the job for that Stockholm day and resumes nothing early', async () => {
    db.tables.powers_of_attorney[0] = poa({ valid_from: '2026-12-28' })
    db.tables.customer_operation_jobs = [job('job-poa')]
    db.tables.grid_owner_information_requests = [{ id: 'req-1', company_id: A, customer_id: CUSTOMER, customer_site_id: SITE, status: 'blocked_missing_poa', customer_contract_id: null, updated_at: BEFORE }]
    const result = await run()
    expect(result).toMatchObject({ requeuedJobIds: ['job-poa'], resumedFacilityRequestIds: [], waitsUntil: '2026-12-27T23:00:00.000Z' })
    expect(db.tables.customer_operation_jobs[0]).toMatchObject({ status: 'queued', run_after: '2026-12-27T23:00:00.000Z' })
    expect(resumeCustomerIntake).not.toHaveBeenCalled()
  })

  it.each([
    ['not signed', { status: 'sent' }, 'poa_not_signed'],
    ['revoked', { revoked_at: '2026-12-20T10:00:00Z' }, 'poa_not_signed'],
    ['another facility', { site_id: OTHER_SITE }, 'poa_not_bound_to_site'],
    ['customer-wide (no facility)', { site_id: null }, 'poa_not_bound_to_site'],
    ['neither the switch nor facility information', { signed_scope_snapshot: ['unknown_purpose'], scope_summary: { scopes: ['unknown_purpose'] } }, 'poa_scope_not_covering'],
    ['validity ended', { valid_to: '2026-12-19' }, 'poa_validity_ended'],
    ['not a card upload', { method: 'ops_poa_signing_link' }, 'poa_not_card_upload'],
    ['conflicting contract links', { contract_id: OTHER_CONTRACT }, 'poa_contract_link_conflict'],
  ])('refuses a fullmakt that is %s', async (_name, extra, reason) => {
    db.tables.powers_of_attorney[0] = poa(extra)
    db.tables.customer_operation_jobs = [job('job-poa')]
    expect(await run()).toEqual({ status: 'not_usable', reason })
    expect(db.updates).toEqual([])
  })

  it('refuses without an active authorization document of the same fullmakt and facility', async () => {
    db.tables.customer_operation_jobs = [job('job-poa')]
    db.tables.customer_authorization_documents[0].status = 'uploaded'
    expect(await run()).toEqual({ status: 'not_usable', reason: 'authorization_document_not_active' })
    db.tables.customer_authorization_documents[0].status = 'active'
    db.tables.customer_authorization_documents[0].site_id = OTHER_SITE
    expect(await run()).toEqual({ status: 'not_usable', reason: 'authorization_document_not_active' })
    expect(db.updates).toEqual([])
  })

  it('is company-bound: company B cannot use company A’s fullmakt or touch its jobs', async () => {
    db.tables.customer_operation_jobs = [job('job-poa')]
    expect(await run({ companyId: B })).toEqual({ status: 'not_usable', reason: 'poa_not_found' })
    expect(await run({ companyId: B, customerId: CUSTOMER_B, siteId: SITE_B })).toEqual({ status: 'not_usable', reason: 'poa_not_found' })
    expect(db.updates).toEqual([])
    await expect(run({ uploadedAt: 'x' })).rejects.toThrow('uploaded_poa_unblock_scope_invalid')
  })
})

const blockedRequest = (id: string, extra: Row = {}): Row => ({ id, company_id: A, customer_id: CUSTOMER, customer_site_id: SITE,
  status: 'blocked_missing_poa', customer_contract_id: null, updated_at: BEFORE, created_at: BEFORE, ...extra })

describe('each purpose of the fullmakt is evaluated separately', () => {
  const informationOnly = { signed_scope_snapshot: ['facility_information_lookup'],
    scope_summary: { scopes: ['facility_information_lookup'], supplier_switch: false, facility_information_lookup: true } }

  it('a fullmakt for facility information only resumes the held request and leaves the switch job held', async () => {
    db.tables.powers_of_attorney[0] = poa(informationOnly)
    db.tables.customer_operation_jobs = [job('job-poa')]
    db.tables.grid_owner_information_requests = [blockedRequest('req-1')]
    expect(await run()).toMatchObject({ status: 'done', coversSupplierSwitch: false, requeuedJobIds: [], resumedFacilityRequestIds: ['req-1'] })
    expect(db.tables.customer_operation_jobs[0].status).toBe('needs_review')
    expect(resumeCustomerIntake).toHaveBeenCalledExactlyOnceWith({ companyId: A, customerId: CUSTOMER, siteId: SITE, contractId: CONTRACT, actorUserId: STAFF })
  })

  it('it also starts the facility request of a job the intake stopped for the fullmakt, once', async () => {
    db.tables.powers_of_attorney[0] = poa({ ...informationOnly, customer_contract_id: null })
    db.tables.customer_operation_jobs = [job('job-intake', { result: intakePoa })]
    expect(await run()).toMatchObject({ requeuedJobIds: [], facilityLookupJobIds: ['job-intake'] })
    expect(resumeCustomerIntake).toHaveBeenCalledExactlyOnceWith({ companyId: A, customerId: CUSTOMER, siteId: SITE, contractId: CONTRACT, actorUserId: STAFF })
    expect(db.tables.customer_operation_jobs[0].status).toBe('needs_review')
    expect(await run()).toMatchObject({ facilityLookupJobIds: [] })
    expect(resumeCustomerIntake).toHaveBeenCalledTimes(1)
  })

  it('a fullmakt for another contract gives facility information for the held request, not the switch', async () => {
    db.tables.customer_operation_jobs = [job('job-other', { payload: { contract_id: OTHER_CONTRACT } })]
    db.tables.grid_owner_information_requests = [blockedRequest('req-other', { customer_contract_id: OTHER_CONTRACT })]
    expect(await run()).toMatchObject({ requeuedJobIds: [], resumedFacilityRequestIds: ['req-other'] })
    expect(resumeCustomerIntake).toHaveBeenCalledWith(expect.objectContaining({ contractId: OTHER_CONTRACT }))
  })
})

describe('a fullmakt that starts later, with only a held facility request', () => {
  const START = '2026-12-28'
  const onStartDay = new Date('2026-12-28T06:23:00.000Z')
  const starts = (companyId = A, now = onStartDay) => runUploadedPoaStartsForCompany({ companyId, now },
    (input, _deps, at) => unblockWorkWaitingForUploadedPoa(input, { resumeCustomerIntake }, at))
  beforeEach(() => {
    db.tables.powers_of_attorney[0] = poa({ valid_from: START, created_at: UPLOADED_AT })
    db.tables.grid_owner_information_requests = [blockedRequest('req-1')]
  })

  it('is reported as scheduled at the upload and resumed on the first valid day, once', async () => {
    expect(await run()).toMatchObject({ facilityWorkScheduled: true, resumedFacilityRequestIds: [], waitsUntil: '2026-12-27T23:00:00.000Z' })
    expect((await starts(A, new Date('2026-12-27T12:00:00Z'))).checked).toBe(0)
    expect(resumeCustomerIntake).not.toHaveBeenCalled()

    // The request was looked at again (still held) between the upload and the first valid day.
    db.tables.grid_owner_information_requests[0].updated_at = '2026-12-23T10:00:00.000Z'
    expect(await starts()).toMatchObject({ ok: true, checked: 1, outcomes: [{ powerOfAttorneyId: POA, status: 'done' }] })
    expect(resumeCustomerIntake).toHaveBeenCalledExactlyOnceWith({ companyId: A, customerId: CUSTOMER, siteId: SITE, contractId: CONTRACT, actorUserId: null })

    // The resumed request moved on that day: the next hourly run does nothing.
    db.tables.grid_owner_information_requests[0].updated_at = onStartDay.toISOString()
    await starts()
    expect(resumeCustomerIntake).toHaveBeenCalledTimes(1)
  })

  it('never handles another company’s fullmakt, a revoked one, or one that was valid at the upload', async () => {
    expect((await starts(B)).checked).toBe(0)
    db.tables.powers_of_attorney[0].revoked_at = '2026-12-24T00:00:00Z'
    expect((await starts()).checked).toBe(0)
    Object.assign(db.tables.powers_of_attorney[0], { revoked_at: null, created_at: '2026-12-28T05:00:00.000Z' })
    expect((await starts()).checked).toBe(0)
    expect(resumeCustomerIntake).not.toHaveBeenCalled()
  })

  it('one failing fullmakt is reported and does not stop the run', async () => {
    resumeCustomerIntake.mockRejectedValueOnce(new Error('synthetic'))
    vi.spyOn(console, 'error').mockImplementationOnce(() => undefined)
    expect(await starts()).toMatchObject({ ok: false, outcomes: [{ powerOfAttorneyId: POA, status: 'failed' }] })
  })
})

describe('grid-owner follow-ups that waited for a fullmakt', () => {
  const start = (overrides: Row = {}) => {
    db.tables.powers_of_attorney[0] = poa(overrides)
    const startFollowups = vi.fn(async () => ['request-1'])
    return { startFollowups, result: unblockWorkWaitingForUploadedPoa(input, { resumeCustomerIntake, startFollowups }, NOW) }
  }

  it('are started for exactly this company, customer and facility, also when a job is requeued', async () => {
    db.tables.customer_operation_jobs = [job('job-poa')]
    const { startFollowups, result } = start()
    expect(await result).toMatchObject({ requeuedJobIds: ['job-poa'], followupRequestIds: ['request-1'] })
    expect(startFollowups).toHaveBeenCalledExactlyOnceWith({ companyId: A, customerId: CUSTOMER, siteId: SITE, actorUserId: STAFF })
  })

  it('are not started before the first valid day', async () => {
    const { startFollowups, result } = start({ valid_from: '2026-12-28' })
    expect(await result).toMatchObject({ followupRequestIds: [] })
    expect(startFollowups).not.toHaveBeenCalled()
  })
})
