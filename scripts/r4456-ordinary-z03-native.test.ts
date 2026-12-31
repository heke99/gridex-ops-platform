// r4456: NY.41, NY.63, PB.03
// Ett helt vanligt ärende, för byte (Z03L) och inflytt (Z03LK). Ärendet skapas med produktens egen funktion och
// ingen skriver något i det efteråt: varken val av fakturamottagare eller referens till avtalet. Handläggaren
// trycker "Förbered Z03". Z03 skapas, köas och stannar vid e-postservern, som är ersatt. Inget lämnar provet.
// Kunden, avtalet och nätägaren är syntetiska rader ur den gemensamma fixturen.
import { randomUUID } from 'node:crypto'
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest'
const smtp = vi.hoisted(() => vi.fn())
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: smtp }) } }))
vi.mock('server-only', () => ({}))
const signedIn = vi.hoisted(() => ({ companyId: '', userId: '', isPlatformAdmin: false, roles: [] as string[], permissions: ['communication.read', 'communication.write'] }))
// Handläggarens klient, med databasens riktiga rader. Radskyddet för handläggarens egen roll prövas i r4456-z03-invoicee-choice.
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => Object.assign(Object.create((await import('@/lib/supabase/service')).supabaseService), { auth: { getUser: async () => ({ data: { user: { id: signedIn.userId } } }) } }) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/admin/guards', async original => ({ ...await original<Record<string, unknown>>(), requireAdminActionAccess: async () => signedIn }))
import { addProductionConstraints, dropProductionConstraints, OUTBOUND_BUSINESS_EVENT_INDEX } from '../__tests__/helpers/r443ProductionForm'
import { seedNormalSwitchNativeFixture, futureNativeSupplyDate, nativeSql as sql, literal, type NormalSwitchNativeRequestInput } from './helpers/ediel-normal-switch-native-fixture'
import { prepareZ03WithReasonAction } from '@/app/admin/operations/switches/prepare-outbound-action'
import { saveZ03InvoiceeAction } from '@/app/admin/operations/switches/[id]/invoicee-actions'
import { getEdielMessageById } from '@/lib/ediel/db'
import { prepareAndQueueSwitchCancellation } from '@/lib/ediel/flows/prodatSwitchCancellation'
import { sendEdielMessageViaSmtp } from '@/lib/ediel/transport'
import { saveCustomerSite, saveElectricitySupplier } from '@/lib/masterdata/db'
import { setOwnElectricitySupplier } from '@/lib/masterdata/selfSupplier'
import { customerSiteInputSchema, electricitySupplierInputSchema } from '@/lib/masterdata/validators'
import { createSupplierSwitchRequest, findCustomerSiteById, listMeteringPointsForSite, listPowersOfAttorneyByCustomerId } from '@/lib/operations/db'
import { evaluateSiteSwitchReadiness } from '@/lib/operations/readiness'
import { supabaseService } from '@/lib/supabase/service'

// Driftens spärr mot två levande utskick och dess egna nycklar saknas i provdatabasen. Allt här går även med dem.
const dropForm = `DROP INDEX IF EXISTS public.outbound_requests_canonical_business_event_uidx; ${dropProductionConstraints()}`
beforeAll(() => { sql(`${dropForm} ${OUTBOUND_BUSINESS_EVENT_INDEX}; ${addProductionConstraints(false)} SELECT to_jsonb(true)`) })
afterAll(() => { sql(`${dropForm} SELECT to_jsonb(true)`) })
afterEach(() => { vi.unstubAllEnvs() })
function mail() {
  for (const [key, value] of Object.entries({ EDIEL_SHARED_MAILBOX_ADDRESS: 'synthetic@example.invalid', EDIEL_APP_DKIM_ENABLED: 'false', EMAIL_PROVIDER: 'resend', EDIEL_SMTP_FROM: 'synthetic@example.invalid',
    EDIEL_SMTP_USER: 'synthetic@example.invalid', EDIEL_SMTP_PASS: 'synthetic-only', EDIEL_EMAIL_PROVIDER: 'strato' })) vi.stubEnv(key, value)
  smtp.mockReset().mockImplementation(async () => ({ accepted: ['recipient@example.invalid'], rejected: [], messageId: randomUUID(), response: '250 synthetic accepted' }))
}

