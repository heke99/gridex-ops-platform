import { randomUUID } from 'node:crypto'
import { form, go, type Journey } from './resa'

export const SUPPLIER_EDIEL = '41234', BRP_EDIEL = '99876', GRID_EDIEL = '61234', GRID_AREA = 'TES', GRID_MAIL = 'recipient@example.invalid'

export type Company = { companyId: string; admin: string; staff: string; seller: string; pricing: string; gridOwnerId: string; gridMarketActorId: string; switchRouteId: string; websiteKey?: string }

export async function account(j: Journey, email: string, name: string) {
  const [{ id }] = await j.stack.query<{ id: string }>(`insert into auth.users(id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    values (gen_random_uuid(), 'authenticated', 'authenticated', $1, now(), '{}', '{}', now(), now()) returning id`, [email])
  await j.stack.query(`insert into public.user_profiles(id, email, full_name, user_status) values ($1, $2, $3, 'active') on conflict (id) do update set full_name = excluded.full_name, user_status = 'active'`, [id, email, name])
  return id
}

/** Kontot får sin roll i bolaget, som när plattformen bjuder in en användare. */
export async function employ(j: Journey, companyId: string, email: string, name: string, role: string) {
  const id = await account(j, email, name)
  await j.stack.query(`insert into public.company_memberships(company_id, user_id, membership_role, role, role_key, status, is_active, accepted_at, joined_at)
    select $1, $2, membership_role, membership_role, role_key, 'active', true, now(), now() from public.canonical_tenant_access_role_mapping where role_key = $3`, [companyId, id, role])
  await j.stack.query(`insert into public.user_roles(user_id, company_id, role_id, role, status, is_active) select $2, $1, id, key, 'active', true from public.roles where key = $3`, [companyId, id, role])
  return id
}

