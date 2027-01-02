// PROD-252, AVT-043/PROD-119, PROD-159, PROD-175 på signeringssidan.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ receipt: vi.fn(), poa: vi.fn(), pdf: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/customer-contracts/onlineSigning', () => ({ loadOnlineSignatureReceipt: io.receipt, loadOnlineSignaturePoaTerms: io.poa, frozenPriceSummary: () => 'pris', ONLINE_POA_TERMS_VERSION: 'unit' }))
vi.mock('@/lib/customer-contracts/confirmationDelivery', () => ({ loadContractConfirmationState: async () => null }))
vi.mock('@/lib/customer-contracts/documents', () => ({ readArchivedSignedContractPdf: io.pdf }))
vi.mock('@/app/sign/contract/[token]/actions', () => ({ signContractAction: vi.fn() }))
vi.mock('@/app/sign/contract/[token]/SignSubmitButton', () => ({ default: () => React.createElement('button', null, 'Signera') }))
import ContractSigningPage from '@/app/sign/contract/[token]/page'
import { GET } from '@/app/sign/contract/[token]/pdf/route'

const token = 'a'.repeat(64)
const terms = { required: true, organization: false, available: true, siteAddress: null, facilityId: null, title: 'Fullmakt', body: 'Text' }
const receipt = (extra = {}) => ({ request_id: 'r', company_id: 'c', contract_id: 'k', company_name: 'Elbolaget', customer_name: 'K', customer_number: '1', contract_name: 'A', contract_number: '2', contract_type: 'fixed',
  price_area: 'SE3', starts_at: null, expires_at: '2030-01-01T00:00:00Z', signed_at: null, signature_snapshot_sha256: null, legal_versions: [], pricing_snapshot: { binding_months: 12, notice_months: 1 }, ...extra })
async function render(extra = {}, poa: object = {}) {
  io.receipt.mockResolvedValue(receipt(extra)); io.poa.mockResolvedValue({ ...terms, ...poa })
  return renderToStaticMarkup(await ContractSigningPage({ params: Promise.resolve({ token }) }))
}
const pdf = () => GET({} as never, { params: Promise.resolve({ token }) })
beforeEach(() => { vi.stubGlobal('React', React); vi.clearAllMocks() })

it('visar bindningstid och uppsägningstid före signeringen', async () => {
  const html = await render()
  expect(html).toMatch(/Bindningstid<\/dt><dd[^>]*>12 månader/)
  expect(html).toMatch(/Uppsägningstid<\/dt><dd[^>]*>1 månad</)
  expect(await render({ pricing_snapshot: { binding_months: 0, notice_months: 0 } })).toMatch(/Ingen bindningstid.*Ingen uppsägningstid/)
  expect(await render({ pricing_snapshot: {} })).toContain('Uppgift saknas')
  expect(await render({ pricing_snapshot: { notice_days: 14 } })).toMatch(/Uppsägningstid<\/dt><dd[^>]*>14 dagar</)
})
it('låter ett företag lämna fullmakt med namn, roll och intyg, och visar inget av det för en privatperson', async () => {
  const field = (html: string, name: string) => html.match(new RegExp(`<input[^>]*name="${name}"[^>]*>`))?.[0] ?? ''
  const names = ['company_signer_name', 'company_signer_role', 'company_signer_confirmed']
  const company = await render({}, { organization: true })
  expect(company).toContain('Signera</button>')
  expect(company).toContain('Jag har rätt att skriva under för företaget')
  for (const name of [...names, 'power_of_attorney_accepted']) expect(field(company, name)).toContain('required')
  const optional = await render({}, { organization: true, required: false })
  for (const name of names) { expect(field(optional, name)).not.toBe(''); expect(field(optional, name)).not.toContain('required') }
  const person = await render()
  expect(person).toContain('Signera</button>')
  expect(person).not.toContain('company_signer')
})
it('säger att avtalet inte kan signeras när bolaget är pausat', async () => {
  const html = await render({ can_be_signed: false })
  expect(html).toContain('kan inte ta emot signeringen')
  expect(html).not.toContain('Signera</button>')
})
it('lämnar bara ut den arkiverade PDF:en för ett signerat avtal', async () => {
  io.pdf.mockResolvedValue(Buffer.from('%PDF'))
  io.receipt.mockResolvedValue(receipt())
  expect((await pdf()).status).toBe(404)
  expect(io.pdf).not.toHaveBeenCalled()
  io.receipt.mockResolvedValue(receipt({ signed_at: '2026-12-31T00:00:00Z' }))
  const response = await pdf()
  expect(response.headers.get('content-type')).toBe('application/pdf')
  expect(io.pdf).toHaveBeenCalledWith({ companyId: 'c', contractId: 'k' })
  io.pdf.mockResolvedValue(null)
  expect((await pdf()).status).toBe(404)
  io.receipt.mockRejectedValue(new Error('x'))
  expect((await pdf()).status).toBe(404)
  expect(await render({ signed_at: '2026-12-31T00:00:00Z' })).toContain(`/sign/contract/${token}/pdf`)
})
it('visar riskinformation och samtycke för ett mixavtal per timme men inte per månad', async () => {
  const mixed = (interval_resolution: string) => render({ contract_type: 'mixed', pricing_snapshot: { interval_resolution } })
  expect(await mixed('hourly')).toMatch(/name="dynamic_price_consent"[^>]*required|required[^>]*name="dynamic_price_consent"/)
  expect(await mixed('monthly')).not.toContain('dynamic_price_consent')
})

if (process.env.GRIDEX_MOBILE_CHECK === '1') it('375 px och tangentbord', async () => {
  const { mobileCheck } = await import('./helpers/mobileCheck')
  await mobileCheck(await render({}, { organization: true }), false)
}, 60_000)
