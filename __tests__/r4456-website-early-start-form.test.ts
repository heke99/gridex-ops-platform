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
