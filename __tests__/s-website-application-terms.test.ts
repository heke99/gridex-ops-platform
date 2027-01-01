// AVT-037 och AVT-094: ansökan nekas innan kunden skapas när villkoren skiljer sig eller samtycket saknas.
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ next: vi.fn(), offer: null as unknown }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: () => { throw new Error('ingen databas') }, rpc: () => { throw new Error('ingen databas') } } }))
vi.mock('@/lib/customer-numbers/customerNumbers', async load => ({ ...await load<object>(), reserveApplicationNumber: io.next }))
vi.mock('@/lib/website/publicContracts', async load => ({ ...await load<object>(), resolvePublicContractOffer: async () => io.offer }))
vi.mock('@/lib/website/applicationWorkflow', () => ({ ensureCustomerApplicationWorkflow: async () => null, transitionCustomerApplicationWorkflow: async () => null }))
vi.mock('@/lib/website/customerApplicationCommunication', async load => ({ ...await load<object>(), loadExistingIdentity: async () => null }))
vi.mock('@/lib/website/customerApplicationLegal', async load => ({ ...await load<object>(), assertWebsiteLegalAcceptances: async () => [] }))
vi.mock('@/lib/website/customerApplicationPersistence', async load => ({ ...await load<object>(), loadIdempotentApplication: async () => null, loadEquivalentCommittedApplication: async () => null,
  loadConflictingBusinessApplication: async () => null, reserveWebsiteApplicationIdempotency: async () => ({ acquired: true, application: { id: 'a' } }), markApplicationFailed: async () => null }))
import { processWebsiteCustomerApplication } from '@/lib/website/customerApplicationProcess'
import { DYNAMIC_PRICE_RISK_VERSION } from '@/lib/customer-legal/dynamicPriceConsent'
import { websiteSettlementForContract } from '@/lib/pricing/websiteSettlement'
import type { IntegrationApiClient } from '@/lib/integrations/apiAuth'

const consent = { accepted: true, risk_information_version: DYNAMIC_PRICE_RISK_VERSION }
async function apply(contract_type: string, contract: object = {}, consents: object = {}, pricing_snapshot?: object, noticeDays?: number) {
  io.offer = { id: 'o', offer_reference: 'ref', contract_type, pricing_snapshot, energy_direction: 'consumption', binding_months: 0, notice_months: 1,
    price_options: [{ price_option_reference: 'p12', binding_months: 12, notice_months: noticeDays ? 0 : 1, notice_days: noticeDays }] }
  const result = await processWebsiteCustomerApplication({ client: { company_id: 'c', id: 'i' } as unknown as IntegrationApiClient, idempotencyKey: 'nyckel-0001', portalIdentitySubmissionMode: 'post_auth_allowed', rawBody: {
    offer_reference: 'ref', price_option_reference: 'p12', quote_reference: 'q', invoice_delivery_method: 'email', selected_component_references: [], site_count: 1, annual_consumption_kwh: 5000, external_customer_id: 'e', settlement: websiteSettlementForContract({ contractType: contract_type }), contract, consents,
    customer: { customer_type: 'business', company_name: 'Prov AB', org_number: '556036-0793', email: 'prov@example.invalid' } } })
  if ((result.body as { code?: string }).code === 'validation_error') throw new Error(JSON.stringify(result.body))
  return { status: result.status, code: (result.body as { code?: string }).code, field: (result.body as { field?: string }).field }
}
beforeEach(() => { io.next.mockReset().mockRejectedValue(new Error('nästa steg')); vi.spyOn(console, 'error').mockImplementation(() => {}) })

it.each([[{ binding_months: 0 }, 'contract.binding_months'], [{ notice_months: 3 }, 'contract.notice_months']])('AVT-037 nekar %j mot det valda prisets villkor', async (contract, field) => {
  expect(await apply('fixed', contract)).toEqual({ status: 422, code: 'contract_terms_differ_from_offer', field })
  expect(io.next).not.toHaveBeenCalled()
})
it.each([{}, { binding_months: 12, notice_months: 1 }])('AVT-037 släpper %j vidare', async contract => {
  await apply('fixed', contract)
  expect(io.next).toHaveBeenCalledOnce()
})
it('AVT-094 kräver samtycke för timpris men inte för fast pris', async () => {
  expect(await apply('variable_hourly')).toEqual({ status: 422, code: 'dynamic_price_consent_required', field: 'consents.dynamic_price_consent' })
  expect(io.next).not.toHaveBeenCalled()
  await apply('variable_hourly', {}, { dynamic_price_consent: consent })
  await apply('fixed')
  expect(io.next).toHaveBeenCalledTimes(2)
})
it('mixavtal kräver samtycke när den rörliga delen följer tim eller kvart, inte vid månadspris', async () => {
  for (const interval_resolution of ['hourly', 'quarterly']) {
    expect(await apply('mixed', {}, {}, { interval_resolution })).toMatchObject({ status: 422, code: 'dynamic_price_consent_required' })
  }
  expect(io.next).not.toHaveBeenCalled()
  await apply('mixed', {}, { dynamic_price_consent: consent }, { interval_resolution: 'hourly' })
  await apply('mixed', {}, {}, { interval_resolution: 'monthly' })
  expect(io.next).toHaveBeenCalledTimes(2)
})

it('AVT-015 prövar dagar mot det valda priset före kunduppläggning', async () => {
  expect(await apply('fixed', { notice_days: 15 }, {}, undefined, 14))
    .toEqual({ status: 422, code: 'contract_terms_differ_from_offer', field: 'contract.notice_days' })
  expect(await apply('fixed', { notice_days: 14 }))
    .toEqual({ status: 422, code: 'contract_terms_differ_from_offer', field: 'contract.notice_days' })
  expect(io.next).not.toHaveBeenCalled()
  await apply('fixed', { notice_days: 14 }, {}, undefined, 14)
  await apply('fixed', {}, {}, undefined, 14)
  expect(io.next).toHaveBeenCalledTimes(2)
})
