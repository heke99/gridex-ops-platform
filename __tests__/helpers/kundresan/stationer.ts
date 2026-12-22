// Resans gemensamma stationer, så att varje testfil kan börja där den ska pröva något.
import { NextRequest } from 'next/server'
import { afterResponse, form, go, runCustomerCron, type Journey } from './resa'
import { activateCompany, connectCompany, connectWebsite, preparePlatformOperations, publishOffers, requestActivation, setupCompany, type Company } from './bolag'
import { pdf, registerByStaff } from './kund'
import { confirmByGridOwner, runSupplyDeadlines, sendZ03, supplyPeriods, type Supply } from './ediel'

export type Offers = Awaited<ReturnType<typeof publishOffers>>
export type CustomerKind = 'private' | 'business'
/** Påhittade kunder. Personnumret och organisationsnumret har giltig kontrollsiffra men är inte tilldelade här. */
export const CUSTOMERS = {
  private: { name: 'Anna Andersson', email: 'anna@kund.example', invoiceEmail: 'faktura.anna@kund.example', identity: '198112189876', facilityId: '735123456789000013', qualifier: 'SE2' as const,
    form: { customerType: 'private', firstName: 'Anna', lastName: 'Andersson', personalNumber: '198112189876' } },
  business: { name: 'Exempelverkstaden AB', email: 'kontakt@verkstad.example', invoiceEmail: 'faktura@verkstad.example', identity: '5560360793', facilityId: '735123456789000020', qualifier: 'SE1' as const,
    form: { customerType: 'business', companyName: 'Exempelverkstaden AB', orgNumber: '556036-0793', firstName: 'Bo', lastName: 'Berg' } },
}
export const ADDRESS = { street: 'Kundvägen 1', postalCode: '111 22', city: 'Stockholm' }
export const START = '2027-02-26'

/** Ett aktivt elhandelsbolag med publicerade erbjudanden. */
export async function activeCompany(j: Journey): Promise<{ company: Company; offers: Offers }> {
  const company = await setupCompany(j)
  const offers = await publishOffers(j, company)
  await connectCompany(j, company)
  await preparePlatformOperations(j, company)
  await connectWebsite(j, company)
  await requestActivation(j, company)
  await activateCompany(j, company)
  const connected = await connectWebsite(j, company)
  company.websiteKey = connected.token
  await afterResponse()
  return { company, offers }
}

/** Personalen registrerar kunden med anläggnings-ID, signerat avtal och signerad fullmakt. */
export async function registerSigned(j: Journey, company: Company, offers: Partial<Offers>, kind: CustomerKind, start = START) {
  const customer = CUSTOMERS[kind]
  const result = await registerByStaff(j, company, { ...customer.form, ...ADDRESS, email: customer.email, invoiceEmail: customer.invoiceEmail, phone: '0701234567',
    facilityId: customer.facilityId, meterPointId: customer.facilityId, annualConsumptionKwh: '8000', contractOfferId: offers[kind], contractStartDate: start, moveInDate: start,
    contractSigningMethod: 'uploaded_signed', contractSignedDate: '2027-01-04', sales_channel: 'distance_customer_initiative', sales_withdrawal_information: 'yes',
    signedAgreementFile: pdf('Signerat avtal'), signedPowerOfAttorneyFile: pdf('Signerad fullmakt'), signedPowerOfAttorneyCoverage: 'supplier_switch', signedPowerOfAttorneySignerName: 'Anna Andersson', signedPowerOfAttorneySignedDate: '2027-01-04' })
  await afterResponse()
  return result
}

type SwitchRow = { switchId: string; customerId: string; siteId: string; pointId: string; contractId: string; status: string }
export async function switches(j: Journey, company: Company): Promise<SwitchRow[]> {
  return j.stack.query<SwitchRow>(`select id "switchId", customer_id "customerId", site_id "siteId", metering_point_id "pointId", contract_id "contractId", status from public.supplier_switch_requests where company_id = $1 order by created_at`, [company.companyId])
}

/** Från registrerad kund till aktiv leverans: kundjobben, Z03, nätägarens Z04 och startdagens körning. */
export async function startSupply(j: Journey, company: Company, kind: CustomerKind, start = START, sendAt = '2027-01-18T08:00:00Z'): Promise<Supply> {
  await runCustomerCron()
  const customer = CUSTOMERS[kind], [request] = await switches(j, company)
  if (!request) throw new Error('inget leverantörsbyte skapades')
  await j.stack.setClock(sendAt)
  const supply = await sendZ03(j, company, { ...request, external: customer.facilityId, startDate: start, identity: customer.identity, qualifier: customer.qualifier, customerName: customer.name, address: ADDRESS })
  await confirmByGridOwner(supply)
  await j.stack.setClock(`${start}T06:00:00Z`)
  await runSupplyDeadlines(supply)
  const [period] = await supplyPeriods(j, supply)
  if (period?.status !== 'active') throw new Error(`leveransen är inte aktiv: ${JSON.stringify(period)}`)
  return supply
}

