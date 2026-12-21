// Owner decision 2026-12-20 (migration 20261222812000): after a confirmed overwrite resets a
// grid-owner verification, the grid owner is asked once through the existing facility lookup
// (ensureGridOwnerInformationRequest, request_type facility_lookup) only when the site has a
// bound grid owner and a valid fullmakt; otherwise the database follow-up is the operator
// task. Checked by calling the code: requestGridOwnerReverification (gates, exact
// company/site-bound arguments, one request, link to the follow-up, never throws), the
// write-back wrapper (asks once per reset, not on a kept value or a repeat), the staff notice
// and the confirm-page check. Two companies, synthetic ids; the SQL is proved in
// contract-facility-overwrite-resets-verification-sql.test.ts.
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: () => { throw Error('unexpected') }, rpc: vi.fn() } }))
vi.mock('@/lib/supabase/tenantQuery', () => ({
  tenantSelect: () => { throw Error('unexpected tenantSelect') },
  tenantUpdate: () => { throw Error('unexpected tenantUpdate') },
}))
vi.mock('@/lib/customer-sites/addressIntake', () => ({ applyCustomerSiteAddressCandidate: vi.fn() }))
vi.mock('@/lib/energy/gridOwnerRequests', () => ({ ensureGridOwnerInformationRequest: vi.fn() }))
vi.mock('@/lib/customer-operations/requestMissingFacilityInformationCore', () => ({ findValidPowerOfAttorney: vi.fn() }))

import { requestGridOwnerReverification } from '@/lib/customer-contracts/contractFacilityReverification'
import {
  contractFacilityWriteBackNotice,
  readGridOwnerConfirmedConflictFields,
  registerContractSendFacility,
} from '@/lib/customer-contracts/contractFacilityWriteBack'

const A = 'company-a'
const B = 'company-b'
const siteA = 'site-a'
const followupA = 'followup-a'

type Site = Record<string, unknown>
const sites: Record<string, Site> = {
  [`${A}:${siteA}`]: { id: siteA, customer_id: 'cust-a', grid_owner_id: 'owner-a', grid_area_code: 'STH', price_area_code: 'SE3' },
  [`${B}:site-b`]: { id: 'site-b', customer_id: 'cust-b', grid_owner_id: null, grid_area_code: 'MMO', price_area_code: 'SE4' },
}

function deps(overrides: { poa?: Record<string, unknown> | null; ensure?: ReturnType<typeof vi.fn> } = {}) {
  const readSite = vi.fn(async (input: { companyId: string; customerId: string; siteId: string }) => {
    const row = sites[`${input.companyId}:${input.siteId}`]
    return row && row.customer_id === input.customerId ? row : null
  })
  const findPoa = vi.fn(async () => (overrides.poa === undefined ? { id: 'poa-a' } : overrides.poa))
  const ensureRequest = overrides.ensure ?? vi.fn(async () => ({ requestId: 'request-a', status: 'ready_to_send', channel: 'ediel', nextStep: '', warnings: [] }))
  const linkFollowup = vi.fn(async () => undefined)
  return { readSite, findPoa, ensureRequest, linkFollowup }
}

const input = { companyId: A, customerId: 'cust-a', siteId: siteA, actorUserId: 'staff-a', followupIssueId: followupA }

describe('requestGridOwnerReverification', () => {
  it('asks the grid owner once through the facility lookup with company- and site-bound values, and links the follow-up', async () => {
    const d = deps()
    const outcome = await requestGridOwnerReverification(input, d as never)
    expect(outcome).toEqual({ status: 'requested', requestId: 'request-a', requestStatus: 'ready_to_send', channel: 'ediel', followupIssueId: followupA })
    expect(d.findPoa).toHaveBeenCalledWith({ companyId: A, customerId: 'cust-a', siteId: siteA, requiredScope: 'facility_information_lookup' })
    expect(d.ensureRequest).toHaveBeenCalledTimes(1)
    expect(d.ensureRequest).toHaveBeenCalledWith({
      companyId: A, customerId: 'cust-a', customerSiteId: siteA, gridOwnerId: 'owner-a', gridAreaCode: 'STH',
      priceArea: 'SE3', createdBy: 'staff-a', requestType: 'facility_lookup',
    })
    expect(d.linkFollowup).toHaveBeenCalledTimes(1)
    expect(d.linkFollowup).toHaveBeenCalledWith({ companyId: A, issueId: followupA, requestId: 'request-a', requestStatus: 'ready_to_send', actorUserId: 'staff-a' })
  })

  it('without a valid fullmakt nothing is sent: the follow-up is the operator task', async () => {
    const d = deps({ poa: null })
    expect(await requestGridOwnerReverification(input, d as never))
      .toEqual({ status: 'operator_task', reason: 'no_valid_power_of_attorney', followupIssueId: followupA })
    expect(d.ensureRequest).not.toHaveBeenCalled()
    expect(d.linkFollowup).not.toHaveBeenCalled()
  })

  it('without a bound grid owner (or for a site of another company) no fullmakt is looked up and nothing is sent', async () => {
    const d = deps()
    expect(await requestGridOwnerReverification({ ...input, companyId: B, customerId: 'cust-b', siteId: 'site-b' }, d as never))
      .toMatchObject({ status: 'operator_task', reason: 'grid_owner_not_bound' })
    // Company B cannot reach company A's site.
    expect(await requestGridOwnerReverification({ ...input, companyId: B }, d as never))
      .toMatchObject({ status: 'operator_task', reason: 'grid_owner_not_bound' })
    expect(d.findPoa).not.toHaveBeenCalled()
    expect(d.ensureRequest).not.toHaveBeenCalled()
  })

  it('an open manual request is not duplicated; a failure never throws', async () => {
    const manual = deps({ ensure: vi.fn(async () => ({ requestId: null, status: 'skipped', channel: 'manual', nextStep: '', warnings: ['manual_request_in_progress'] })) })
    expect(await requestGridOwnerReverification(input, manual as never))
      .toEqual({ status: 'operator_task', reason: 'manual_request_open', followupIssueId: followupA })
    expect(manual.linkFollowup).not.toHaveBeenCalled()

    const failing = deps({ ensure: vi.fn(async () => { throw Error('db down') }) })
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(await requestGridOwnerReverification(input, failing as never))
      .toEqual({ status: 'operator_task', reason: 'request_failed', followupIssueId: followupA })
    error.mockRestore()
  })
})