/** Fixturens kundnummer är ett långt internt id. Avtalet får här ett nummer av den längd som databasen ger en vanlig kund. */
const numberContract = (f: { companyId: string; contractId: string }) => { sql(`UPDATE public.customer_contracts SET contract_number=public.gridex_next_contract_number(company_id,'100001') WHERE id=${literal(f.contractId)} AND company_id=${literal(f.companyId)}`) }
async function createCase(input: NormalSwitchNativeRequestInput, requestType: 'switch' | 'move_in') {
  numberContract(input)
  const supplier = await saveElectricitySupplier(supabaseService, electricitySupplierInputSchema.parse({ name: `Synthetic own supplier ${input.companyId}`, ediel_id: input.sender, is_active: true }))
  await setOwnElectricitySupplier(supabaseService, input.companyId, supplier.id)
  const site = await saveCustomerSite(supabaseService, customerSiteInputSchema.parse({ ...await findCustomerSiteById(supabaseService, input.siteId), id: input.siteId, company_id: input.companyId, customer_id: input.customerId,
    move_in_date: input.requestedStartDate, current_supplier_name: `Synthetic prior supplier ${input.companyId}` }))
  const point = (await listMeteringPointsForSite(supabaseService, input.siteId)).find(row => row.id === input.pointId)!
  const readiness = evaluateSiteSwitchReadiness({ site, meteringPoints: [point], powersOfAttorney: await listPowersOfAttorneyByCustomerId(supabaseService, input.customerId, { companyId: input.companyId }) })
  const created = await createSupplierSwitchRequest(supabaseService, { readiness, site, meteringPoint: point, companyId: input.companyId, contractId: input.contractId, authorizationDocumentId: input.authorizationDocumentId,
    requestType, requestedStartDate: input.requestedStartDate, automationOrigin: 'native_ordinary_z03', automationKey: `native_ordinary_z03:${input.companyId}` })
  expect(created).toMatchObject({ company_id: input.companyId, customer_contract_id: input.contractId, status: 'queued', prodat_variant: requestType === 'switch' ? 'L' : 'LK' })
  const portal = created.validation_snapshot.portalData as Record<string, unknown> | undefined
  for (const key of ['powerOfAttorneyReference', 'dependentConditionFacts', 'invoicee']) expect(portal ?? {}).not.toHaveProperty(key)
  return created.id
}

it.each([
  ['Z03L, faktura till kundens adress', 'switch', 'Testgatan 1', false],
  ['Z03L, faktura till en annan adress', 'switch', 'Fakturagatan 9', true],
  ['Z03LK, faktura till kundens adress', 'move_in', 'Testgatan 1', false],
  ['Z03LK, faktura till en annan adress', 'move_in', 'Fakturagatan 9', true],
] as const)('%s', async (_, requestType, street, separate) => {
  mail()
  const f = await seedNormalSwitchNativeFixture({ deferOriginal: true, requestedStartDate: futureNativeSupplyDate(20), provider: mail, createSwitchRequest: input => createCase(input, requestType) })
  sql(`UPDATE public.customer_contracts SET billing_address_same_as_site=false,billing_street=${literal(street)},billing_postal_code='12345',billing_city='Teststad' WHERE id=${literal(f.contractId)} AND company_id=${literal(f.companyId)}`)
  const contractNumber = sql<string>(`SELECT to_jsonb(contract_number) FROM public.customer_contracts WHERE id=${literal(f.contractId)}`)

  signedIn.companyId = f.companyId; signedIn.userId = f.actorUserId
  const form = new FormData()
  for (const [key, value] of Object.entries({ switchRequestId: f.switchId, communicationRouteId: f.routeId, environment: 'test' })) form.set(key, value)
  const logged = vi.spyOn(console, 'error')
  const answer = await prepareZ03WithReasonAction(null, form)
  expect(answer, `${answer?.error} ${JSON.stringify(logged.mock.calls)}`).toBeNull()
  logged.mockRestore()

  const id = sql<string>(`SELECT to_jsonb(outbound_z03_message_id) FROM public.supplier_switch_requests WHERE id=${literal(f.switchId)}`)
  const message = (await getEdielMessageById(id))!
  expect(message).toMatchObject({ company_id: f.companyId, message_code: 'Z03', status: 'queued' })
  expect(sql(`SELECT jsonb_agg(status) FROM public.ediel_outbox WHERE ediel_message_id=${literal(id)}`)).toEqual(['queued'])
  const segments = message.raw_payload!.split("'")
  expect(segments.filter(segment => segment.startsWith('RFF+ANJ'))).toEqual([`RFF+ANJ:${contractNumber}`])
  const invoicee = segments.filter(segment => segment.startsWith('NAD+IV'))
  expect(invoicee).toHaveLength(separate ? 1 : 0)
  if (separate) expect(invoicee[0]).toMatch(/Fakturagatan 9.*Teststad.*12345.*SE/)
  expect(segments.some(segment => segment.includes(requestType === 'switch' ? 'Z22' : 'Z23'))).toBe(true)

  expect(smtp).not.toHaveBeenCalled()
  await sendEdielMessageViaSmtp(message, { actorUserId: f.actorUserId, smtpMimeMode: 'nodemailer-attachment' })
  expect(smtp).toHaveBeenCalledOnce()
  expect((await getEdielMessageById(id))!.status).toBe('sent')
})

