// r4456: NY.45. No transport, stop preparation before route selection.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  rows: {} as Record<string, Record<string, unknown>[]>,
  rpc: vi.fn(), review: vi.fn(), command: vi.fn(), origin: vi.fn(), sharing: vi.fn(),
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    rpc: state.rpc,
    from(table: string) {
      let rows = state.rows[table]
      const chain = {
        select: () => chain,
        eq(k: string, v: unknown) { rows = rows.filter(r => r[k] === v); return chain },
        neq(k: string, v: unknown) { rows = rows.filter(r => r[k] !== v); return chain },
        in(k: string, vs: unknown[]) { rows = rows.filter(r => vs.includes(r[k])); return chain },
        not(k: string, _op: string, v: unknown) { rows = rows.filter(r => r[k] !== v); return chain },
        then(done: (result: unknown) => void) { done({ data: rows, error: null }) },
      }
      return chain
    },
  },
}))
vi.mock('@/lib/ediel/services/authorization', () => ({ assertEdielTenantActor: vi.fn() }))
vi.mock('@/lib/ediel/services/commands', () => ({ resolveEdielServicePermissionCommand: state.command }))
vi.mock('@/lib/ediel/services/permissionOrigin', () => ({ readServicePermissionOrigin: state.origin }))
vi.mock('@/lib/ediel/energySharing/serviceRequest', () => ({ reviewEnergySharingRequest: state.sharing }))
vi.mock('@/lib/ediel/operations/missingNetworkStart', () => ({ reviewMissingNetworkStart: state.review }))
vi.mock('@/lib/ediel/operations/sharingStartReviews', () => ({ sharingStartQuestionOpen: async () => true }))
vi.mock('@/lib/ediel/core/kernel', () => ({ resolveCanonicalOutboundContext: () => { throw Error('unexpected route') } }))
vi.mock('@/lib/ediel/intent/renderGateway', () => ({ renderAndQueueServicePermission: vi.fn() }))
vi.mock('@/lib/cis/db', () => ({ createOutboundRequest: vi.fn() }))

import { prepareAndQueueServicePermissionZ13, unapprovedZ13RepeatEarliestDate } from '@/lib/ediel/flows/prodatServicePermission'

const today = new Date('2027-03-31T12:00:00+02:00')
const params = { companyId: 'company', customerId: 'customer', permissionId: 'new', assignmentId: 'own',
  receiverEdielId: '10001', environment: 'test' as const }
const evidence = { message_id: 'out', permission_id: 'prior', sharing: true }
function ask(sharing: boolean, now = today, mode: 'V' | 'VH' = 'V') {
  return unapprovedZ13RepeatEarliestDate({ ...params, mode, sharing }, now)
}
beforeEach(() => {
  vi.resetAllMocks()
  state.rpc.mockResolvedValue({ data: [evidence], error: null })
  const common = { company_id: 'company', customer_id: 'customer' }
  state.rows = {
    metering_permissions: [{ ...common, id: 'prior', permission_scope: 'V', status: 'rejected_active', outbound_z13_message_id: 'out' }],
    ediel_messages: [{ ...common, id: 'out', receiver_ediel_id: '10001', environment: 'test', direction: 'outbound',
      message_family: 'PRODAT', message_code: 'Z13', message_sent_at: today.toISOString() }],
    ediel_assignment_permission_links: [{ ...common, assignment_id: 'old', permission_id: 'prior' }],
    ediel_service_assignments: ['old','own'].map(id => ({ ...common, id, object_ids: ['A'] })),
    metering_permission_sites: [],
  }
})
afterEach(() => { vi.useRealTimers() })

it.each([false,true])('separates proven purposes on the same day and holds through day 21, prior sharing=%s', async previous => {
  state.rpc.mockResolvedValue({ data: [{ ...evidence, sharing: previous }], error: null })
  expect(await ask(!previous)).toBeNull()
  expect(state.rpc).toHaveBeenCalledWith('gridex_z13_prior_purposes_v1', {
    p_company_id: 'company', p_customer_id: 'customer', p_environment: 'test', p_receiver_ediel_id: '10001', p_message_ids: ['out'],
  })
  expect(await ask(previous)).toBe('2027-04-22')
  expect(await ask(previous, new Date('2027-04-21T21:59:59Z'))).toBe('2027-04-22')
  expect(await ask(previous, new Date('2027-04-21T22:00:00Z'))).toBeNull()
})

