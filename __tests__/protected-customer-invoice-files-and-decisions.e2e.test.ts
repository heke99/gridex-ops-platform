// R19: en kund med skyddade personuppgifter. Fakturan och kreditnotan har fakturans id, som
// gridex_protected_file_access_v1 inte kände före 20261224999999, och besluten under "Kontrollera kund" ger åtkomst
// till kunden. Samlingsfakturan provas i kundresan-samlingsfaktura-fil.e2e.test.ts. Hela migreringskedjan, riktiga rutter och åtgärder, riktiga id:n och två bolag.
import { NextRequest } from 'next/server'
import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'
import { signedCustomer } from './helpers/kundresan/anger'
import { account, employ } from './helpers/kundresan/bolag'
import { receiveDays } from './helpers/kundresan/ediel'
import { connectInvoicing, deliverFile, invoiceMonth, invoices, lockSpotMonth } from './helpers/kundresan/faktura'
import { form, go, runCustomerCron, startJourney } from './helpers/kundresan/resa'
import { creditInvoice, sendQueuedMail, startSupply } from './helpers/kundresan/stationer'

type Row = Record<string, unknown>
const FILE_ONLY_HANDLER = 'Filen kan bara öppnas och lämnas över av en behörig handläggare.'

it('skyddad kunds fakturor, portalinloggning och kundkoppling kräver behörig handläggare', async () => {
  const j = await startJourney('2027-01-04T08:00:00Z')
  const { company } = await signedCustomer(j, '2027-01-23', true)
  const co = company.companyId
  const supply = await startSupply(j, company, 'private', '2027-01-23', '2027-01-09T10:00:00Z')
  await runCustomerCron(); await sendQueuedMail()
  await j.stack.setClock('2027-02-03T08:00:00Z'); await runCustomerCron()
  await receiveDays(supply, 2027, 1, [23, 24, 25, 26, 27, 28, 29, 30, 31])
  await connectInvoicing(j, company, 'production'); await lockSpotMonth(company, '2027-01')
  await deliverFile(j, company, (await invoiceMonth(j, company, '2027-01')).fileId)
  const [invoice] = await invoices(j, supply)
  const noteId = String((await creditInvoice(j, company, invoice.id)).body.credit_note_id)

  const query = (sql: string, values: unknown[] = []) => j.stack.query<Row>(sql, values)
  const customer = supply.customerId
  const agent = await employ(j, co, 'agent@kundresan.example', 'Agent', 'customer_service_manager')
  const handler = await employ(j, co, 'handlaggare@kundresan.example', 'Handläggare', 'customer_service_manager')
  const [{ id: other }] = await query(`insert into public.companies(name, slug, status) values ('Andra El AB', 'andra-el', 'active') returning id`)
  const outsider = await employ(j, String(other), 'agent@andra.example', 'Agent i annat bolag', 'customer_service_manager')
  for (const [companyId, user] of [[co, handler], [other, outsider]]) {
    await query(`insert into public.user_permissions(company_id, user_id, permission_id, permission_key, effect, status, is_active) select $1, $2, id, key, 'allow', 'active', true from public.permissions where key = 'customers.protected_identity.manage'`, [companyId, user])
  }

  const invoicePdf = await import('@/app/api/internal/invoices/[id]/pdf/route')
  const creditPdf = await import('@/app/api/internal/invoices/[id]/credit/[noteId]/route')
  const files = async () => {
    const answers = [
      await invoicePdf.GET(new NextRequest('https://ops.example.invalid/x'), { params: Promise.resolve({ id: invoice.id }) }),
      await creditPdf.GET(new NextRequest('https://ops.example.invalid/x'), { params: Promise.resolve({ id: invoice.id, noteId }) }),
    ]
    return Promise.all(answers.map(async (response) => [response.status, response.status === 200 ? response.headers.get('content-type') : (await response.json() as Row).error]))
  }
  const log = async (user: string) => (await query(`select action, count(*)::int n from public.audit_logs where company_id = $1 and actor_user_id = $2 and action like 'protected_identity.%' group by 1 order by 1`, [co, user])).map((row) => `${row.action}:${row.n}`)

  const { default: InvoicePage } = await import('@/app/admin/billing/invoices/[id]/page')
  const [{ item }] = await query('select invoice_export_item_id item from public.customer_invoices where id = $1', [invoice.id])
  const pageTitle = async (id: unknown) => (await InvoicePage({ params: Promise.resolve({ id: String(id) }) }) as { props: { title?: string } }).props.title
  const fileAccess = async (id: unknown, user = agent, companyId: unknown = co) => ((await query(`select public.gridex_protected_file_access_v1($1, $2, $3, 'invoice') a`, [companyId, user, id]))[0].a as Row).access

  // Innan kunden är skyddad öppnar kundtjänst båda filerna.
  const open = [[200, 'application/pdf'], [200, 'application/pdf']]
  await j.actAs(agent, co)
  expect(await files()).toEqual(open)

  await query(`insert into public.customer_protected_identities(company_id, customer_id, evidence_reference, evidence_date, registered_by) values ($1, $2, 'intyg', '2027-01-01', $3)`, [co, customer, company.admin])
  expect(await files()).toEqual([[403, FILE_ONLY_HANDLER], [403, FILE_ONLY_HANDLER]])
  expect(await log(agent)).toEqual(['protected_identity.invoice_denied:2'])
  await j.actAs(handler, co)
  expect(await files()).toEqual(open)
  expect(await log(handler)).toEqual(['protected_identity.invoice_viewed:2'])
  await j.actAs(outsider, String(other))
  expect((await files()).map(([status]) => status)).toEqual([404, 404])

  // Inloggning från en webbansökan: varken godkännande eller nekande utan behörigheten, i koden och i databasen.
  const { decideCustomerMatchReviewAction, decideWebsitePortalClaimAction } = await import('@/app/admin/customers/match-reviews/actions')
  const intruder = await account(j, 'okand@prov.example', 'Okänd')
  const claim = async (external: string) => String((await query(`insert into public.customer_portal_claims(company_id, customer_id, user_id, claim_type, status, user_email, match_method, metadata)
    values ($1, $2, $3, 'website_application', 'pending', 'okand@prov.example', 'website_application', $4::jsonb) returning id`, [co, customer, intruder, JSON.stringify({ application_id: randomUUID(), external_customer_id: external })]))[0].id)
  const claimId = await claim('ext-1')
  const decideClaim = (id: string, decision: string, companyId = co) => go(decideWebsitePortalClaimAction(form({ companyId, claimId: id, decision, reason: 'Kontrollerad', identityChecked: 'yes' })))
  const access = () => query(`select (select count(*) from public.customer_portal_accounts where portal_user_id = $1)::int accounts, (select count(*) from public.customer_portal_identities where auth_user_id = $1)::int identities,
    (select status from public.customer_portal_claims where id = $2) claim`, [intruder, claimId])
  await j.actAs(agent, co)
  for (const decision of ['approve', 'reject']) {
    expect(await decideClaim(claimId, decision)).toBe('/admin/customers/match-reviews?fel=portal_claim_protected_customer')
    await expect(query('select public.gridex_decide_website_portal_claim_v1($1, $2, $3, $4, $5)', [co, claimId, decision, agent, 'Direkt'])).rejects.toThrow('portal_claim_protected_customer')
  }
  expect(await access()).toEqual([{ accounts: 0, identities: 0, claim: 'pending' }])
  expect(await log(agent)).toEqual(['protected_identity.card_denied:2', 'protected_identity.invoice_denied:2'])
  await j.actAs(outsider, String(other))
  expect(await decideClaim(claimId, 'approve', String(other))).toContain('fel=portal_claim_not_found')

  // Kontrollera kund: koppla, skapa och avvisa när den skyddade kunden är en av träffarna.
  const operation = String((await query(`insert into public.customer_onboarding_operations(company_id, channel, idempotency_key, correlation_id, status, command_snapshot) values ($1, 'external_contract', $2, gen_random_uuid(), 'ambiguous_customer_match', '{}') returning id`, [co, `external_contract:${randomUUID()}`]))[0].id)
  const reviewCase = String((await query(`insert into public.customer_match_review_cases(company_id, onboarding_operation_id, candidate_customer_ids) values ($1, $2, array[$3::uuid]) returning id`, [co, operation, customer]))[0].id)
  await j.actAs(agent, co)
  for (const decision of ['link_customer', 'create_separate', 'reject']) {
    expect(await go(decideCustomerMatchReviewAction(form({ companyId: co, caseId: reviewCase, decision, reason: 'Kontrollerad', identityVerified: 'yes', ...(decision === 'link_customer' ? { selectedCustomerId: customer } : {}) }))))
      .toBe('/admin/customers/match-reviews?fel=match_review_protected_customer')
  }
  const resolve = (actor: string) => query(`select public.gridex_resolve_customer_match_review_case_v2($1, $2, 'link_customer', $3, $4, 'Direkt')`, [co, reviewCase, customer, actor])
  await expect(resolve(agent)).rejects.toThrow('match_review_protected_customer')
  await expect(resolve(outsider)).rejects.toThrow('match_review_protected_customer')
  await expect(query(`update public.customer_match_review_cases set status = 'rejected' where id = $1`, [reviewCase])).rejects.toThrow('match_review_protected_customer')
  expect(await query('select status, resolved_customer_id from public.customer_match_review_cases where id = $1', [reviewCase])).toEqual([{ status: 'open', resolved_customer_id: null }])

  // Den som har behörigheten beslutar som förut.
  await resolve(handler)
  await j.actAs(handler, co)
  expect(await decideClaim(claimId, 'approve')).toBe('/admin/customers/match-reviews?klart=portal_approve')
  expect(await access()).toEqual([{ accounts: 1, identities: 1, claim: 'approved' }])
  const second = await claim('ext-2')
  expect(await decideClaim(second, 'reject')).toBe('/admin/customers/match-reviews?klart=portal_reject')

  // Databasens uppslag av filens kund känner både fakturan, kreditnotan och exportposten; ett okänt fakturaid är aldrig fritt.
  await j.actAs(agent, co)
  for (const id of [invoice.id, noteId, item]) expect([await fileAccess(id), await pageTitle(id)]).toEqual(['denied', 'Fakturan är begränsad'])
  expect([await fileAccess(randomUUID()), await fileAccess(invoice.id, outsider, other), await fileAccess(noteId, outsider, other)]).toEqual(['denied', 'denied', 'denied'])

  // En kund som inte är skyddad beslutas av kundtjänst som förut.
  await query('update public.customer_protected_identities set revoked_at = now(), revoked_by = $2, revoke_reason = $3 where customer_id = $1', [customer, company.admin, 'Upphört'])
  await j.actAs(agent, co)
  expect(await decideClaim(await claim('ext-3'), 'reject')).toBe('/admin/customers/match-reviews?klart=portal_reject')
  await j.stack.close()
}, 900_000)
