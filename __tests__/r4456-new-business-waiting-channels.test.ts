// r4456: NY.68, R5.18
//
// Kanalerna från knappen till databasen: signeringslänken, webbansökan, avtalshändelser, avslutad kundrelation,
// arkivering och beslut på kundkortet. Åtgärderna är de riktiga och skriver i hela databasschemat i PGlite.
// Bara inloggningen och Nexts omdirigering är ersatta. Inget skickas.
import React from 'react'
import type { PGlite } from '@electric-sql/pglite'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ db: null as unknown as PGlite, user: '' }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'x-forwarded-for': '192.0.2.8', 'user-agent': 'Provläsare' }) }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { url }) }, unstable_rethrow: (e: Error) => { if (e.message === 'NEXT_REDIRECT') throw e } }))
vi.mock('@/lib/supabase/service', async () => {
  const { pgliteServiceClient } = await import('./helpers/pgliteServiceClient')
  return { supabaseService: pgliteServiceClient(() => io.db) }
})
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: io.user } } }) } }) }))
vi.mock('@/lib/admin/guards', () => ({ isPlatformAdminContext: () => true, requireAdminActionAccess: async () => ({ userId: io.user, companyId: null, permissions: ['contracts.read'], isPlatformAdmin: true }), requirePlatformAdminActionAccess: async () => ({ userId: io.user }) }))
vi.mock('@/lib/customer-contracts/confirmationDelivery', () => ({ attemptContractConfirmationDelivery: async () => ({ error: null, state: 'queued' }), listDueContractConfirmations: async () => [], loadContractConfirmationState: async () => 'queued' }))
vi.mock('@/lib/audit/actionLogger', () => ({ logUsageEvent: vi.fn(async () => undefined), logAdminActionAndUsage: vi.fn(async () => undefined) }))
vi.mock('@/lib/tenant/emailTemplates', () => ({ queueTenantTemplateEmail: vi.fn(async () => undefined) }))
vi.mock('@/lib/events/domainEvents', () => ({ emitDomainEvent: vi.fn(async () => undefined) }))

import { signContractAction } from '@/app/sign/contract/[token]/actions'
import ContractSigningPage from '@/app/sign/contract/[token]/page'
import { closeCustomerLifecycleAction } from '@/app/admin/customers/[id]/profile-actions.part-1'
import { archiveCustomerAction } from '@/app/admin/customers/[id]/profile-actions.part-2'
import { registerCustomerLifecycleDecisionAction } from '@/app/admin/customers/[id]/actions.part-4'
import { IDLE_CUSTOMER_ACTION_STATE } from '@/app/admin/customers/[id]/customer-action-state'
import { saveContractEventAction } from '@/components/admin/customers/contracts/actions'
import { COMPANY_ENDING_WAITS_MESSAGE, ENDED_BY_NEEDED_MESSAGE } from '@/lib/customer-contracts/endedBy'
import { releaseWaitingNewBusiness } from '@/lib/customer-contracts/releaseWaitingNewBusiness'
import { TERMINATION_WAITING_MESSAGE, getNewBusinessWait } from '@/lib/customer-contracts/waitingNewBusiness'
import { holdWebsiteApplication } from '@/lib/website/customerApplicationCommit'
import { finalizeWebsiteContractSignature } from '@/lib/website/customerApplicationCommunication'
import { publicWebsiteCustomerApplicationData } from '@/lib/website/publicCustomerApplication'
import { applyForwardMigration } from './helpers/forwardMigration'
import { CLIENT_A, CLIENT_B, GRIDEX, PLATFORM_ADMIN, approveFully, createNewBusinessDatabase, seed, setGate, uid } from './helpers/newBusinessGateDatabase'
import { addProductionConstraints } from './helpers/r443ProductionForm'
import { prepareSigning, seedSignable, terminate, type Signable } from './helpers/signableContractFixture'
import { testMark } from './helpers/newBusinessCompanyKinds'

const TEST_COMPANY = uid(9)
const contracts: Record<string, Signable> = {}
const value = async <T>(sql: string, params: unknown[] = []) => (await io.db.query<{ value: T }>(sql, params)).rows[0]?.value
const statusOf = (t: Signable) => value<string>('select status as value from customer_contracts where id=$1', [t.contract])
const waitingStatus = (t: Signable) => value<string>('select status as value from gridex_ediel_readiness.waiting_new_business where customer_contract_id=$1 order by requested_at desc limit 1', [t.contract])
const form = (values: Record<string, string>) => { const data = new FormData(); for (const [key, item] of Object.entries(values)) data.set(key, item); return data }
const redirectOf = (run: () => Promise<unknown>) => run().then(() => null, (e: { url?: string; message: string }) => e.url ?? `fel: ${e.message}`)
const page = async (t: Signable) => renderToStaticMarkup(await ContractSigningPage({ params: Promise.resolve({ token: t.token }) }))

