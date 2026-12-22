import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { afterResponse, form, type Journey } from './resa'
import { GRID_AREA, type Company } from './bolag'
import { ADDRESS, START, type CUSTOMERS } from './stationer'

/** Det som finns i drift innan en kund kan få ett pris: dagens börspriser (den riktiga timkörningen) och postnumrets nätområde, som systemet lär sig av tidigare kunder. */
export async function openWebsite(j: Journey) {
  await j.stack.query(`insert into public.platform_postal_code_grid_mappings(postal_code, city, grid_area_code, price_area, confidence, source) values ($1, $2, $3, 'SE3', 1, 'verified_customer_site')`, [ADDRESS.postalCode.replace(' ', ''), ADDRESS.city, GRID_AREA])
  const { GET } = await import('@/app/api/cron/pricing/spot-prices/route')
  const response = await GET(new NextRequest('https://ops.example.invalid/api/cron/pricing/spot-prices?price_areas=SE3', { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } }))
  if (!response.ok) throw new Error(await response.text())
}

/*
 * Kunden tecknar avtal på bolagets hemsida. Hemsidan är simulerad, för att den ligger utanför systemet: den anropar bolagets
 * riktiga API i den ordning som integrationsguiden anger och skickar bara vidare det API:t har svarat och det kunden har fyllt i.
 */
type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const SITE = 'https://kundresan.example'
export function website(company: Company) {
  const call = async (handler: (request: NextRequest) => Promise<Response>, path: string, body?: Json): Promise<Json> => {
    if (!company.websiteKey) throw new Error('hemsidan har ingen nyckel')
    const response = await handler(new NextRequest(`https://ops.example.invalid/api/v1/website/${path}`, {
      method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${company.websiteKey}`, origin: SITE, 'content-type': 'application/json', 'idempotency-key': `hemsida-${randomUUID()}`, 'x-forwarded-for': '192.0.2.20' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }))
    const answer = await response.json() as Json
    if (!response.ok) throw new Error(`${path} ${response.status}: ${JSON.stringify(answer).slice(0, 1500)}`)
    return answer.data ?? answer
  }
  /** Kunden väljer erbjudande, får elområde och pris, läser villkoren och trycker på knappen. */
  return async function order(customer: (typeof CUSTOMERS)['private' | 'business'], { withFacilityId, start = START }: { withFacilityId: boolean; start?: string }) {
    const type = customer.form.customerType, address = { street: ADDRESS.street, postal_code: ADDRESS.postalCode, city: ADDRESS.city, country: 'SE' }
    const contracts = await call((await import('@/app/api/v1/website/public-contracts/route')).GET, `public-contracts?customer_type=${type}`)
    const offer = contracts[0] as Json, option = offer.price_options[0] as Json
    const area = await call((await import('@/app/api/v1/website/energy-area/resolve/route')).POST, 'energy-area/resolve', address)
    const legal = await call((await import('@/app/api/v1/website/legal-bundle/route')).GET, `legal-bundle?offer_reference=${offer.offer_reference}`)
    const choice = { offer_reference: offer.offer_reference, resolution_id: area.resolution_id, annual_consumption_kwh: 8000, price_option_reference: option.price_option_reference, invoice_delivery_method: 'email', selected_component_references: [], site_count: 1 }
    const quote = await call((await import('@/app/api/v1/website/quote/route')).POST, 'quote', { ...choice, customer_type: type, start_date: start })
    // Kundens inloggning på hemsidan (Mina sidor).
    const login = randomUUID()
    const now = new Date().toISOString(), information = quote.pre_contract_information as Json
    const requirement = (code: string) => (legal.requirements as Json[]).find((row) => row.requirement_code === code)
    const answer = await call((await import('@/app/api/v1/website/customer-applications/route')).POST, 'customer-applications', { ...choice, quote_reference: quote.quote_reference, legal_bundle_version: legal.bundle_version, settlement: quote.settlement, start_date: start,
      external_customer_id: `kund-${customer.identity.slice(-4)}`, auth_user_id: login, customer_portal_user_id: login,
      customer: type === 'private' ? { customer_type: type, first_name: 'Anna', last_name: 'Andersson', personal_number: customer.identity, email: customer.email, phone: '0701234567', invoice_email: customer.invoiceEmail }
        : { customer_type: type, company_name: customer.name, org_number: customer.identity, email: customer.email, phone: '0701234567', invoice_email: customer.invoiceEmail },
      site: { ...address, site_type: 'consumption', start_type: 'switch', current_supplier_unknown: true, ...(withFacilityId ? { facility_id: customer.facilityId } : {}) },
      ...(withFacilityId ? { metering_point: { metering_point_id: customer.facilityId } } : {}),
      legal_acceptances: (legal.requirements as Json[]).map((row) => ({ requirement_code: row.requirement_code, document_reference: row.document_reference, document_version: row.document_version, document_hash: row.document_hash, accepted: true, accepted_at: now })),
      powerOfAttorney: { accepted: true, scope: ['supplier_switch', 'facility_information_lookup'], signerName: 'Anna Andersson', signerIdentityNumber: '198112189876', method: 'website_acceptance', acceptedAt: now,
        textVersionId: requirement('power_of_attorney')!.primary_document_id, ipAddress: '192.0.2.10', userAgent: 'kundresan' },
      pre_contract_information: { shown: true, sha256: information.sha256, button_text: information.button_text, shown_at: now } })
    await afterResponse()
    return { quote, answer, login }
  }
}

/** Personalen granskar webbkundens fullmakt på kundkortet. Kunden är inte legitimerad på hemsidan, så systemet kräver den kontrollen. */
export async function verifyWebsitePowerOfAttorney(j: Journey, company: Company) {
  await j.actAs(company.staff, company.companyId)
  const [document] = await j.stack.query<{ id: string; customer_id: string }>(`select id, customer_id from public.customer_authorization_documents where company_id = $1 and document_type = 'power_of_attorney' and status = 'uploaded'`, [company.companyId])
  if (!document) throw new Error('ingen fullmakt att granska')
  const { verifyCustomerAuthorizationDocumentAndRequestDataAction } = await import('@/app/admin/customers/[id]/document-actions.part-2')
  await verifyCustomerAuthorizationDocumentAndRequestDataAction(form({ customer_id: document.customer_id, document_id: document.id }))
  await afterResponse()
}
