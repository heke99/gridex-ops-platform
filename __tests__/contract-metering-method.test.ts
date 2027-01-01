import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ receipt: vi.fn(), values: {} as Record<string, unknown> }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/customer-contracts/onlineSigning', () => ({ loadOnlineSignatureReceipt: io.receipt, loadOnlineSignaturePoaTerms: async () => ({ required: false, organization: false, available: false }),
  frozenPriceSummary: () => 'pris', ONLINE_POA_TERMS_VERSION: 'prov' }))
vi.mock('@/lib/customer-contracts/confirmationDelivery', () => ({ loadContractConfirmationState: async () => null }))
vi.mock('@/app/sign/contract/[token]/actions', () => ({ signContractAction: vi.fn() }))
vi.mock('@/app/sign/contract/[token]/SignSubmitButton', () => ({ default: () => null }))
vi.mock('@/app/admin/customers/actions', () => ({ createCustomerAction: vi.fn() }))
vi.mock('react', async original => {
  const react = await original<typeof import('react')>()
  return { ...react, default: react, useActionState: (_action: unknown, initial: { values: object }) => [{ ...initial, values: { ...initial.values, ...io.values } }, () => undefined, false] }
})
import React from 'react'
import ContractSigningPage from '@/app/sign/contract/[token]/page'
import CustomerIntakeForm from '@/components/admin/customers/CustomerIntakeForm'
import { contractMeteringMethod, signedMeteringMethod } from '@/lib/customer-contracts/contractMeteringMethod'

beforeEach(() => { vi.stubGlobal('React', React) })
const code = (type: string, snapshot: object = {}) => contractMeteringMethod(type, snapshot)?.code ?? null

it('följer avtalets låsta prisupplösning', () => {
  expect(code('variable_quarterly', { interval_resolution: 'quarterly' })).toBe('Z04')
  expect(code('variable_hourly', { interval_resolution: 'hourly' })).toBe('Z04')
  expect(code('mixed', { pricing: { interval_resolution: 'hourly' } })).toBe('Z04')
  expect(code('variable_monthly', { interval_resolution: 'monthly' })).toBe('Z03')
  expect(code('mixed', { interval_resolution: 'monthly' })).toBe('Z03')
  expect(code('fixed', { interval_resolution: 'fixed' })).toBe('Z03')
  expect(code('fixed')).toBe('Z03')
})
it('gissar inte när avtalet inte avgör frågan', () => {
  expect(code('mixed')).toBeNull(); expect(code('spot')).toBeNull(); expect(code('okänd')).toBeNull()
  expect(code('portfolio', { interval_resolution: 'portfolio' })).toBeNull()
  expect(code('variable_hourly', { interval_resolution: 'monthly' })).toBeNull()
  expect(code('mixed', { interval_resolution: 'monthly', pricing: { interval_resolution: 'hourly' } })).toBeNull()
  expect(code('variable_quarterly', { interval_resolution: 'quarterly', energy_direction: 'production' })).toBeNull()
})
it('sparar bara det kunden såg i avtalet', () => {
  const hourly = { contract_type: 'variable_hourly', pricing_snapshot: { interval_resolution: 'hourly' } }
  expect(signedMeteringMethod(hourly, 'Z04')).toBe('Z04')
  expect(signedMeteringMethod(hourly, 'Z03')).toBeNull()
  expect(signedMeteringMethod(hourly, null)).toBeNull()
  const open = { contract_type: 'portfolio', pricing_snapshot: {} }
  expect(signedMeteringMethod(open, 'Z03')).toBe('Z03'); expect(signedMeteringMethod(open, null)).toBeNull()
})
it('kunden ser mätmetoden som en klar uppgift och får frågan bara när avtalet inte avgör den', async () => {
  const render = async (contract_type: string, pricing_snapshot: object) => {
    io.receipt.mockResolvedValue({ request_id: 'r', company_id: 'c', contract_id: 'k', company_name: 'Provbolaget', customer_name: 'K', contract_name: 'A', contract_type, pricing_snapshot,
      price_area: 'SE3', starts_at: null, expires_at: '2030-01-01T00:00:00Z', signed_at: null, legal_versions: [] })
    return renderToStaticMarkup(await ContractSigningPage({ params: Promise.resolve({ token: 'a'.repeat(64) }) }))
  }
  const hourly = await render('variable_hourly', { interval_resolution: 'hourly' })
  expect(hourly).toMatch(/<input type="hidden" name="requested_metering_method" value="Z04"/)
  expect(hourly).toContain('Mätmetod enligt ditt avtal: Kvartsmätning.'); expect(hourly).toContain('per timme')
  expect(hourly).not.toContain('Jag behöver hjälp att kontrollera detta')
  expect(await render('fixed', { interval_resolution: 'fixed' })).toMatch(/name="requested_metering_method" value="Z03"/)
  const open = await render('portfolio', { interval_resolution: 'portfolio' })
  expect(open).toContain('<select name="requested_metering_method"'); expect(open).not.toContain('type="hidden" name="requested_metering_method"')
})

const intake = (firstSwitchDone: boolean | undefined, contractSigningMethod: string) => {
  io.values = { contractSigningMethod, contractOfferId: 'avtal', email: 'kund@example.invalid' }
  return renderToStaticMarkup(createElement(CustomerIntakeForm, { gridOwners: [], electricitySuppliers: [], priceAreas: [], contractOffers: [{ id: 'avtal', name: 'Avtal', contract_type: 'fixed', areaPrices: [], optional_fee_lines: [], ...Object.fromEntries(['fixed_price_ore_per_kwh', 'spot_markup_ore_per_kwh', 'variable_fee_ore_per_kwh', 'monthly_fee_sek', 'invoice_fee_sek', 'start_fee_sek', 'admin_fee_sek', 'break_fee_sek', 'green_fee_value', 'default_binding_months', 'default_notice_months', 'default_notice_days'].map(key => [key, null])) }],
    nextStepAccess: { canReadCustomer: true, canReadContracts: true, canReadInfoRequests: true, canRequestData: true }, firstSwitchDone } as never))
}
it('säger att länken skickas direkt och hänvisar till utkast före bolagets första anmälan', () => {
  const warning = intake(false, 'send_for_signing')
  expect(warning).toContain('första anmälan om leverantörsbyte är inte klar'); expect(warning).toContain('skickas direkt'); expect(warning).toContain('Skapa kund')
  expect(intake(undefined, 'send_for_signing')).toContain('Är det här bolagets första kund?')
  for (const html of [intake(true, 'send_for_signing'), intake(false, 'draft')]) expect(html).not.toContain('skickas direkt när du skapar')
})