beforeAll(async () => {
  vi.stubGlobal('React', React)
  io.db = await createNewBusinessDatabase()
  await applyForwardMigration(io.db, '20270101100000_new_business_waits_for_actor_test')
  await applyForwardMigration(io.db, '20270120679189_signed_contract_source_check.sql')
  await applyForwardMigration(io.db, '20270120679192_production_receipt_terms_evidence.sql')
  // Produktionens egna nycklar och villkor saknas i schemafilen. Här gäller de för allt som skrivs.
  await io.db.exec(addProductionConstraints(false))
  await seed(io.db, `insert into companies(id,name,status,is_active) values ('${TEST_COMPANY}','Testmiljö','active',true); ${testMark(TEST_COMPANY)}`)
  await prepareSigning(io.db)
  io.user = PLATFORM_ADMIN
  await io.db.exec(`alter database ${await value('select current_database() as value')} set request.jwt.claims='{"role":"service_role"}'; select set_config('request.jwt.claims','{"role":"service_role"}',false)`)
  let n = 1000
  for (const [name, company, status] of [['link', CLIENT_A], ['web', CLIENT_B], ['cancel', CLIENT_A, 'signed'], ['close', CLIENT_A, 'signed'], ['archive', CLIENT_A, 'signed'], ['reject', CLIENT_A, 'signed'], ['end', CLIENT_A, 'signed'],
    ['test', TEST_COMPANY, 'signed'], ['open', CLIENT_A], ['late', CLIENT_A]] as const) contracts[name] = await seedSignable(io.db, n += 1000, company, { status })
  await setGate(io.db, true, [GRIDEX, CLIENT_A, CLIENT_B])
}, 240_000)
afterAll(() => io.db.close())