export async function setupCompany(j: Journey): Promise<Company> {
  const admin = await account(j, 'plattform@example.invalid', 'Plattformens administratör')
  await j.stack.query(`insert into public.admin_users(user_id, role, is_active) values ($1, 'super_admin', true)`, [admin])
  const { ROLE_CATALOG } = await import('@/lib/rbac/catalog')
  await j.stack.query(`insert into public.roles(key, name, description, scope, is_system_role) select key, label, description, 'company', true from jsonb_to_recordset($1::jsonb) as r(key text, label text, description text, audience text)
    where audience = 'internal' on conflict do nothing`, [JSON.stringify(ROLE_CATALOG)])
  const { giveRolesTheirPermissions } = await import('./roller')
  await giveRolesTheirPermissions(j)

  await j.actAs(admin)
  const companies = await import('@/app/admin/companies/actions')
  const created = await companies.createCompanyAction({ ok: false, message: '' } as never, form({ name: 'Kundresan El AB', org_number: '556016-0680', slug: 'kundresan', customer_number_prefix: 'KR', primary_contact_name: 'Kim Test', primary_contact_email: 'kontakt@kundresan.example', phone: '0101234567', website: 'https://kundresan.example' }))
  if (!created.ok) throw new Error(created.message ?? 'bolaget skapades inte')
  const [{ id: companyId }] = await j.stack.query<{ id: string }>(`select id from public.companies where slug = 'kundresan'`)
  await j.actAs(admin, companyId)

  const profile = await import('@/app/admin/companies/[id]/company-profile-actions')
  const address = (prefix = '') => ({ [`${prefix}address_line_1`]: 'Testgatan 1', [`${prefix}postal_code`]: '111 22', [`${prefix}city`]: 'Stockholm', [`${prefix}country_code`]: 'SE' })
  await go(profile.saveCompanyProfileAction(form({ company_id: companyId, name: 'Kundresan El AB', legal_name: 'Kundresan El AB', org_number: '556016-0680', vat_number: 'SE556016068001', website: 'https://kundresan.example', customer_number_prefix: 'KR',
    primary_contact_name: 'Kim Test', primary_contact_email: 'kontakt@kundresan.example', support_email: 'kundservice@kundresan.example', phone: '0101234567', customer_service_hours: 'Vardagar 9–16', ...address(),
    complaints_contact_name: 'Klagomål', complaints_email: 'klagomal@kundresan.example', complaints_phone: '0101234567', ...address('complaints_'), complaints_description: 'Kontakta kundservice. Du kan vända dig till Allmänna reklamationsnämnden, arn.se.',
    data_protection_contact_name: 'Dataskydd', data_protection_email: 'dataskydd@kundresan.example', data_protection_phone: '0101234567', ...address('data_protection_'),
    billing_contact_email: 'faktura@kundresan.example', billing_contact_phone: '0101234567', ...address('billing_'), billing_terms_summary: 'Betalning 30 dagar efter att fakturan skickats.' })))
  await go(profile.reviewCompanyLegalProfileAction(form({ company_id: companyId })))

  const email = await import('@/app/admin/companies/[id]/email-actions')
  await go(email.saveCompanyEmailSettingsAction(form({ company_id: companyId, sender_name: 'Kundresan El', sender_email: 'kundservice@kundresan.example', reply_to_email: 'kundservice@kundresan.example', support_email: 'kundservice@kundresan.example', domain: 'kundresan.example' })))
  await go(email.startCompanyDomainVerificationAction(form({ company_id: companyId })))
  await go(email.checkCompanyDomainVerificationAction(form({ company_id: companyId })))

  const ediel = await import('@/app/admin/companies/[id]/ediel-actions')
  for (const environment of ['test', 'production']) {
    await go(ediel.saveCompanyEdielActorAction(form({ company_id: companyId, environment, actor_role: 'supplier', ediel_id: SUPPLIER_EDIEL, application_reference: '23-DDQ-PRODAT', is_active: 'on', valid_from: '2027-01-01' })))
    await go(ediel.saveCompanyBrpAction(form({ company_id: companyId, environment, brp_ediel_id: BRP_EDIEL, brp_name: 'Balansansvarig AB', is_default: 'on' })))
  }

  // Bolagets registrerade identitet i Ediels testmiljö (i drift: Svenska kraftnäts registrering, sedan "Ny elhandlare").
  const [{ id: supplierActor }] = await j.stack.query<{ id: string }>(`insert into public.platform_market_actors(name, status, match_status, visible_to_tenants) values ('Kundresan El AB', 'active', 'verified', true) returning id`)
  await j.stack.query(`insert into public.platform_actor_identifiers(actor_id, identifier_type, identifier_value, is_verified) values ($1, 'EdielId', $2, true)`, [supplierActor, SUPPLIER_EDIEL])
  await j.stack.query(`insert into public.platform_actor_roles(actor_id, actor_role, is_active) values ($1, 'electricity_supplier', true)`, [supplierActor])
  await j.stack.query(`insert into public.tenant_ediel_profiles(company_id, environment, market, is_enabled, valid_from) values ($1, 'test', 'electricity', true, '2027-01-01T00:00:00Z')`, [companyId])
  await j.stack.query(`insert into public.tenant_actor_roles(company_id, environment, actor_id, role_code, valid_from) values ($1, 'test', $2, 'electricity_supplier', '2027-01-01T00:00:00Z')`, [companyId, supplierActor])
  await j.stack.query(`insert into public.tenant_actor_identifiers(company_id, environment, actor_id, identifier_type, identifier_value, valid_from) values ($1, 'test', $2, 'EdielId', $3, '2027-01-01T00:00:00Z')`, [companyId, supplierActor, SUPPLIER_EDIEL])

  await j.stack.query(`update public.company_capabilities set enabled = true, readiness_status = 'ready' where company_id = $1 and capability_code = 'ediel_test'`, [companyId])

  const staff = await employ(j, companyId, 'handlaggare@kundresan.example', 'Hanna Handläggare', 'company_admin')
  // Kunderna registreras av en vanlig säljare; bolagets administratör sköter inställningarna.
  const seller = await employ(j, companyId, 'salj@kundresan.example', 'Sam Säljare', 'sales_manager')
  const pricing = await employ(j, companyId, 'pris@kundresan.example', 'Pia Prisansvarig', 'pricing_manager')
  return { companyId, admin, staff, seller, pricing, ...await registerGridOwner(j, companyId) }
}

