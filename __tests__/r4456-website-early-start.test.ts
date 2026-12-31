import { createHash } from 'node:crypto'
import { beforeEach, expect, it, vi } from 'vitest'
import { finalizeWebsiteContractSignature } from '@/lib/website/customerApplicationCommunication'
import { DYNAMIC_PRICE_RISK_VERSION } from '@/lib/customer-legal/dynamicPriceConsent'
import { commitWebsiteApplication, continueReleasedWebsiteApplication, holdWebsiteApplication } from '@/lib/website/customerApplicationCommit'

const noRows = vi.hoisted(() => {
  const query: Record<string, unknown> = { then: (done: (value: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(done), maybeSingle: async () => ({ data: null, error: null }) }
  for (const name of ['eq', 'is', 'order', 'limit', 'in', 'contains']) query[name] = () => query
  return query
})
const io = vi.hoisted(() => ({
  offer: vi.fn(), record: vi.fn(), rpc: vi.fn(), provision: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/customer-legal/earlyStartRequest', () => ({
  hasWithdrawalInformation: (key:string) => key === 'withdrawal_right', getWebsiteEarlyStartOffer: io.offer, recordEarlyStartRequest: io.record }))
vi.mock('@/lib/website/provisioningSaga', () => ({ commitApplicationProvisioning: io.provision }))
vi.mock('@/lib/website/applicationWorkflow', () => ({ transitionCustomerApplicationWorkflow: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: { rpc: io.rpc, from: () => ({ select: () => noRows, update: () => ({ eq: () => ({ eq: () => ({ error: null }) }) }) }) },
}))

const request = { requested: true, version: 1 }
const offer = { text: 'Provtext', version: 1 }
const start = '2027-01-05'
beforeEach(() => {
  vi.resetAllMocks()
  io.offer.mockResolvedValue(offer)
  io.rpc.mockResolvedValue({ error: null, data: { signed_at: '2027-01-02T08:00:00Z' } })
  io.provision.mockResolvedValue({ continuationJobId: 'job' })
  io.record.mockResolvedValue(true)
})

function sign(companyId: string, value: unknown, customerType = 'private') {
  return finalizeWebsiteContractSignature({
    companyId, customerType, customerId: 'customer-' + companyId, applicationId: 'application-' + companyId,
    contract: { id: 'contract-' + companyId, status: 'pending_signature', starts_at: start } as never,
    publicOffer: { id: 'offer', energy_direction: 'consumption' } as never,
    offerReference: 'ref', acceptedAt: '2027-01-02T08:00:00Z', legalVersions: [{ type: 'withdrawal_right' } as never], rawPayload: {},
    consents: { early_start_request: value },
  })
}
function commit(companyId: string, result: Awaited<ReturnType<typeof sign>>) {
  return {
    responsePayload: { contract_status: result.contract.status }, warnings: [], earlyStartRequest: result.earlyStartRequest,
    provisioning: { companyId, customerId: 'customer-' + companyId, applicationId: 'application-' + companyId, contractId: result.contract.id } as never,
  }
}

it.each(['A', 'B', 'C'])('9.4 webb %s – valet ingår i signeringen och registreras på rätt avtal efter commit', async companyId => {
  const result = await sign(companyId, request)
  expect(io.offer).toHaveBeenCalledWith({ customerType: 'private', start })
  const args = io.rpc.mock.calls[1][1]
  expect(args.p_signature_snapshot).toMatchObject({ company_id: companyId, early_start_request: request })
  expect(args.p_signature_snapshot_sha256).toBe(createHash('sha256').update(JSON.stringify(args.p_signature_snapshot)).digest('hex'))
  expect(io.record).not.toHaveBeenCalled()
  await commitWebsiteApplication(commit(companyId, result))
  expect(io.record).toHaveBeenCalledExactlyOnceWith({
    companyId, customerId: 'customer-' + companyId, contractId: 'contract-' + companyId,
    reference: 'application-' + companyId, source: 'website', version: 1,
  })
})

it.each([undefined, false, { requested: false, version: 1 }, { requested: 'true', version: 1 },
  { requested: true, version: '1' }, { requested: true, version: 2 }])('9.4 webb – inget styrkt val %j', async value => {
  const result = await sign('A', value)
  expect(io.rpc.mock.calls[1][1].p_signature_snapshot).not.toHaveProperty('early_start_request')
  await commitWebsiteApplication(commit('A', result))
  expect(io.record).not.toHaveBeenCalled()
})

it('9.4 webb – företag, utanför ångertid eller saknad text ger inget underlag', async () => {
  expect((await sign('A', request, 'business')).earlyStartRequest).toBeUndefined()
  expect(io.offer).not.toHaveBeenCalled()
  io.offer.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('offline'))
  for (const id of ['B', 'C']) expect((await sign(id, request)).earlyStartRequest).toBeUndefined()
})

it('9.4 webb – väntan och misslyckad commit ger ingen registrering, fel i tillvalet stoppar inte ansökan', async () => {
  io.rpc.mockResolvedValueOnce({ error: null }).mockResolvedValueOnce({ data: { waiting: true, waiting_id: 'waiting' } })
  const result = await sign('A', request)
  await holdWebsiteApplication({ ...commit('A', result), waitingId: result.waitingId!, legalVersions: [], confirmationExpected: false })
  const continuation = { ...io.rpc.mock.calls[2][1].p_continuation, signature: { signed_at: '2027-01-02T08:00:00Z' } }
  io.provision.mockRejectedValueOnce(new Error('failed'))
  await expect(continueReleasedWebsiteApplication('A', continuation)).rejects.toThrow()
  expect(io.record).not.toHaveBeenCalled()
  io.record.mockRejectedValueOnce(new Error('offline'))
  await continueReleasedWebsiteApplication('A', continuation)
  expect(io.record).toHaveBeenCalledOnce()
})

// AVT-094: a contract with an hourly or quarterly price needs its own stored consent before the database signs it.
it.each(['variable_hourly', 'variable_quarterly'])('AVT-094 webb – %s signeras bara med eget sparat samtycke', async contract_type => {
  const run = (consents: Record<string, unknown>) => finalizeWebsiteContractSignature({
    companyId: 'A', customerType: 'private', customerId: 'k', applicationId: 'a', contract: { id: 'c', status: 'pending_signature', starts_at: null } as never,
    publicOffer: { id: 'offer', energy_direction: 'consumption', contract_type } as never, offerReference: 'ref', acceptedAt: '2027-01-02T08:00:00Z', legalVersions: [], rawPayload: {}, consents,
  })
  await expect(run({ terms: true })).rejects.toThrow('dynamic_price_consent_required')
  expect(io.rpc.mock.calls.map(([name]) => name)).not.toContain('gridex_record_customer_legal_event_v1')
  io.rpc.mockClear()
  await run({ dynamic_price_consent: { accepted: true, risk_information_version: DYNAMIC_PRICE_RISK_VERSION } })
  const names = io.rpc.mock.calls.map(([name]) => name)
  const saved = names.indexOf('gridex_record_customer_legal_event_v1')
  expect(saved).toBeGreaterThan(-1)
  expect(saved).toBeLessThan(names.length - 1)
  expect(io.rpc.mock.calls[saved][1]).toMatchObject({ p_company_id: 'A', p_kind: 'dynamic_price_consent', p_record: { contractId: 'c', details: { channel: 'website_application' } } })
})