describe('utan godkänt aktörstest', () => {
  it('signeringslänken säger före och efter att avtalet väntar, och aldrig att det är signerat', async () => {
    const t = contracts.link
    const order = await page(t)
    expect(order).toContain('Beställ el med betalningsskyldighet')
    expect(order.match(/<input[^>]*name="payment_obligation"[^>]*>/)?.[0]).toContain('required')
    expect(order.match(/<input[^>]*name="payment_obligation"[^>]*>/)?.[0]).not.toContain('checked')
    expect(await redirectOf(() => signContractAction(form({ token: t.token, power_of_attorney_accepted: 'yes', power_of_attorney_terms_version: 'ops_online_poa_v1' })))).toContain('?error=not_signed')
    expect(await value(`select count(*)::int as value from gridex_ediel_readiness.waiting_new_business where customer_contract_id='${t.contract}'`)).toBe(0)
    expect(await page(t)).toContain('väntar på ett godkännande och kan inte teckna avtalet direkt')
    expect(await redirectOf(() => signContractAction(form({ token: t.token, payment_obligation: 'payment_obligation_v1', power_of_attorney_accepted: 'yes', power_of_attorney_terms_version: 'ops_online_poa_v1' })))).toBe(`/sign/contract/${t.token}`)
    const html = await page(t)
    expect(html).toContain('Ditt godkännande är sparat')
    expect(html).toContain('Avtalet är inte tecknat ännu.')
    expect(html).not.toContain('Avtalet är signerat')
    expect(html).not.toContain('<form')
    expect(html).toContain('Du behöver inte göra något mer.')
    expect(await statusOf(t)).toBe('pending_signature')
    // Ett annat avtal vars startdag passerar medan det väntar.
    const late = contracts.late
    await seed(io.db, `update customer_contracts set requested_start_date=current_date-3 where id='${late.contract}'`)
    await redirectOf(() => signContractAction(form({ token: late.token, payment_obligation: 'payment_obligation_v1', power_of_attorney_accepted: 'yes', power_of_attorney_terms_version: 'ops_online_poa_v1' })))
    expect(await waitingStatus(late)).toBe('waiting')
  })

  it('webbansökan sparas och svaret säger att avtalet inte är tecknat', async () => {
    const t = contracts.web
    const document = (await io.db.query<{ sha: string }>('select content_sha256 as sha from legal_bundle_version_documents where id=$1', [t.document])).rows[0]
    const legalVersions = [{ id: t.document, type: 'power_of_attorney', module_key: 'power_of_attorney', version: 'v1', title: 'Fullmakt', body: null, published_at: null, content_sha256: document.sha, legal_bundle_version_id: t.legal }] as never
    const publicOffer = { id: t.offer, contract_publication_version_id: t.version, contract_product_version_id: t.product, legal_bundle_version_id: t.legal, price_plan_version_id: t.plan, energy_direction: 'consumption', legal_versions: legalVersions } as never
    const signed = await finalizeWebsiteContractSignature({ companyId: t.company, customerId: t.customer, contract: { id: t.contract, status: 'pending_signature', contract_price_snapshot_id: t.snapshot } as never, applicationId: t.application,
      customerType: 'private', consents: { order_confirmation: { payment_obligation: { version: 'payment_obligation_v1', accepted: true } } },
      publicOffer, offerReference: t.offerReference, acceptedAt: '2026-12-01T10:00:00.000Z', legalVersions, rawPayload: {} })
    expect(signed).toMatchObject({ contract: { status: 'pending_signature' }, acceptanceIds: {}, waitingId: expect.any(String) })
    const payload = await holdWebsiteApplication({
      waitingId: signed.waitingId!, legalVersions, confirmationExpected: true, warnings: [], responsePayload: { contract_status: 'pending_signature', signed_at: null, contract_id: t.contract, customer_id: t.customer },
      provisioning: { companyId: t.company, applicationId: t.application, customerId: t.customer, siteId: t.site, meteringPointId: t.meter, contractId: t.contract, powerOfAttorneyId: null, desiredState: 'pending_customer_data', snapshot: { offer_reference: t.offerReference } },
    })
    const answer = publicWebsiteCustomerApplicationData(payload, t.company)
    expect(answer).toMatchObject({ status: 'received', contract_status: 'pending_signature', next_step: 'waiting_company_approval', signed_at: null, checkout: { outcome: 'application_received', thank_you_ready: false } })
    expect((answer.next_action as { message: string }).message).toContain('Avtalet är inte tecknat ännu')
    expect(await value('select status as value from website_customer_applications where id=$1', [t.application])).toBe('pending_review')
    expect(await value('select count(*)::int as value from customer_operation_jobs where company_id=$1', [t.company])).toBe(0)
  })

  it('handläggarens uppsägning sparas och svaret säger att avtalet gäller', async () => {
    const t = contracts.end
    // Provets hjälp registrerar prövningen av klagomål och tvist. Därefter används formuläret.
    expect((await terminate(io.db, t, PLATFORM_ADMIN)).waiting).toBe(true)
    const now = await value<string>(`select to_char((now() - interval '1 minute') at time zone 'Europe/Stockholm','YYYY-MM-DD"T"HH24:MI') as value`)
    const answer = await saveContractEventAction(form({ customer_id: t.customer, customer_contract_id: t.contract, event_type: 'supplier_termination_withdrawal', terminated_at: now, termination_ground: 'Obetald', termination_kind: 'other' }))
    expect(answer).toEqual({ status: 'invalid', message: TERMINATION_WAITING_MESSAGE })
    expect([await statusOf(t), await waitingStatus(t)]).toEqual(['signed', 'waiting'])
  })

  it('ett tecknat avtal avbryts bara när kunden eller ett byte är orsaken', async () => {
    const t = contracts.cancel
    const cancel = (endedBy?: string) => saveContractEventAction(form({ customer_id: t.customer, customer_contract_id: t.contract, event_type: 'cancelled', ...(endedBy ? { ended_by: endedBy } : {}) }))
    expect(await cancel()).toEqual({ status: 'invalid', message: ENDED_BY_NEEDED_MESSAGE })
    expect(await cancel('supplier')).toEqual({ status: 'invalid', message: COMPANY_ENDING_WAITS_MESSAGE })
    expect(await statusOf(t)).toBe('signed')
    expect(await cancel('customer')).toEqual({ status: 'saved' })
    expect(await statusOf(t)).toBe('cancelled')
  })

  it('ett avtal som inte är tecknat får avbrytas utan fråga', async () => {
    const t = contracts.open
    expect(await saveContractEventAction(form({ customer_id: t.customer, customer_contract_id: t.contract, event_type: 'cancelled' }))).toEqual({ status: 'saved' })
  })

  it('kundrelationen avslutas inte av bolaget, men av kunden', async () => {
    const t = contracts.close
    const close = (endedBy?: string) => closeCustomerLifecycleAction(IDLE_CUSTOMER_ACTION_STATE, form({ customer_id: t.customer, confirm_close: 'AVSLUTA', lifecycle_mode: 'terminate', ...(endedBy ? { ended_by: endedBy } : {}) }))
    expect(await close()).toEqual({ status: 'error', code: 'company_ending_waits', message: ENDED_BY_NEEDED_MESSAGE })
    expect(await close('supplier')).toMatchObject({ code: 'company_ending_waits', message: COMPANY_ENDING_WAITS_MESSAGE })
    expect(await statusOf(t)).toBe('signed')
    expect(await close('customer')).toMatchObject({ status: 'success' })
  })

  it('arkivering är ingen omväg', async () => {
    const t = contracts.archive
    const archive = (endedBy?: string) => archiveCustomerAction(IDLE_CUSTOMER_ACTION_STATE, form({ customer_id: t.customer, confirm_archive: 'ARKIVERA', ...(endedBy ? { ended_by: endedBy } : {}) }))
    expect(await archive()).toMatchObject({ status: 'error', code: 'company_ending_waits' })
    expect(await statusOf(t)).toBe('signed')
    expect(await archive('switch')).toMatchObject({ status: 'success' })
  })

  it.each(['rejected', 'cancelled'])('beslutet %s om ett tecknat avtal registreras inte', async (decision) => {
    const t = contracts.reject
    expect(await redirectOf(() => registerCustomerLifecycleDecisionAction(form({ customer_id: t.customer, decision_type: decision, scope_target: 'customer:', reason: 'prov', confirmed: 'true', received_channel: 'phone' }))))
      .toBe(`/admin/customers/${t.customer}?tab=lifecycle-decisions&decision=waits#lifecycle-decisions`)
    expect(await statusOf(t)).toBe('signed')
  })

  it('testmiljöbolaget avslutar som i dag, och fel bolag får inget svar om en annan kunds avtal', async () => {
    const t = contracts.test
    expect(await saveContractEventAction(form({ customer_id: t.customer, customer_contract_id: t.contract, event_type: 'cancelled' }))).toEqual({ status: 'saved' })
    expect(await getNewBusinessWait({ companyId: CLIENT_B, customerId: contracts.link.customer, contractId: contracts.link.contract, action: 'contract_sign' })).toEqual({ held: true, waiting: null })
  })
})

