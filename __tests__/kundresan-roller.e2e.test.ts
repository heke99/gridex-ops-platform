import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { afterResponse, form, go, runCustomerCron, startJourney, type Journey } from './helpers/kundresan/resa'
import { employ, type Company } from './helpers/kundresan/bolag'
import { registerByStaff } from './helpers/kundresan/kund'
import { activeCompany, ADDRESS, CUSTOMERS, registerSigned, START, type Offers } from './helpers/kundresan/stationer'

/** Ägarbeslut 2026-12-22, kört i den riktiga databasen med rollernas behörigheter i ops-dev och ingen personlig behörighet. */
const SELLERS = ['sales_manager', 'customer_service_agent', 'customer_service_manager', 'owner', 'company_admin']
const FINANCE = ['owner', 'company_admin']
const PRIVATE = ['198112189876', '197001011118', '198103122225', '198204133337', '198305144449']
const BUSINESS = ['556036-0793', '556012-5790', '556074-3212', '556056-6258', '556016-0680']
const FACILITIES = ['735123456789000105', '735123456789000112', '735123456789000129', '735123456789000136', '735123456789000143']
const FORBIDDEN = ['communication.write', 'ediel.production.activate', 'contracts.create', 'contracts.edit_draft', 'contracts.create_version', 'contracts.publish', 'pricing.write', 'pricing.publish', 'billing_adjustment.full_credit_decide', 'billing_underlay.write', 'users.write', 'roles.manage', 'tenants.write']
type Refusal = { status: string; message?: string; fieldErrors?: Record<string, string>; createdCustomerId?: string }