/** Betalsätt (ellagen 9 kap. 29 §), F-skatt och fakturavillkor, sparade av bolagets egen personal. */
export async function connectCompany(j: Journey, c: Company) {
  await j.actAs(c.staff, c.companyId)
  const methods = form({ company_id: c.companyId, expected_version: 0 })
  methods.append('methods', 'bankgiro_ocr'); methods.append('methods', 'direct_debit')
  const { saveCompanyPaymentMethodsAction } = await import('@/app/admin/company-settings/betalsatt/actions')
  const paid = await saveCompanyPaymentMethodsAction({ ok: false, message: '' }, methods)
  if (!paid.ok) throw new Error(paid.message)
  const { saveCompanyFTaxAction } = await import('@/app/admin/company-settings/avsandare-och-f-skatt/actions')
  const tax = await saveCompanyFTaxAction({ ok: false, message: '' }, form({ company_id: c.companyId, f_tax_approved: 'yes', f_tax_approved_on: '2026-12-01', f_tax_verification_note: 'Kontrollerat hos Skatteverket' }))
  if (!tax.ok) throw new Error(tax.message)
  const { saveBillingSettingsAction } = await import('@/app/admin/billing/settings/actions')
  const billing = await saveBillingSettingsAction({ status: 'idle' } as never, form({ expected_company_id: c.companyId, expected_revision: 0, payment_terms_due_days: 30, distribution_method: 'customer_choice', ocr_policy: 'invoice_number', payment_reference_policy: 'ocr' }))
  if (billing.status !== 'saved') throw new Error(JSON.stringify(billing))

}

/** Plattformens drift: automationens konto och hemlighet samt den manuella brevlådan mot nätägare. */
export async function preparePlatformOperations(j: Journey, c: Company) {
  process.env.GRIDEX_AUTOMATION_USER_ID = await employ(j, c.companyId, 'automation@example.invalid', 'Automation', 'operations_manager')
  process.env.CRON_SECRET = 'kundresan-cron'
  await j.actAs(c.admin, c.companyId)
  const { saveManualMailboxAction } = await import('@/app/admin/manual-mailboxes/actions')
  await go(saveManualMailboxAction(form({ mailbox_name: 'Nätägarkontakt', mailbox_type: 'facility_information_request', environment: 'production', from_email: 'natkontakt@ops.example.invalid', smtp_host: 'smtp.example.invalid', smtp_username: 'nat',
    imap_host: 'imap.example.invalid', imap_username: 'nat', imap_secure: 'on', smtp_secure: 'on', is_active: 'on', is_verified: 'on' })))
}

/**
 * Hemsidans anslutning. Medan bolaget är under uppsättning skapas den men får ingen nyckel, eftersom
 * API:t nekar bolaget; samma knapp efter aktiveringen ger nyckeln.
 */
export async function connectWebsite(j: Journey, c: Company) {
  await j.actAs(c.admin, c.companyId)
  const { createIntegrationApiClientAction } = await import('@/app/admin/platform/api-clients/actions')
  return createIntegrationApiClientAction({ ok: false } as never, form({ companyId: c.companyId, name: 'Hemsidan', allowedOrigins: 'https://kundresan.example', customerPortalUrl: 'https://kundresan.example/mina-sidor' }))
}

/** Adminens riktiga aktiveringsknapp. */
export async function requestActivation(j: Journey, c: Company) {
  await j.actAs(c.admin, c.companyId)
  const { setCompanyOperationalStatusAction } = await import('@/app/admin/companies/actions')
  return setCompanyOperationalStatusAction({ ok: false, message: '' } as never, form({ company_id: c.companyId, next_status: 'active', reason: 'Bolaget ska börja sälja' }))
}

/** Bolaget tas i drift. Aktiveringen i admin kräver Svenska kraftnäts godkända aktörsprov och eSett-anslutning (externa beslut). */
export async function activateCompany(j: Journey, c: Company) {
  await j.stack.query(`update public.companies set status = 'active' where id = $1`, [c.companyId])
}

/** Registret har en väg per meddelandefamilj, utan kod och utan uppgift om underadress, precis som i ops-dev.
 * Nätägaren i marknadsregistret och bolagets vägar till den (i drift: registerimport och Ediel-vägarna i admin). */
