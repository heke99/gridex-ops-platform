import { beforeEach, expect, it, vi } from 'vitest'
import { isStockholmMonthStart } from '@/lib/ediel/rulebook/brpMonthStart'
import { prepareAndQueueBrpChangeZ09 } from '@/lib/ediel/flows/prodatBrpChange'

const ports = vi.hoisted(() => ({ read: vi.fn(), rpc: vi.fn(), route: vi.fn(), intent: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: ports.rpc } }))
vi.mock('@/lib/ediel/production/brpChangeSource', () => ({ readBrpChangeSource: ports.read }))
vi.mock('@/lib/ediel/core/kernel', () => ({ resolveCanonicalOutboundContext: ports.route }))
vi.mock('@/lib/ediel/core/applicationReferenceResolver', () => ({ resolveApplicationReference: () => '23-DDQ-PRODAT' }))
vi.mock('@/lib/ediel/intent/intentEngine', () => ({ createEdielMessageIntent: ports.intent }))
vi.mock('@/lib/ediel/intent/brpChangeGateway', () => ({ renderAndQueueBrpChange: vi.fn() }))
vi.mock('@/lib/cis/db', () => ({ createOutboundRequest: vi.fn() }))
vi.mock('@/lib/supabase/tenantDb', () => ({ tenantDb: vi.fn() }))

beforeEach(() => { vi.resetAllMocks() })

it.each([
  '2027-06-30T23:00:00.000000Z',
  '2027-07-01T01:00:00+02:00',
  '2027-01-01T00:00:00.000000+01:00',
])('accepts exact standard time month start %s', at => {
  expect(isStockholmMonthStart(at)).toBe(true)
})

it.each([
  '2027-06-30T23:00:00.000001Z',
  '2027-01-01T00:00:00.000999+01:00',
  '2027-02-29T00:00:00+01:00',
  '2027-06-30T22:00:00',
  '2027-06-30T21:59:59.999999Z',
])('does not treat %s as a qualified month start', at => {
  expect(isStockholmMonthStart(at)).toBe(false)
})

it('Z09B requires an event-specific exception one microsecond past Swedish midnight', async () => {
  const input = { companyId: 'A', eventId: 'change', actorUserId: 'operator' }
  ports.read.mockResolvedValue({ ...input, status: 'authorized', environment: 'test',
    effectiveAt: '2027-07-01T00:00:00.000001+01:00' })
  ports.rpc.mockResolvedValue({ data: null, error: null })
  await expect(prepareAndQueueBrpChangeZ09(input)).resolves.toEqual({ status: 'held', missing: ['z09b_month_start_required'] })
  expect(ports.rpc).toHaveBeenCalledWith('ediel_brp_change_notice_exemption_v1', { p_company_id: 'A', p_event_id: 'change' })
  expect(ports.route).not.toHaveBeenCalled()
  expect(ports.intent).not.toHaveBeenCalled()
})
