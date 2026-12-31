import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ rpc: vi.fn(), request: vi.fn(), estimate: vi.fn() }))
vi.mock('@/lib/supabase/service', () => {
  const read: Record<string, unknown> = {
    select: () => read, eq: () => read, is: () => read, order: () => read,
    maybeSingle: async () => ({ data: null }), limit: async () => ({ data: [] }),
  }
  return { supabaseService: { rpc: io.rpc, from: () => read } }
})
vi.mock('@/lib/onboarding/infoRequests', () => ({ createCustomerInfoRequest: io.request }))
vi.mock('@/lib/ediel/inboundCases', () => ({ parseInboundProdatBusinessData: vi.fn() }))
vi.mock('@/lib/billing/consumptionEstimate', () => ({ estimateMissingConsumption: io.estimate }))
import { holdRefusedEstimate, prepareConsumptionEstimate } from '@/lib/billing/estimatedConsumption'

const input = {
  companyId: 'company', customerId: 'customer', meteringPointId: 'point', actorUserId: 'actor',
  contractId: 'contract', supplyPeriodId: 'period', billingMonth: '2026-11',
  periodStart: '2026-10-31T23:00:00Z', periodEnd: '2026-11-30T23:00:00Z', windows: [], stepMs: 3600000,
}
const basis = { state: 'ready', customerType: 'business', annual: { source: 'contract', annualKwh: 36000, statementId: 'annual' }, settings: { revision: 1 } }
beforeEach(() => {
  vi.resetAllMocks()
  io.estimate.mockResolvedValue({ method: 'annual_consumption_profile', intervals: [] })
})

it('en öppen avvikelse stoppar beräkningen utan en ny begäran', async () => {
  io.rpc.mockResolvedValue({ data: { ...basis, state: 'mail_review' } })
  expect(await prepareConsumptionEstimate(input)).toMatchObject({ kind: 'wait', message: expect.stringMatching(/^estimate_mail_review:/) })
  expect(io.estimate).not.toHaveBeenCalled()
  expect(io.request).not.toHaveBeenCalled()
  expect(io.rpc).toHaveBeenCalledTimes(1)
})

it('filen kommer under beräkningen, ett gemensamt fel ska fortfarande nå anroparen', async () => {
  for (const code of ['23514', '42501']) {
    io.rpc.mockResolvedValueOnce({ data: basis }).mockResolvedValueOnce({ error: { code, message: 'estimate_mail_review' } })
    if (code === '23514') expect(await prepareConsumptionEstimate(input)).toEqual({ kind: 'wait', message: expect.stringMatching(/^estimate_mail_review:/) })
    else await expect(prepareConsumptionEstimate(input)).rejects.toMatchObject({ code })
  }
})

it('sen avvikelse isoleras bara med rätt bolag, kund, mätpunkt och uppskattning', async () => {
  const entry = { underlay: { customer_id: 'customer', metering_point_id: 'point', payload: { estimate: { id: 'estimate' } } } }
  const scope = { companyId: 'company', customerId: 'customer', meteringPointId: 'point', estimateId: 'estimate' }
  const refusal = (details: string) => holdRefusedEstimate({ code: '23514', message: 'billing_underlay_estimate_mail_review', details }, 'company', 'actor', [entry])
  expect(await refusal(JSON.stringify(scope))).toEqual({ entry, warning: expect.stringMatching(/^estimate_mail_review:/) })
  for (const key of Object.keys(scope)) expect(await refusal(JSON.stringify({ ...scope, [key]: 'other' }))).toBeUndefined()
  expect(await refusal('trasig')).toBeUndefined()
  expect(io.rpc).not.toHaveBeenCalled()
})