async function registerGridOwner(j: Journey, companyId: string) {
  const [{ id: gridMarketActorId }] = await j.stack.query<{ id: string }>(`insert into public.platform_market_actors(name, status, match_status, verified_at, visible_to_tenants) values ('Mellansjö Elnät AB', 'active', 'verified', now(), true) returning id`)
  await j.stack.query(`insert into public.platform_actor_identifiers(actor_id, identifier_type, identifier_value, is_verified) values ($1, 'EdielId', $2, true)`, [gridMarketActorId, GRID_EDIEL])
  await j.stack.query(`insert into public.platform_actor_roles(actor_id, actor_role, is_active) values ($1, 'grid_owner', true)`, [gridMarketActorId])
  await j.stack.query(`insert into public.platform_actor_routes(actor_id, message_family, environment, status, is_verified, application_reference, communication_type, communication_address, metadata)
    values ($1, 'PRODAT', 'production', 'active', true, null, 'email', $2, '{}')`, [gridMarketActorId, GRID_MAIL])
  await j.stack.query(`insert into public.platform_actor_certificates(actor_id, environment, purpose, status, fingerprint_sha256, ediel_id, valid_to, raw_certificate_pem) values ($1, 'production', 'encryption', 'valid', 'synthetic', $2, '2099-01-01', 'synthetic-readiness-only')`, [gridMarketActorId, GRID_EDIEL])
  const [{ id: gridOwnerId }] = await j.stack.query<{ id: string }>(`insert into public.grid_owners(company_id, name, ediel_id, environment, is_active, lifecycle_status, owner_code, email, technical_owner_only) values ($1, 'Mellansjö Elnät AB', $2, 'test', true, 'active', $3, $4, false) returning id`, [companyId, GRID_EDIEL, GRID_AREA, GRID_MAIL])
  // Registrets nätområde med sin nätägare och sitt elområde (i drift: Svenska kraftnäts import).
  const [{ id: registryOwnerId }] = await j.stack.query<{ id: string }>(`insert into public.platform_grid_owners(name, ediel_id, ops_grid_owner_id) values ('Mellansjö Elnät AB', $1, $2) returning id`, [GRID_EDIEL, gridOwnerId])
  await j.stack.query(`insert into public.platform_grid_areas(grid_area_code, grid_area_name, grid_owner_id, grid_owner_name, price_area) values ($1, 'Mellansjö', $2, 'Mellansjö Elnät AB', 'SE3')`, [GRID_AREA, registryOwnerId])
  const route = async (scope: string, family: string, code: string | null) => {
    const [{ id }] = await j.stack.query<{ id: string }>(`insert into public.communication_routes(company_id, route_name, target_system, route_scope, grid_owner_id, environment_type, is_active, target_email) values ($1, $2, 'ediel', $3, $4, 'bilateral_test', true, $5) returning id`, [companyId, `Mellansjö ${scope}`, scope, gridOwnerId, GRID_MAIL])
    await j.stack.query(`insert into public.ediel_route_profiles(company_id, communication_route_id, route_name, environment, message_standard, sender_ediel_id, receiver_ediel_id, application_reference, is_enabled, transport_security_mode, smtp_to, receiver_email, message_family, business_code)
      values ($1, $2, $3, 'test', 'edifact', $4, $5, '23-DDQ-PRODAT', true, 'unencrypted', $6, $6, $7, $8)`, [companyId, id, `Mellansjö ${scope}`, SUPPLIER_EDIEL, GRID_EDIEL, GRID_MAIL, family, code])
    return id
  }
  const switchRouteId = await route('supplier_switch', 'PRODAT', 'Z03')
  await j.stack.query(`insert into public.ediel_route_profiles(company_id, environment, route_name, message_family) values ($1, 'production', 'PRODAT', 'PRODAT'), ($1, 'production', 'UTILTS', 'UTILTS')`, [companyId])
  // Nätägaren saknar underadress i registret. Plattformens administratör bekräftar det med källa.
  const { bulkMaterializeOperationalRoutesAction, confirmBlankSubaddressAction } = await import('@/app/admin/ediel/route-readiness/actions')
  const [{ id: registryRouteId }] = await j.stack.query<{ id: string }>(`select id from public.platform_actor_routes where actor_id = $1`, [gridMarketActorId])
  await go(confirmBlankSubaddressAction(form({ platformActorRouteId: registryRouteId, sourceReference: 'Edielportalen 2027-01-04', reason: 'Fältet är tomt i portalen' })))
  // Plattformens egna kontroller läser registret ovan och avgör om nätägaren får användas.
  const { runGridOwnerReadinessCompletion, runGridOwnerVerificationBackfill } = await import('@/lib/grid-owners/verification')
  await runGridOwnerReadinessCompletion(); await runGridOwnerVerificationBackfill()
  // Plattformens knapp som gör registrets vägar till bolagets egna.
  await go(bulkMaterializeOperationalRoutesAction(form({ companyId, environment: 'production', messageFamily: 'PRODAT', mode: 'apply' })))
  return { gridOwnerId, gridMarketActorId, switchRouteId }
}