/** Bolagets kreditnota på hela fakturan, genom samma adress som knappen på fakturan använder. */
export async function creditInvoice(j: Journey, company: Company, invoiceId: string) {
  await j.actAs(company.staff, company.companyId)
  const { POST } = await import('@/app/api/internal/invoices/[id]/credit/route')
  const response = await POST(new NextRequest(`https://ops.example.invalid/api/internal/invoices/${invoiceId}/credit?mode=single_invoice_credit`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ idempotency_key: 'kundresan-kredit-1', reason: 'Kunden fakturerades för fel period' }),
  }), { params: Promise.resolve({ id: invoiceId }) })
  await afterResponse()
  return { status: response.status, body: await response.json() as Record<string, unknown> }
}

/** Den dagliga körningen för förlängningsbesked och nya priser (den riktiga rutten). */
export async function runRenewalCron() {
  const { POST } = await import('@/app/api/cron/contracts/renewal-notices/route')
  process.env.CONTRACT_RENEWAL_NOTICES_CRON_SECRET ??= 'kundresans-forlangningar'
  const response = await POST(new NextRequest('https://ops.example.invalid/api/cron/contracts/renewal-notices', { method: 'POST', headers: { authorization: `Bearer ${process.env.CONTRACT_RENEWAL_NOTICES_CRON_SECRET}` } }))
  return await response.json() as { ok: boolean; sent: number; held: number; failed: number; notReached: number; prices: Record<string, number> }
}

/** Mejlkön (den riktiga rutten): det som köats skickas till e-posttjänsten. */
export async function sendQueuedMail() {
  const { POST } = await import('@/app/api/internal/email/outbox/process/route')
  const response = await POST(new NextRequest('https://ops.example.invalid/api/internal/email/outbox/process', { method: 'POST', headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } }))
  return await response.json() as Record<string, unknown>
}

/** Kunden öppnar signeringslänken i mejlet, fyller i sidans eget formulär och signerar avtal och fullmakt. Svarar med sidans adress efteråt. */
export async function signByLink(j: Journey, { earlyStart = false } = {}): Promise<string> {
  const link = j.mail.flatMap((mail) => mail.html.match(/https?:[^"<> ]+\/sign\/contract\/[a-f0-9]+/g) ?? []).at(-1)
  if (!link) throw new Error('kunden fick ingen signeringslänk')
  const token = link.split('/').at(-1)!
  const { default: SigningPage } = await import('@/app/sign/contract/[token]/page')
  const { renderToStaticMarkup } = await import('react-dom/server')
  const html = renderToStaticMarkup(await SigningPage({ params: Promise.resolve({ token }), searchParams: Promise.resolve({}) } as never) as never)
  const signing = html.split('<form').find((part) => part.includes('power_of_attorney_terms_version'))
  if (!signing) throw new Error('signeringssidan saknar formulär')
  const data = new FormData()
  for (const tag of signing.match(/<input[^>]*>/g) ?? []) {
    const attribute = (name: string) => tag.match(new RegExp(`${name}="([^"]*)"`))?.[1]
    // Kunden kryssar i allt som krävs, och tidig start bara när resan säger det.
    if (attribute('type') === 'hidden' || (attribute('type') === 'checkbox' && (earlyStart || attribute('name') !== 'early_start_requested'))) data.append(attribute('name')!, attribute('value')!)
  }
  const { signContractAction } = await import('@/app/sign/contract/[token]/actions')
  const address = await go(signContractAction(data))
  await afterResponse()
  return address
}

/** Kunden öppnar ångerlänken i mejlet om ångerrätten och bekräftar (ångerfunktionen utan inloggning). */
export async function withdrawByLink(j: Journey): Promise<string> {
  const link = j.mail.flatMap((mail) => mail.html.match(/https?:[^"<> ]+\/sign\/anger\/[a-f0-9]+/g) ?? []).at(-1)
  if (!link) throw new Error('kunden fick ingen ångerlänk')
  const { confirmWithdrawalAction } = await import('@/app/sign/anger/[token]/actions')
  const address = await go(confirmWithdrawalAction(form({ token: link.split('/').at(-1)!, confirm: 'ja' })))
  await afterResponse()
  return address
}

/** Databasens nekade anrop. En händelse som redan finns under samma nyckel är inget fel: den sparas en gång. */
export const unexpectedFailures = async (j: Journey) =>
  (await j.stack.failures()).filter((failure) => !(failure.status === 409 && failure.body.includes('customer_operation_events_company_idempotency_uidx')))