describe('när testet är godkänt', () => {
  it('inget går vidare innan', async () => {
    expect(await releaseWaitingNewBusiness()).toEqual({ processed: 0, results: [] })
  })

  it('länken tecknas, webbansökan fortsätter en gång och uppsägningen blir en uppgift', async () => {
    await approveFully(io.db, [CLIENT_A, CLIENT_B])
    const first = await releaseWaitingNewBusiness()
    expect(first.results.map(row => row.status).sort()).toEqual(['done', 'done', 'needs_handler', 'ready'])
    expect([await statusOf(contracts.link), await statusOf(contracts.web), await statusOf(contracts.end)]).toEqual(['signed', 'signed', 'signed'])
    expect(await page(contracts.link)).toContain('Avtalet är signerat')
    // Hos handläggaren: kunden får veta att bolaget hör av sig.
    const late = await page(contracts.late)
    expect(late).toContain('behöver gå igenom avtalet innan det kan tecknas, och hör av sig till dig.')
    expect(late).not.toContain('Du behöver inte göra något mer')
    const application = (await io.db.query<{ status: string; next_step: string; response_payload: Record<string, unknown> }>('select status,next_step,response_payload from website_customer_applications where id=$1', [contracts.web.application])).rows[0]
    expect(application).toMatchObject({ status: 'processing', next_step: 'automatic_processing', response_payload: { status: 'accepted', contract_status: 'signed', can_send_agreement_confirmation: true } })
    expect(Date.parse(String(application.response_payload.signed_at))).toBeGreaterThan(Date.parse('2026-12-02'))
    expect(publicWebsiteCustomerApplicationData(application.response_payload, CLIENT_B)).toMatchObject({ checkout: { outcome: 'agreement_signed' } })
    expect(await value(`select count(*)::int as value from customer_operation_jobs where company_id=$1 and job_type='customer_application_continuation'`, [CLIENT_B])).toBe(1)
    expect(await waitingStatus(contracts.end)).toBe('ready')
    expect(await releaseWaitingNewBusiness()).toEqual({ processed: 0, results: [] })
  })

  it('kundkortets avslut frågar inte längre', async () => {
    const t = contracts.reject
    expect(await saveContractEventAction(form({ customer_id: t.customer, customer_contract_id: t.contract, event_type: 'cancelled' }))).toEqual({ status: 'saved' })
  })
})