it('requires a single origin binding to both the permission and original message', async () => {
  for (const data of [[], [{ ...evidence, message_id: 'other' }], [{ ...evidence, permission_id: 'other' }],
    [{ ...evidence, sharing: null }], [evidence, { ...evidence, sharing: false }]]) {
    state.rpc.mockResolvedValue({ data, error: null })
    expect(await ask(false)).toBe('2027-04-22')
    expect(await ask(true)).toBe('2027-04-22')
  }
})

it('preserves VH, unknown scope and separate companies for the same site', async () => {
  expect(await ask(false,today,'VH')).toBeNull()
  state.rows.metering_permissions[0].permission_scope = 'VH'
  expect(await ask(false,today,'VH')).toBe('2027-04-22')
  expect(await ask(true)).toBeNull()
  state.rows.metering_permissions[0].permission_scope = null
  expect(await ask(false)).toBe('2027-04-22')
  state.rows.metering_permissions[0].company_id = 'other'
  expect(await ask(true)).toBeNull()
  expect(state.rpc).not.toHaveBeenCalled()
})

it('preserves the approved subset and the exception for a new point', async () => {
  state.rows.metering_permissions[0].status = 'partially_approved'
  state.rows.metering_permission_sites.push({ company_id: 'company', metering_permission_id: 'prior', facility_id: 'A', status: 'approved' })
  state.rows.ediel_service_assignments[0].object_ids = ['A','B']
  expect(await ask(true)).toBeNull()
  state.rows.ediel_service_assignments[1].object_ids = ['B']
  expect(await ask(true)).toBe('2027-04-22')
  state.rows.ediel_service_assignments[1].object_ids = ['B','C']
  expect(await ask(true)).toBeNull()
})

it.each([true,false])('preparation supplies the reviewed case decision even though both V requests use S17, sharing=%s', async sharing => {
  vi.useFakeTimers()
  vi.setSystemTime(today)
  const basis = { ...params, status: 'authorized', mode: 'V', legalReceiverId: '10001', purposeCode: 'S17',
    objects: [{ reportStart: today.toISOString() }], requestTiming: { networkStart: sharing ? '2027-01-01' : null } }
  state.command.mockResolvedValue({ status: 'permission_required', energySharing: sharing ? { caseId: 'case' } : null })
  state.sharing.mockResolvedValue({ status: 'authorized', request: { caseId: 'case' } })
  state.origin.mockResolvedValue(basis)
  const result = await prepareAndQueueServicePermissionZ13({ providerCompanyId: 'company', actorUserId: 'actor',
    assignmentId: 'own', expectedVersion: 1, permissionId: 'new' })
  expect(result).toMatchObject({ status: 'held', missing: [sharing ? 'z13_repeat_within_21_days' : 'sharing_start_question_open'] })
  expect(state.review).toHaveBeenCalledTimes(sharing ? 0 : 1)
})

it('retains the old decision when the lookup fails and never uses an expired or foreign request as proof', async () => {
  state.rpc.mockResolvedValue({ data: [evidence], error: { message: 'unavailable' } })
  expect(await ask(false)).toBe('2027-04-22')
  state.rpc.mockClear()
  expect(await ask(false, new Date('2027-04-22T12:00:00+02:00'))).toBeNull()
  state.rows.ediel_messages[0].company_id = 'other'
  expect(await ask(false)).toBeNull()
  expect(state.rpc).not.toHaveBeenCalled()
})

it('only removes proven opposite purposes when the same original site has multiple denials', async () => {
  state.rows.metering_permissions.push({ ...state.rows.metering_permissions[0], id: 'another', outbound_z13_message_id: 'out2' })
  state.rows.ediel_messages.push({ ...state.rows.ediel_messages[0], id: 'out2', message_sent_at: '2027-03-30T12:00:00+02:00' })
  state.rows.ediel_assignment_permission_links.push({ ...state.rows.ediel_assignment_permission_links[0], permission_id: 'another' })
  state.rpc.mockResolvedValue({ data: [evidence, { permission_id: 'another', message_id: 'out2', sharing: false }], error: null })
  expect(await ask(false)).toBe('2027-04-21')
  expect(await ask(true)).toBe('2027-04-22')
})
