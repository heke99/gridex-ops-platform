import { WebsitePaymentOrder, readPaymentOrder } from '@/components/website/WebsitePaymentOrder'
import { confirmOrder, confirmWebsiteOrder, orderTerms, publicWebsiteTerms } from '@/lib/customer-contracts/productionReceiptTerms'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { NextRequest } from 'next/server'
import { expect, it, vi } from 'vitest'
import { WebsiteEarlyStartRequest, readWebsiteEarlyStartRequest } from '@/components/website/WebsiteEarlyStartRequest'
import { GET } from '@/app/api/v1/website/legal-bundle/route'

const offer = vi.hoisted(() => vi.fn())
vi.mock('server-only', () => ({}))
vi.mock('@/lib/customer-legal/earlyStartRequest', () => ({ getWebsiteEarlyStartOffer: offer }))
vi.mock('@/lib/website/customerApplicationShared', () => ({ calculatedEarliestStartDate: () => '2027-01-03' }))
vi.mock('@/lib/customer-portal/externalApi', () => ({ customerPortalJson: Response.json.bind(Response) }))
vi.mock('@/lib/integrations/apiAuth', () => ({
  requireIntegrationApiAccess: async () => ({ ok: true, client: { id: 'api' }, context: { companyId: 'company' } }),
  logIntegrationApiRequest: vi.fn(),
}))
vi.mock('@/lib/audit/actionLogger', () => ({ scheduleUsageEvent: vi.fn() }))
vi.mock('@/lib/website/publicContracts', () => ({ buildWebsiteLegalBundle: async () => ({ complete: true, offerCustomerType: 'both', legal: { withdrawal_required: true }, tenant: {} }) }))

async function bundle(query: string) {
  const response = await GET(new NextRequest('https://example.test/api/v1/website/legal-bundle?offer_reference=test&' + query))
  expect(response.status).toBe(200)
  return (await response.json()).data.early_start_offer
}
it('9.4 webb – valfri, separat och tom från början, med text och version ur juridikpaketet', async () => {
  const text = { text: 'Provtext för formuläret', version: 3 }
  offer.mockResolvedValue(text)
  const data = await bundle('include_early_start_offer=true&customer_type=private&requested_start_mode=earliest_possible')
  expect(offer).toHaveBeenCalledWith({ customerType: 'private', start: '2027-01-03' })
  expect(data).toEqual({ ...text, start: '2027-01-03' })
  const html = renderToStaticMarkup(React.createElement(WebsiteEarlyStartRequest, { offer: data }))
  expect(html).toContain(text.text)
  expect(html).toContain('type="checkbox"')
  expect(html).toContain('name="early_start_request"')
  expect(html).not.toMatch(/checked|required/i)
  const form = new FormData()
  expect(readWebsiteEarlyStartRequest(form, data)).toBeUndefined()
  form.set('early_start_request', '3:2027-01-03')
  expect(readWebsiteEarlyStartRequest(form, data)).toEqual({ requested: true, version: 3 })
  expect(readWebsiteEarlyStartRequest(form, { ...data, start: '2027-01-04' })).toBeUndefined()
  expect(readWebsiteEarlyStartRequest(form, null)).toBeUndefined()
})
it('9.4 webb – utan erbjudande visas ingen ruta, anropet fungerar även vid läsfel', async () => {
  offer.mockReset()
  expect(await bundle('')).toBeUndefined()
  expect(await bundle('customer_type=private&requested_start_mode=earliest_possible')).toBeUndefined()
  expect(await bundle('include_early_start_offer=true&customer_type=business&requested_start_mode=earliest_possible')).toBeUndefined()
  expect(await bundle('include_early_start_offer=true&customer_type=private&requested_start_mode=specific_date')).toBeUndefined()
  expect(offer).not.toHaveBeenCalled()
  offer.mockRejectedValueOnce(new Error('offline'))
  expect(await bundle('include_early_start_offer=true&customer_type=private&requested_start_mode=specific_date&requested_start_date=2027-01-06')).toBeUndefined()
  expect(offer).toHaveBeenCalledWith({ customerType: 'private', start: '2027-01-06' })
  expect(renderToStaticMarkup(React.createElement(WebsiteEarlyStartRequest, { offer: null }))).toBe('')
})