describe('rollerna i kundresan', () => {
  let j: Journey, company: Company, offers: Offers, otherCompany: string
  const people: Record<string, string> = {}
  const contracts: Record<string, { customerId: string; contractId: string }> = {}, signedContracts: typeof contracts = {}
  beforeAll(async () => {
    j = await startJourney('2027-01-04T08:00:00Z')
    ;({ company, offers } = await activeCompany(j))
    for (const role of [...SELLERS, 'finance_readonly']) people[role] = await employ(j, company.companyId, `${role}@kundresan.example`, role, role)
    ;[{ id: otherCompany }] = await j.stack.query<{ id: string }>(`insert into public.companies(name, slug, status, is_active) values ('Annat El AB', 'annat-el', 'active', true) returning id`)
    await j.stack.failures()
  }, 400_000)
  afterAll(async () => { await j?.stack.close() })

  const may = async (actor: string, permission: string, companyId = company.companyId) =>
    (await j.stack.query<{ ok: boolean }>('select public.gridex_actor_has_company_permission($1,$2,$3) as ok', [actor, companyId, permission]))[0].ok
  const refused = async (sql: string, values: unknown[]) => j.stack.query(sql, values).then(() => 'tilläts', (error: Error) => error.message)
  /** Som personens egen inloggning mot tabellerna, med radskyddet på. */
  const asPerson = async (role: string) => {
    await j.actAs(people[role], company.companyId)
    return (await import('@/lib/supabase/server')).createSupabaseServerClient()
  }

  it.each(SELLERS.map((role, n) => [role, n] as const))('%s registrerar signerat avtal, skickar länk två gånger och startar bytet', async (role, n) => {
    const seller = { ...company, seller: people[role] }
    const signed = await registerSigned(j, seller, offers, 'business', START, { orgNumber: BUSINESS[n], phone: `070123410${n}`, facilityId: FACILITIES[n], meterPointId: FACILITIES[n], companyName: `Firma ${n}`, email: `f${n}@kund.example` }) as unknown as Refusal & { createdContractId: string }
    expect(signed).toMatchObject({ status: 'success', message: expect.stringContaining('Dokument sparade: signerad fullmakt, signerat avtal') })
    const [contract] = await j.stack.query(`select status, created_by, signed_at is not null as signed from public.customer_contracts where id = $1`, [signed.createdContractId])
    expect(contract).toMatchObject({ signed: true })
    expect(await j.stack.query(`select distinct created_by from public.customer_authorization_documents where customer_id = $1`, [signed.createdCustomerId])).toEqual([{ created_by: people[role] }])

    signedContracts[role] = { customerId: signed.createdCustomerId!, contractId: signed.createdContractId }

    const link = await registerByStaff(j, seller, { ...CUSTOMERS.private.form, personalNumber: PRIVATE[n], ...ADDRESS, street: `Väg ${n}`, email: `p${n}@kund.example`, invoiceEmail: `p${n}@kund.example`, phone: `070123420${n}`,
      annualConsumptionKwh: '8000', contractOfferId: offers.private, contractStartDate: START, moveInDate: START, contractSigningMethod: 'send_for_signing', sales_channel: 'distance_customer_initiative', sales_withdrawal_information: 'yes' }) as unknown as Refusal & { createdContractId: string }
    await afterResponse()
    expect(link).toMatchObject({ status: 'success', signingLinkStatus: 'sent' })
    contracts[role] = { customerId: link.createdCustomerId!, contractId: link.createdContractId }
    const requests = () => j.stack.query<{ id: string }>(`select id from public.customer_contract_signature_requests where customer_contract_id = $1 order by created_at desc`, [link.createdContractId])
    const [first] = await requests()
    const { sendContractSignatureLinkAction } = await import('@/app/admin/customers/[id]/contracts/[contractId]/signature/actions')
    await j.actAs(people[role], company.companyId)
    const again = await go(sendContractSignatureLinkAction(form({ customer_id: link.createdCustomerId!, contract_id: link.createdContractId, recipient_email: `p${n}@kund.example`, signature_command_id: randomUUID(), expected_signature_request_id: first.id,
      sales_channel: 'distance_customer_initiative', sales_withdrawal_information: 'yes' })))
    expect(again).toContain('sent=1')
    expect((await requests()).length).toBe(2)

    await runCustomerCron()
    const jobs = await j.stack.query<{ job_type: string; last_error: string | null; result: { reason_code?: string; switch_request_id?: string } }>(`select job_type, last_error, result from public.customer_operation_jobs where created_by = $1 and job_type = 'start_supplier_switch'`, [people[role]])
    expect(jobs).toHaveLength(1)
    // Riggens bolag är inte aktiverat för skarp Ediel; bytesärendet skapas ändå och stannar där, inte på behörighet.
    expect(jobs[0]).toMatchObject({ last_error: null, result: { reason_code: 'production_not_activated', switch_request_id: expect.any(String) } })
    const db = await asPerson(role)
    const seen = await db.from('supplier_switch_requests').select('id').eq('id', jobs[0].result.switch_request_id!)
    expect(seen.data).toHaveLength(1)
  }, 200_000)

  it('anläggningsuppgifterna följer med när en kundtjänsthandläggare fyller i dem', async () => {
    const { customerId, contractId } = contracts.customer_service_agent
    const call = (actor: string, companyId = company.companyId) => refused(`select public.gridex_register_contract_facility_values_v1($1,$2,$3,$4,'{"facility_id":"735123456789000150"}'::jsonb,null)`, [companyId, customerId, contractId, actor])
    expect(await call(people.finance_readonly)).toBe('contract_facility_permission_denied')
    expect(await call(people.customer_service_agent, otherCompany)).toBe('contract_facility_permission_denied')
    expect(await call(people.customer_service_agent)).toBe('tilläts')
  })

  it('behörigheterna som nekas finns på riktigt', async () => {
    const found = await j.stack.query<{ key: string }>('select key from public.permissions where is_active and key = any(select jsonb_array_elements_text($1::jsonb))', [JSON.stringify(FORBIDDEN)])
    expect(found.map(row => row.key).sort()).toEqual([...FORBIDDEN].sort())
  })

  it.each(['sales_manager', 'customer_service_agent', 'customer_service_manager'])('%s nekas av åtgärderna för priser, mallar, inkommande Ediel, certifikat, larm och kredit', async (role) => {
    await j.actAs(people[role], company.companyId)
    const { publishContractVersionAction } = await import('@/app/admin/contracts/actions')
    const templates = await import('@/app/admin/company-settings/avtalsmallar/actions')
    const overview = await import('@/lib/contract-template-editor/overview')
    const { approveEdielInboundCaseAction } = await import('@/app/admin/ediel/actions.part-5')
    const { proposeTrustEditionAction } = await import('@/app/admin/ediel/certificate-trust/actions')
    const { decideCrlSourceAction } = await import('@/app/admin/ediel/certificate-trust/certificates/actions')
    const { invoicePaymentAction } = await import('@/app/admin/billing/invoice-payment-actions')
    const { rebillAction } = await import('@/app/admin/billing/rebill-actions')
    const { decideCustomerRefundAction } = await import('@/app/admin/customers/[id]/customer-refund-actions')
    const attempt = (run: () => Promise<unknown>) => run().then((value) => JSON.stringify(value ?? 'tilläts'), (error: Error & { digest?: string }) => `${error.message} ${error.digest ?? ''}`)
    const before = await j.stack.query('select (select count(*)::int from public.contract_offers) as offers, (select count(*)::int from gridex_invoice_groups.manual_invoice_lines) as lines')
    const idle = { status: 'idle', message: null } as never
    const credit = form({ company_id: company.companyId, customer_id: contracts[role].customerId, invoice_id: randomUUID(), request_key: randomUUID(), decision: 'paid', reason: 'Prov' })
    const refusals = {
      pris: decodeURIComponent((await attempt(() => publishContractVersionAction(form({ id: offers.private, offer_id: offers.private, company_id: company.companyId })))).replaceAll('+', ' ')),
      mall: await attempt(() => templates.loadStarterContractTemplateAction((overview.CONTRACT_TEMPLATE_KEYS[0]) as never)),
      ediel: await attempt(() => approveEdielInboundCaseAction(form({ caseId: randomUUID() }))),
      certifikat: await attempt(() => proposeTrustEditionAction(form({}))),
      sparrlista: await attempt(() => decideCrlSourceAction(form({}))),
      betalning: await attempt(() => invoicePaymentAction(idle, credit)),
      omfakturering: await attempt(() => rebillAction(idle, credit)),
      aterbetalning: await attempt(() => decideCustomerRefundAction(idle, credit)),
    }
    const wrong = Object.entries(refusals).filter(([, answer]) => !/behörighet|Forbidden|Unauthorized|Bara bolagets ägare/i.test(answer))
    expect(wrong).toEqual([])
    expect(await j.stack.query('select (select count(*)::int from public.contract_offers) as offers, (select count(*)::int from gridex_invoice_groups.manual_invoice_lines) as lines')).toEqual(before)
    const { canOpenAdminHref } = await import('@/lib/admin/hrefAccess')
    const permissions = (await j.stack.query<{ p: string[] }>('select public.gridex_get_user_permissions_in_company($1,$2) as p', [people[role], company.companyId]))[0].p
    for (const path of ['/admin/ediel/certificate-trust', '/admin/ediel/certificate-trust/certificates', '/admin/ediel/transport-exception-alarms', '/admin/billing/full-credit-reviews', '/admin/roles', '/admin/pricing']) expect([path, canOpenAdminHref({ permissions, isPlatformAdmin: false } as never, path)]).toEqual([path, false])
  }, 60_000)

  it.each(['sales_manager', 'customer_service_agent', 'customer_service_manager'])('%s får inget utöver flödet', async (role) => {
    for (const permission of FORBIDDEN) expect([permission, await may(people[role], permission)]).toEqual([permission, false])
    expect(await may(people[role], 'customer_contracts.register', otherCompany)).toBe(false)
    const allowed = 'select public.gridex_customer_contract_registration_allowed_v1($1,$2,$3) as ok'
    expect(await j.stack.query(allowed, [people[role], company.companyId, contracts[role].contractId])).toEqual([{ ok: true }])
    expect(await j.stack.query(allowed, [people[role], otherCompany, contracts[role].contractId])).toEqual([{ ok: false }])

    // Eget pris: nekas innan något sparas.
    const before = await j.stack.query(`select count(*)::int as n from public.customers`)
    const own = await registerByStaff(j, { ...company, seller: people[role] }, { ...CUSTOMERS.private.form, personalNumber: '198406155559', ...ADDRESS, street: 'Egen väg 1', email: `eget-${role}@kund.example`, invoiceEmail: `eget-${role}@kund.example`, phone: '0701234399',
      annualConsumptionKwh: '8000', contractOfferId: offers.private, contractOverrideReason: 'Rabatt', overrideReason: 'Rabatt', contractStartDate: START, moveInDate: START, contractSigningMethod: 'send_for_signing', sales_channel: 'distance_customer_initiative', sales_withdrawal_information: 'yes' }).catch((error: Error) => ({ status: 'error', message: error.message })) as Refusal
    expect(JSON.stringify(own)).toContain('inte sätta ett eget pris')
    expect(await j.stack.query(`select count(*)::int as n from public.customers`)).toEqual(before)

    const db = await asPerson(role)
    const [target] = await j.stack.query<{ id: string }>('select id from public.contract_offers where id = $1', [offers.private])
    expect((await db.from('contract_offers').update({ name: 'Ändrat' }).eq('id', target.id).select('id')).data ?? []).toEqual([])
    expect((await db.from('user_roles').insert({ user_id: people[role], company_id: company.companyId, role: 'owner' })).error).toBeTruthy()
    const poa = (companyId: string) => db.from('powers_of_attorney').insert({ company_id: companyId, customer_id: contracts[role].customerId, status: 'draft' }).select('id')
    expect((await poa(otherCompany)).error).toBeTruthy()
    // Fullmakt och elnätsfaktura i det egna bolaget; ett signerat avtal bara genom registreringen, som prövar avtalet.
    const document = (companyId: string, type: string) => db.from('customer_authorization_documents').insert({ company_id: companyId, customer_id: contracts[role].customerId, document_type: type, status: 'uploaded', title: type, storage_bucket: 'customer-documents', file_path: `prov/${role}/${type}.pdf` }).select('id')
    for (const type of ['power_of_attorney', 'grid_invoice_suggested']) {
      expect([type, (await document(company.companyId, type)).error]).toEqual([type, null])
      expect((await document(otherCompany, type)).error).toBeTruthy()
    }
    expect((await document(company.companyId, 'complete_agreement')).error).toBeTruthy()
  }, 200_000)

  it('sälj och kundtjänst får inte ändra villkoren i ett publicerat erbjudande; ett oförändrat värde är ingen ändring', async () => {
    const values = (more: Record<string, string>) => ({ ...CUSTOMERS.private.form, personalNumber: '198406155559', ...ADDRESS, street: 'Villkorsvägen 1', email: 'villkor@kund.example', invoiceEmail: 'villkor@kund.example', phone: '0701234377', annualConsumptionKwh: '8000',
      contractOfferId: offers.private, contractStartDate: START, moveInDate: START, contractSigningMethod: 'send_for_signing', sales_channel: 'distance_customer_initiative', sales_withdrawal_information: 'yes', ...more })
    const register = async (more: Record<string, string>) => await registerByStaff(j, { ...company, seller: people.customer_service_agent }, values(more)) as unknown as Refusal & { createdContractId: string }
    const count = () => j.stack.query(`select count(*)::int as n from public.customers`)
    const before = await count()
    for (const change of [{ bindingMonths: '36' }, { bindingMonths: '0' }, { noticeMonths: '3' }, { monthlyFeeSek: '1' }, { startFeeSek: '5' }, { breakFeeSek: '5' }] as Record<string, string>[]) {
      expect(await register(change), JSON.stringify(change)).toMatchObject({ status: 'error', fieldErrors: { overrideReason: 'Ange orsak när pris eller villkor ändras.' } })
      expect(JSON.stringify(await register({ ...change, overrideReason: 'Överenskommet' }))).toContain('egna villkor')
    }
    expect(await count()).toEqual(before)
    // Erbjudandets egna värden, så som formuläret fyller i dem.
    const same = await register({ bindingMonths: '6', noticeMonths: '1', monthlyFeeSek: '39' })
    expect(same).toMatchObject({ status: 'success', signingLinkStatus: 'sent' })
    const id = same.createdContractId
    const stored = async () => (await j.stack.query(`select source_type, binding_months, notice_months from public.customer_contracts where id = $1`, [id]))[0]
    expect(await stored()).toEqual({ source_type: 'catalog', binding_months: 6, notice_months: 1 })

    // Databasen prövar samma sak, vilken väg avtalet än har skapats.
    const allowed = (person: string) => refused(`with app as materialized (select set_config('request.jwt.claims', '{"role":"service_role"}', true)) select public.gridex_assert_customer_contract_registration_v1($1,$2,$3) from app`, [person, company.companyId, id])
    const agent = people.customer_service_agent, platform = company.admin
    expect(await allowed(agent)).toBe('tilläts')
    const [original] = await j.stack.query<{ row: Record<string, unknown> }>('select to_jsonb(c) as row from public.customer_contracts c where id = $1', [id])
    const changes: Record<string, string> = {
      binding_months: '36', notice_months: '3', auto_renew_enabled: 'false', auto_renew_term_months: '24', spot_markup_ore_per_kwh: '0.01', variable_fee_ore_per_kwh: '3', monthly_fee_sek: '1', start_fee_sek: '5', admin_fee_sek: '5', break_fee_sek: '500',
      fixed_price_ore_per_kwh: '10', discount_value: '10', discount_months: '3', ends_at: `'2027-12-31'`, optional_fee_lines: `'[{"name":"Rabatt","amount":-50,"unit":"sek_month"}]'`,
    }
    for (const [column, value] of Object.entries(changes)) {
      await j.stack.query(`update public.customer_contracts set ${column} = ${value} where id = $1`, [id])
      expect([column, await allowed(agent), await allowed(platform)]).toEqual([column, 'contract_own_price_permission_denied', 'tilläts'])
      await j.stack.query(`update public.customer_contracts c set ${column} = o.${column}${column === 'ends_at' ? '' : ', ends_at = o.ends_at'} from jsonb_populate_record(null::public.customer_contracts, $2::jsonb) o where c.id = $1`, [id, JSON.stringify(original.row)])
      expect([column, await allowed(agent)]).toEqual([column, 'tilläts'])
    }
    await j.stack.query(`update public.customer_contracts set notice_months = null, notice_days = 10 where id = $1`, [id])
    expect(await allowed(agent)).toBe('contract_own_price_permission_denied')

    // Den som har contracts.create får ändra, med orsak.
    const own = await registerByStaff(j, { ...company, seller: company.admin }, values({ personalNumber: '199001012385', street: 'Villkorsvägen 2', email: 'v2@kund.example', invoiceEmail: 'v2@kund.example', phone: '0701234378', bindingMonths: '12', overrideReason: 'Överenskommet' })) as unknown as Refusal & { createdContractId: string }
    expect(own).toMatchObject({ status: 'success', signingLinkStatus: 'sent' })
    expect(await j.stack.query(`select source_type, binding_months from public.customer_contracts where id = $1`, [own.createdContractId])).toEqual([{ source_type: 'manual_override', binding_months: 12 }])
  }, 300_000)

  it('avtal från kundkortet: slutdatum och ändrad förlängning är egna villkor', async () => {
    const { createContractFromOfferAction } = await import('@/components/admin/customers/contracts/actions')
    const customerId = contracts.sales_manager.customerId
    const [site] = await j.stack.query<{ id: string }>(`update public.customer_sites set price_area_code = 'SE3' where customer_id = $1 returning id`, [customerId])
    const create = async (role: string, more: Record<string, string>) => {
      await j.actAs(role === 'platform' ? company.admin : people[role], company.companyId)
      return createContractFromOfferAction(form({ customer_id: customerId, site_id: site.id, contract_offer_id: offers.private, signing_method: 'draft', starts_at: START, ...more })).then((value) => value ?? 'skapat', (error: Error & { digest?: string }) => `${error.message} ${error.digest ?? ''}`)
    }
    expect(JSON.stringify(await create('sales_manager', { ends_at: '2027-12-31', override_reason: 'Prov' }))).toContain('inte ändra villkoren')
    expect(JSON.stringify(await create('platform', { ends_at: '2027-12-31' }))).toContain('Ange orsak när slutdatum')
  })

  it('sälj och kundtjänst nekas certifikat, transportlarm och manuella fakturarader i sidvakt och åtgärd', async () => {
    const { requireAdminActionAccess } = await import('@/lib/admin/guards')
    const { EDIEL_TRUST_ADMIN_REQUIREMENT } = await import('@/lib/admin/accessModel')
    const { createManualInvoiceLineAction } = await import('@/app/admin/customers/[id]/manual-invoice-line-actions')
    for (const role of SELLERS) {
      await j.actAs(people[role], company.companyId)
      await expect(requireAdminActionAccess(EDIEL_TRUST_ADMIN_REQUIREMENT), role).rejects.toThrow()
      if (FINANCE.includes(role)) continue
      expect(await createManualInvoiceLineAction({ status: 'idle' } as never, form({ customer_id: contracts[role].customerId, company_id: company.companyId })), role)
        .toEqual({ status: 'error', message: 'Du saknar behörighet till manuella fakturarader i bolaget.' })
    }
  })

  it('kundtjänsthandläggaren registrerar kunder men får inte ändra, slå ihop eller importera dem', async () => {
    expect(await may(people.customer_service_agent, 'customers.write')).toBe(false)
    await j.actAs(people.customer_service_agent, company.companyId)
    const { requireAdminActionAccess } = await import('@/lib/admin/guards')
    const { CUSTOMER_MERGE_ACCESS } = await import('@/lib/customers/mergeAccess')
    const { requireAdminCustomerIntakeContext } = await import('@/lib/customers/adminIntakeScope')
    await expect(requireAdminActionAccess(CUSTOMER_MERGE_ACCESS)).rejects.toThrow()
    await expect(requireAdminCustomerIntakeContext()).rejects.toThrow()
  })

  it('ägaren lägger till en manuell fakturarad och bolagsadministratören godkänner den', async () => {
    const { createManualInvoiceLineAction, decideManualInvoiceLineAction } = await import('@/app/admin/customers/[id]/manual-invoice-line-actions')
    const { customerId, contractId } = signedContracts.sales_manager
    const target = { customer_id: customerId, company_id: company.companyId }
    await j.actAs(people.owner, company.companyId)
    expect(await createManualInvoiceLineAction({ status: 'idle' } as never, form({ ...target, contract_id: contractId, request_key: randomUUID(), kind: 'deduction', description: 'Prisavdrag', amount_ex_vat: '100', vat_rate: '0.25', reason: 'Överenskommet med kunden' })))
      .toEqual({ status: 'success', message: 'Raden är sparad och väntar på att en annan person attesterar den.' })
    const [{ id }] = await j.stack.query<{ id: string }>('select id from gridex_invoice_groups.manual_invoice_lines where customer_id = $1', [customerId])
    const approve = () => decideManualInvoiceLineAction({ status: 'idle' } as never, form({ ...target, line_id: id, decision: 'approved' }))
    expect(await approve(), 'den som lade till raden får inte godkänna den').toMatchObject({ status: 'error' })
    await j.actAs(people.company_admin, company.companyId)
    expect(await approve()).toMatchObject({ status: 'success' })
  })

  it('bara ägare och bolagsadministratör får kreditera; en personlig behörighet fungerar fortfarande', async () => {
    const finance = async (actor: string, companyId = company.companyId) => (await j.stack.query<{ ok: boolean }>('select gridex_invoice_groups.full_credit_finance_actor_v1($1,$2) as ok', [companyId, actor]))[0].ok
    for (const role of [...SELLERS, 'finance_readonly']) {
      const allowed = FINANCE.includes(role)
      expect([role, await finance(people[role]), await may(people[role], 'billing_adjustment.full_credit_decide'), await may(people[role], 'billing_underlay.write')]).toEqual([role, allowed, allowed, allowed])
      expect([role, await finance(people[role], otherCompany), await may(people[role], 'billing_underlay.write', otherCompany)]).toEqual([role, false, false])
    }
    // Plattformens administratör saknar roll i bolaget och får inte fatta ekonomibeslutet.
    expect(await finance(company.admin)).toBe(false)
    const personal = (effect: string, actor: string) => j.stack.query(`insert into public.user_permissions(user_id, company_id, permission_id, effect, status, is_active) select $1, $2, id, $3, 'active', true from public.permissions where key = 'billing_adjustment.full_credit_decide'`, [actor, company.companyId, effect])
    await personal('allow', people.finance_readonly)
    expect(await finance(people.finance_readonly)).toBe(true)
    await personal('deny', people.owner)
    expect(await finance(people.owner)).toBe(false)
  })
})
