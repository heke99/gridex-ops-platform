// r4456: NY.12
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  offer: vi.fn(), save: vi.fn(), read: vi.fn(), finalize: vi.fn(), wait: vi.fn(),
  consent: vi.fn(), confirmation: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ headers: async () => new Headers() }))
vi.mock('next/navigation', () => ({
  redirect: () => { throw new Error('redirect') }, unstable_rethrow: () => undefined,
}))
vi.mock('@/lib/customer-legal/earlyStartRequest', () => ({
  hasWithdrawalInformation: (key:string) => key === 'withdrawal_right',
  getEarlyStartOffer: io.offer, recordEarlyStartRequest: io.save,
}))
vi.mock('@/lib/customer-contracts/waitingNewBusiness', () => ({ getNewBusinessWait: io.wait }))
vi.mock('@/lib/customer-contracts/confirmationDelivery', () => ({
  attemptContractConfirmationDelivery: io.confirmation, loadContractConfirmationState: async () => 'pending',
}))
vi.mock('@/lib/customer-legal/dynamicPriceConsent', () => ({
  ensureDynamicPriceConsentForSigning: io.consent, DYNAMIC_PRICE_RISK_VERSION: 'test', DYNAMIC_PRICE_RISK_INFORMATION: [],
}))
vi.mock('@/lib/ediel/retention/customerRecordClasses', () => ({ requireContractRecordsAvailable: vi.fn() }))
vi.mock('@/app/sign/contract/[token]/SignSubmitButton', () => ({ default: () => null }))
vi.mock('@/lib/email/sendCompanyEmail', () => ({ sendCompanyEmail: vi.fn() }))
vi.mock('@/lib/email/emailOutbox', () => ({ sendContractSignatureEmailNow: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  rpc(name: string) {
    if (name === 'gridex_get_customer_contract_signature_receipt_v1') return io.read()
    if (name === 'gridex_finalize_customer_contract_signature_v2') return io.finalize()
    throw new Error('unexpected port')
  },
} }))
vi.mock('@/lib/supabase/tenantQuery', () => ({ tenantSelect: () => {
  const q = { eq: () => q, maybeSingle: async () => ({ data: { contract_product_version_id: 'p' } }) }
  return q
} }))
vi.mock('@/lib/supabase/tenantDb', () => ({ tenantDb: () => {
  const q = { unscoped: () => q, from: () => q, select: () => q, eq: () => q,
    maybeSingle: async () => ({ data: { power_of_attorney_required: false } }) }
  return q
} }))

import ContractSigningPage from '@/app/sign/contract/[token]/page'
import { signContractAction } from '@/app/sign/contract/[token]/actions'
import { finalizeOnlineContractSignature } from '@/lib/customer-contracts/onlineSigning'

const token = 'a'.repeat(64)
const text = 'Testtext från den godkända versionen.'
const pending = (company: string) => ({
  company_id: company, customer_id: 'customer', contract_id: 'contract', request_id: 'request',
  company_name: 'Test', customer_name: 'Test', contract_name: 'Test', contract_type: 'fixed', status: 'pending',
  expires_at: '2031-02-01T10:00:00Z', channel: 'internal', offer_reference: 'offer',
  legal_versions: [{ module_key: 'withdrawal_right' }], pricing_snapshot: {}, pricing_snapshot_sha256: 'b'.repeat(64),
  legal_bundle_version_id: 'bundle', contract_publication_version_id: 'pub', price_plan_version_id: 'plan',
})
const accepted = '2031-01-02T10:00:00Z'
const signed = (company: string) => ({
  ...pending(company), status: 'signed', signed_at: accepted, used_at: accepted, already_signed: false,
})
const waiting = (company: string) => ({
  ...pending(company), waiting: true, waiting_id: 'wait', action: 'contract_sign', requested_at: accepted,
})
const render = async () => renderToStaticMarkup(await ContractSigningPage({ params: Promise.resolve({ token }) }))
async function submit(...values: string[]) {
  const form = new FormData()
  form.set('token', token)
  form.set('company_id', 'untrusted')
  form.set('contract_id', 'untrusted')
  form.set('request_id', 'untrusted')
  for (const value of values) form.append('early_start_request', value)
  await expect(signContractAction(form)).rejects.toThrow('redirect')
}