it('9.4 webb – vid inflytt följer erbjudandet anläggningens dag', async () => {
  offer.mockResolvedValue({ text: 'Provtext', version: 1 })
  const data = await bundle('include_early_start_offer=true&customer_type=private&requested_start_mode=earliest_possible&move_in_date=2027-01-11')
  expect(offer).toHaveBeenLastCalledWith({customerType:'private',start:'2027-01-11'})
  expect(data.start).toBe('2027-01-11')
  const form = new FormData()
  form.append('early_start_request','1:2027-01-11')
  form.append('early_start_request','1:2027-01-12')
  expect(readWebsiteEarlyStartRequest(form,data)).toBeUndefined()
})

it('före beställning krävs betalning för elköpet, men aldrig ett förkryssat eller obligatoriskt val för solel', () => {
  const payment = { version: 'payment_obligation_v1', text: 'Jag blir betalningsskyldig.', button: 'Beställ el med betalningsskyldighet' }
  const offer = {
    id: 'bca50000-0000-4000-8000-000000000001', sequence_number: '3', sha256: 'b'.repeat(64),
    terms_text: 'Spotpris minus 2 öre', examples: 'Vid 1 öre får du 0 öre.', optional_payment: 'Vid −10 öre betalar jag 10 öre.',
    valid_from: '2026-03-01', created_at: '2026-02-01T10:00:00Z',
    price_model: { kind: 'quarter_hour', adjustmentOrePerKwh: '-2', monthlyFeeSekExVat: '0', negativePrice: 'pay_negative_spot_only' },
  }
  const terms = orderTerms.parse({ payment_obligation: payment, production_receipt_terms: offer })
  const html = renderToStaticMarkup(React.createElement(WebsitePaymentOrder, { terms }))
  for (const text of [payment.text, offer.terms_text, offer.examples, offer.optional_payment]) expect(html).toContain(text)
  const fields = html.match(/<input[^>]*type="checkbox"[^>]*>/g)!
  expect(fields).toHaveLength(2)
  expect(fields[0]).toContain('negative_spot_payment')
  expect(fields[0]).not.toMatch(/checked|required/i)
  expect(fields[1]).toContain('payment_obligation')
  expect(fields[1]).toMatch(/required/)
  expect(fields[1]).not.toMatch(/checked/)
  const form = new FormData()
  form.set('receipt_version', offer.id)
  form.set('receipt_sha256', offer.sha256)
  expect(confirmOrder(terms, readPaymentOrder(form))).toBeNull()
  form.set('payment_obligation', payment.version)
  expect(confirmOrder(terms, readPaymentOrder(form))?.production_receipt_terms?.accepted).toBe(false)
  const published = publicWebsiteTerms(terms)
  expect(JSON.stringify(published)).not.toContain(offer.id)
  const publicHtml = renderToStaticMarkup(React.createElement(WebsitePaymentOrder, { terms: published }))
  expect(publicHtml).not.toContain('receipt_version')
  expect(publicHtml).not.toContain(offer.id)
  expect(confirmWebsiteOrder(terms, readPaymentOrder(form))).toBeNull()
  const external = new FormData()
  external.set('payment_obligation', payment.version)
  external.set('receipt_sha256', offer.sha256)
  expect(confirmWebsiteOrder(terms, readPaymentOrder(external))?.production_receipt_terms)
    .toEqual({ id: offer.id, sha256: offer.sha256, accepted: false })
  external.set('negative_spot_payment', 'yes')
  expect(confirmWebsiteOrder(terms, readPaymentOrder(external))?.production_receipt_terms?.accepted).toBe(true)
  external.set('receipt_sha256', 'f'.repeat(64))
  expect(confirmWebsiteOrder(terms, readPaymentOrder(external))).toBeNull()
  form.set('negative_spot_payment', 'yes')
  expect(confirmOrder(terms, readPaymentOrder(form))?.production_receipt_terms?.accepted).toBe(true)
  form.set('receipt_sha256', 'a'.repeat(64))
  expect(confirmOrder(terms, readPaymentOrder(form))).toBeNull()
  form.append('negative_spot_payment', 'yes')
  expect(() => readPaymentOrder(form)).toThrow('ambiguous_order')
})