it('avtalet saknar faktureringsadress och någon annan betalar: handläggaren fyller i mottagaren på ärendets sida, och Z03 och återtagandet bär mottagarens eget id', async () => {
  mail()
  const f = await seedNormalSwitchNativeFixture({ deferOriginal: true, requestedStartDate: futureNativeSupplyDate(20), provider: mail, createSwitchRequest: input => createCase(input, 'switch') })
  signedIn.companyId = f.companyId; signedIn.userId = f.actorUserId
  const form = (fields: Record<string, string>) => { const data = new FormData(); for (const [key, value] of Object.entries(fields)) data.set(key, value); return data }
  const press = () => prepareZ03WithReasonAction(null, form({ switchRequestId: f.switchId, communicationRouteId: f.routeId, environment: 'test' }))
  const contract = () => sql(`SELECT to_jsonb(c) FROM public.customer_contracts c WHERE id=${literal(f.contractId)} AND company_id=${literal(f.companyId)}`)
  const before = contract()
  expect(await press()).toEqual({ error: 'Avtalet saknar en fullständig faktureringsadress. Välj fakturaadress under "Fakturamottagare i anmälan" på ärendets sida och gör anmälan på nytt.' })

  signedIn.permissions = ['communication.read', 'communication.write', 'switching.write']
  const logged = vi.spyOn(console, 'error')
  const saved = await saveZ03InvoiceeAction(null, form({ switch_request_id: f.switchId, kind: 'other', name: 'Annan Betalare AB', id_type: 'SE1', payer_id: '556036-2138', street: 'Valgatan 5', postal_code: '543 21', city: 'Valstad', country: 'SE', basis: 'Syntetiskt underlag' }))
  expect(saved, `${JSON.stringify(saved)} ${JSON.stringify(logged.mock.calls)}`).toEqual({ saved: true })
  const answer = await press()
  expect(answer, `${answer?.error} ${JSON.stringify(logged.mock.calls)}`).toBeNull()
  logged.mockRestore()
  expect(contract()).toEqual(before)

  const parties = (raw: string | null, role: string) => (raw ?? '').split("'").filter(segment => segment.startsWith(`NAD+${role}`))
  const message = (await getEdielMessageById(sql<string>(`SELECT to_jsonb(outbound_z03_message_id) FROM public.supplier_switch_requests WHERE id=${literal(f.switchId)}`)))!
  const payer = ['NAD+IV+5560362138:SE1:260++Annan Betalare AB+Valgatan 5+Valstad++54321+SE']
  expect(parties(message.raw_payload, 'IV')).toEqual(payer)
  await sendEdielMessageViaSmtp(message, { actorUserId: f.actorUserId, smtpMimeMode: 'nodemailer-attachment' })
  expect((await getEdielMessageById(message.id))!.status).toBe('sent')

  const withdrawal = await prepareAndQueueSwitchCancellation({ companyId: f.companyId, switchRequestId: f.switchId, actorUserId: f.actorUserId, preferredRouteId: f.routeId, environment: 'test' })
  if (!('message' in withdrawal)) throw Error(`z03c_message_required ${JSON.stringify(withdrawal)}`)
  expect(parties(withdrawal.message.raw_payload, 'IV')).toEqual(payer)
})