beforeEach(() => {
  vi.resetAllMocks()
  io.read.mockResolvedValue({ data: pending('own') })
  io.finalize.mockResolvedValue({ data: signed('own') })
  io.wait.mockResolvedValue({ held: false, waiting: null })
  io.offer.mockResolvedValue({ text, version: 1 })
  io.save.mockResolvedValue(true)
  io.confirmation.mockResolvedValue({ state: 'pending', error: null })
})

it.each(['own', 'agent-a', 'agent-b'])('shows a voluntary unchecked offer and binds it to the verified signature for %s', async company => {
  io.read.mockResolvedValue({ data: pending(company) })
  io.finalize.mockResolvedValue({ data: signed(company) })
  const html = await render()
  const scope = { companyId: company, customerId: 'customer', contractId: 'contract' }
  expect(io.offer).toHaveBeenCalledWith(scope)
  const checkbox = html.match(/<input[^>]+name="early_start_request"[^>]*>/)?.[0]
  expect(checkbox).toContain('type="checkbox"')
  expect(checkbox).toContain('value="1"')
  expect(checkbox).not.toMatch(/checked|required/i)
  expect(html.includes(text)).toBe(true)
  await submit('1')
  expect(io.save).toHaveBeenCalledExactlyOnceWith({ ...scope, reference: 'request', source: 'signing', version: 1 })
  expect(io.save.mock.invocationCallOrder[0]).toBeGreaterThan(io.finalize.mock.invocationCallOrder[0])
  expect(io.confirmation).toHaveBeenCalledTimes(1)
})
it('captures a successful approval awaiting the actor test, but never a later click', async () => {
  io.wait.mockResolvedValue({ held: true, waiting: null })
  io.finalize.mockResolvedValue({ data: waiting('own') })
  await submit('1')
  expect(io.save).toHaveBeenCalledTimes(1)
  io.wait.mockResolvedValue({ held: true, waiting: { requestKey: 'request', requestedAt: accepted } })
  expect((await render()).includes('early_start_request')).toBe(false)
  await submit('1')
  expect(io.save).toHaveBeenCalledTimes(1)
  expect(io.confirmation).not.toHaveBeenCalled()
})
it('omits absent offers and ignores unchecked, ambiguous, malformed and stale versions without blocking signing', async () => {
  io.offer.mockResolvedValue(null)
  expect((await render()).includes('early_start_request')).toBe(false)
  await submit('1')
  io.offer.mockResolvedValue({ text, version: 2 })
  await submit()
  await submit('2', '2')
  await submit('2.0')
  await submit('1')
  expect(io.save).not.toHaveBeenCalled()
  expect(io.confirmation).toHaveBeenCalledTimes(5)
})
it('rejects mismatched and replayed receipts, including waiting approvals', async () => {
  for (const result of [signed('foreign'), waiting('foreign'), { ...signed('own'), already_signed: true },
    { ...signed('own'), contract_id: 'other' }, { ...waiting('own'), request_id: 'other' },
    { ...signed('own'), customer_id: 'other' }, pending('own')]) {
    io.finalize.mockResolvedValue({ data: result })
    await submit('1')
  }
  io.read.mockResolvedValue({ data: signed('own') })
  io.finalize.mockResolvedValue({ data: signed('own') })
  expect((await render()).includes('early_start_request')).toBe(false)
  await submit('1')
  expect(io.save).not.toHaveBeenCalled()
})
it('preserves existing consent and signing failures without saving the optional request', async () => {
  io.consent.mockRejectedValueOnce(new Error('consent'))
  await expect(finalizeOnlineContractSignature({ token, earlyStartVersion: 1 })).rejects.toThrow('consent')
  expect(io.finalize).not.toHaveBeenCalled()
  io.finalize.mockResolvedValue({ error: new Error('refused') })
  await expect(finalizeOnlineContractSignature({ token, earlyStartVersion: 1 })).rejects.toThrow('refused')
  expect(io.save).not.toHaveBeenCalled()
})
it('continues confirmation if an optional port fails', async () => {
  io.offer.mockRejectedValueOnce(new Error('unavailable'))
  await submit('1')
  io.save.mockRejectedValueOnce(new Error('unavailable'))
  await submit('1')
  expect(io.save).toHaveBeenCalledTimes(1)
  expect(io.confirmation).toHaveBeenCalledTimes(2)
})