describe('registerContractSendFacility asks the grid owner once per reset', () => {
  const base = { companyId: A, customerId: 'cust-a', contractId: 'contract-a', actorUserId: 'staff-a', facility: null, values: { facility_id: 'X' }, confirmIssueId: 'issue-a' }
  let reverify: ReturnType<typeof vi.fn>
  beforeEach(() => {
    reverify = vi.fn(async () => ({ status: 'requested', requestId: 'request-a', requestStatus: 'ready_to_send', channel: 'ediel', followupIssueId: followupA }))
  })
  const rpcReturning = (data: Record<string, unknown>) => vi.fn(async () => ({ data: { ok: true, site_id: siteA, changed: [], conflicts: [], refused: [], ...data }, error: null }))

  it('a reset triggers one request; repeating the same values (no reset) does not ask again', async () => {
    const reset = await registerContractSendFacility(base, {
      rpc: rpcReturning({ changed: [{ field: 'facility_id', target: 'site', from: 'A', to: 'X', reason: 'confirmed overwrite of verified value' }],
        verification: { site: 'reset', metering_point: 'reset', followup_issue_id: followupA, note: 'verification reset, awaiting grid owner confirmation' } }),
      reverify: reverify as never,
    })
    expect(reverify).toHaveBeenCalledTimes(1)
    expect(reverify).toHaveBeenCalledWith({ companyId: A, customerId: 'cust-a', siteId: siteA, actorUserId: 'staff-a', followupIssueId: followupA })
    expect(reset).toMatchObject({ status: 'done', verification: { site: 'reset', meteringPoint: 'reset', followupIssueId: followupA }, reverification: { status: 'requested' } })
    expect(contractFacilityWriteBackNotice(reset)).toContain('En begäran till nätägaren om att bekräfta uppgifterna är skapad.')

    const repeat = await registerContractSendFacility(base, { rpc: rpcReturning({ verification: null }), reverify: reverify as never })
    expect(reverify).toHaveBeenCalledTimes(1)
    expect(repeat).toMatchObject({ status: 'done', verification: null, reverification: null })
  })

  it('a kept value asks nobody and says it stays verified; an operator task is named when no request was made', async () => {
    const kept = await registerContractSendFacility(base, {
      rpc: rpcReturning({ verification: { site: 'kept', metering_point: null, followup_issue_id: null } }),
      reverify: reverify as never,
    })
    expect(reverify).not.toHaveBeenCalled()
    expect(contractFacilityWriteBackNotice(kept)).toContain('förblir verifierade')

    reverify.mockResolvedValueOnce({ status: 'operator_task', reason: 'no_valid_power_of_attorney', followupIssueId: followupA })
    const task = await registerContractSendFacility(base, {
      rpc: rpcReturning({ verification: { site: null, metering_point: 'reset', followup_issue_id: followupA } }),
      reverify: reverify as never,
    })
    expect(contractFacilityWriteBackNotice(task)).toContain('En uppgift att be nätägaren bekräfta uppgifterna finns bland anläggningens ärenden.')
  })
})

describe('readGridOwnerConfirmedConflictFields (confirm page)', () => {
  it('checks only grid-owner verified rows, company- and site-bound', async () => {
    const rpc = vi.fn(async (_fn: string, args: Record<string, unknown>) => ({ data: args.p_field === 'grid_area_code', error: null }))
    const fields = await readGridOwnerConfirmedConflictFields({
      companyId: A,
      siteId: siteA,
      conflicts: [
        { field: 'facility_id', stored: 'A', entered: 'X', protections: ['grid_owner_verified'] },
        { field: 'grid_area_code', stored: 'STH', entered: 'MMO', protections: ['grid_owner_verified', 'contract_signed'] },
        { field: 'price_area_code', stored: 'SE3', entered: 'SE4', protections: ['contract_signed'] },
      ],
    }, { rpc })
    expect([...fields]).toEqual(['grid_area_code'])
    expect(rpc).toHaveBeenCalledTimes(2)
    expect(rpc).toHaveBeenCalledWith('gridex_contract_facility_value_grid_owner_confirmed_v1', { p_company_id: A, p_site_id: siteA, p_field: 'facility_id', p_value: 'X' })
    expect(await readGridOwnerConfirmedConflictFields({ companyId: A, siteId: null, conflicts: [] }, { rpc })).toEqual(new Set())
  })
})