type Offer = { name: string; customerType: 'private' | 'business'; contractType: 'variable_monthly' | 'fixed'; bindingMonths: number; noticeMonths: number; renewalMonths: number | null; monthlyFee: number; markup?: number; fixedPrice?: number }
export async function publishOffer(j: Journey, c: Company, offer: Offer): Promise<string> {
  const contracts = await import('@/app/admin/contracts/actions')
  await j.actAs(c.pricing, c.companyId)
  const reference = `alt_${randomUUID().slice(0, 8)}`
  const target = await contractsRedirect(contracts.saveContractOfferAction({ status: 'idle', message: null }, form({
    company_id: c.companyId, name: offer.name, contract_type: offer.contractType, customer_type: offer.customerType, vat_rate: '25', price_areas: 'SE3', invoice_fee_sek: '0', terms_version: '2027-1',
    monthly_fee_sek: offer.monthlyFee, spot_markup_ore_per_kwh: offer.markup, default_binding_months: offer.bindingMonths, default_notice_months: offer.noticeMonths,
    automatic_renewal: offer.renewalMonths ? 'on' : null, automatic_renewal_term_months: offer.renewalMonths, power_of_attorney_mode: 'always_required', valid_from: '2027-01-01', spot_interval_resolution: 'monthly',
    price_options_json: JSON.stringify([{ price_option_reference: reference, option_code: reference, customer_name: offer.name, customer_type: offer.customerType, default: true, selection_required: false, contract_type: offer.contractType,
      binding_months: offer.bindingMonths, notice_months: offer.noticeMonths, auto_renew_enabled: offer.renewalMonths !== null, renewal_term_months: offer.renewalMonths, status: 'active', sort_order: 0, version_number: 1,
      area_prices: offer.fixedPrice ? [{ price_row_reference: `${reference}_se3`, price_area: 'SE3', amount: offer.fixedPrice, unit: 'ore_per_kwh' }] : [] }]),
    commercial_components_json: '[]', invoice_delivery_methods_json: '["email"]' })))
  const id = new URL(target, 'https://x.invalid').searchParams.get('edit_offer')!
  // I ops-dev har bara plattformens administratör contracts.publish; prisansvarig förbereder.
  await j.actAs(c.admin, c.companyId)
  await go(contracts.publishContractVersionAction(form({ company_id: c.companyId, id })))
  for (const channel of ['internal', 'website']) await go(contracts.publishContractChannelAction(form({ company_id: c.companyId, id, channel })))
  return id
}
async function contractsRedirect(run: Promise<{ status: string; message: string | null }>) {
  return go(run.then((state) => { if (state?.status === 'error') throw new Error(state.message ?? 'fel'); return state }))
}
export async function publishOffers(j: Journey, c: Company) {
  return {
    private: await publishOffer(j, c, { name: 'Rörligt hem', customerType: 'private', contractType: 'variable_monthly', bindingMonths: 6, noticeMonths: 1, renewalMonths: 6, monthlyFee: 39, markup: 5 }),
    business: await publishOffer(j, c, { name: 'Rörligt företag', customerType: 'business', contractType: 'variable_monthly', bindingMonths: 6, noticeMonths: 1, renewalMonths: 6, monthlyFee: 99, markup: 4 }),
  }
}
