// r4456 24.2. Inga databasanrop i användarresan. Id:n kommer från formulären.
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { renderToReadableStream } from 'react-dom/server'
import { applyForwardMigration } from './helpers/forwardMigration'
import { prepareFirstZ03Principal, recordEarlierTransport, signedSwitchJobs } from './helpers/firstZ03PrincipalFixture'
import { minimalPdf } from './helpers/minimalPdf'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { customerFiles, platform, principalRecipient, supplierId, transportId, users, acceptIncoming, useNativeTransportProof, advancePrincipalClock } from './helpers/newPrincipalPlatform'
import { APPROVER, REGISTRAR, SHARED_ADDRESS } from './helpers/newBusinessGateDatabase'
import { BUILD } from './helpers/productionActivationDatabase'
import { GRID, OTHER_GRID, BRP, OTHER_BRP } from './helpers/registeredSupplyBasisFixture'

const stack = createNativeRestStack()
const ownerGuide = process.env.GRIDEX_OWNER_GUIDE === '1'
const useCompanyScreens = process.env.GRIDEX_COMPANY_SCREENS === '1'
const boundary = vi.hoisted(() => ({
  after: [] as Array<() => Promise<void>>,
  inbox: [] as string[],
  recipient: 'digital@prov.example.invalid',
  acceptOnce: false, deliveries: [] as Buffer[], sent: vi.fn(async () => { throw Error('Ingen extern leverans i provet') }),
}))
vi.mock('server-only', () => ({}))
vi.mock('next/server', async original => ({ ...await original<object>(), after: (fn: () => Promise<void>) => boundary.after.push(fn) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }))
vi.mock('next/headers', () => ({
  cookies: async () => stack.cookieStore,
  headers: async () => new Headers({ 'x-real-ip': '192.0.2.24', 'user-agent': 'Lokal provkund' })
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  redirect: (url: string) => { throw Object.assign(Error('redirect'), { url, digest: 'NEXT_REDIRECT;replace;' + url + ';307;' }) },
  unstable_rethrow: (e: { url?: string }) => { if (e?.url) throw e },
}))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: async (mail: { envelope: { from: string; to: string[] }; raw: Buffer }) => {
  if (!boundary.acceptOnce) return boundary.sent()
  boundary.acceptOnce = false
  expect(mail.envelope.to).toEqual(['nat@prov.example.invalid'])
  expect(mail.envelope.from).toBe(SHARED_ADDRESS)
  boundary.deliveries.push(Buffer.from(mail.raw))
  return { accepted: mail.envelope.to, rejected: [], messageId: mail.raw.toString('latin1').match(/^Message-ID: *([^\s]+)/im)?.[1], response: '250 OK' }
} }) } }))
// Bara den externa katalogen ersätts. Uppslag, belägg och beslut om TLS
// registreras och prövas av den ordinarie klienten och av databasen.
vi.mock('ldapts', () => ({
  Client: class {
    async search() { return { searchEntries: [] } }
    async unbind() {}
  }
}))
vi.mock('@/lib/email/providers', () => ({
  getEmailProvider: () => ({
    sendEmail: async (mail: { to: string, html: string }) => {
      if (mail.to !== boundary.recipient) return boundary.sent()
      boundary.inbox.push(mail.html)
      return { status: 'sent', providerMessageId: 'minne-' + boundary.inbox.length }
    },
    findDomainByName: async () => null,
    createDomain: async (domain: string) => ({ providerDomainId: 'provdomän', domain, status: 'pending_dns', records: [] }),
    verifyDomain: async (providerDomainId: string) => ({
      providerDomainId, domain: 'prov.example.invalid', status: 'verified', records: [],
      readinessStatus: 'ready', spfStatus: 'verified', dkimStatus: 'verified',
    }),
  })
}))

const environment = 'production'
const name = 'Nya Elbolaget'
const base = 'https://prov.example.invalid'
let company = ''
const invites = new Map<string, string>()
const approvalErrors: Array<{ code: string; message: string }> = []
const switchErrors: Array<{ code: string; message: string; details: string }> = []
const signatureErrors: Array<{ code: string; message: string }> = []
type Fields = Record<string, string | string[] | File>
function form(fields: Fields) {
  const values = new FormData()
  for (const [k, v] of Object.entries(fields)) for (const item of [v].flat()) values.append(k, item)
  return values
}
async function submit(action: (data: FormData) => Promise<unknown>, fields: Fields) {
  let result: unknown
  try { result = await action(form(fields)) }
  catch (e) {
    const url = (e as { url?: string }).url
    if (!url) throw e
    return Object.fromEntries(new URL(url, base).searchParams)
  }
  throw Error('Omdirigeringen saknas för ' + action.name + ': ' + JSON.stringify(result))
}
async function page(node: Promise<React.ReactNode>) {
  const html = await new Response(await renderToReadableStream(await node)).text()
  return html.replaceAll('<!-- -->', '')
}
const guide = async (step?: string) => page((await import('@/app/admin/ediel/ny-elhandlare/page')).default({
  searchParams: Promise.resolve({ company, environment, step })
}))
function field(html: string, key: string) {
  const value = html.match(new RegExp('<input[^>]*name="' + key + '"[^>]*value="([^"]+)"'))?.[1]
  expect(value, key).toBeTruthy()
  return value!
}

beforeAll(async () => {
  for (const [key, value] of Object.entries({
    ...BUILD, NEXT_PUBLIC_APP_URL: base, PUBLIC_SIGNING_BASE_URL: base,
    EDIEL_SMTP_FROM: SHARED_ADDRESS, EDIEL_SMTP_HOST: 'smtp.example.invalid', EDIEL_SMTP_PORT: '465',
    EDIEL_SMTP_USER: ownerGuide ? SHARED_ADDRESS : 'synthetic-user', EDIEL_SMTP_PASS: 'synthetic-only', EDIEL_EMAIL_PROVIDER: 'strato', VERCEL_ENV: 'production',
  })) vi.stubEnv(key, value)
  await stack.start(async db => {
    if (useCompanyScreens) {
      await platform(db, false, (await import('./helpers/companyScreenFlow')).companyStartMigrations)
      expect((await db.query('select 1 from public.companies')).rows).toEqual([])
    } else await platform(db)
    if (!useNativeTransportProof) {
      await applyForwardMigration(db, '20270120679281_poa_validity_and_signature_dates.sql')
      await applyForwardMigration(db, '20270120679288_signed_contract_source_check.sql')
      await applyForwardMigration(db, '20270120679289_first_z03_owner_consent.sql')
      await applyForwardMigration(db, '20270120679290_immediate_signed_switch.sql')
      await applyForwardMigration(db, '20270120679291_production_receipt_terms_evidence.sql')
      await applyForwardMigration(db, '20270120679292_production_negative_spot_proof.sql')
      await applyForwardMigration(db, '20270120679294_first_mail_gate.sql')
      await applyForwardMigration(db, '20270120679295_acceptance_version.sql')
      await applyForwardMigration(db, '20270120679296_internal_offer_signature_lock.sql')
      await applyForwardMigration(db, '20270120679302_ediel_rule_edition_utilts_header.sql')
      await applyForwardMigration(db, '20270120679701_legal_version_publication_identity.sql')
      await applyForwardMigration(db, '20270120680050_first_mail_approval_page.sql')
      await applyForwardMigration(db, '20270120680051_first_send_owner_assignment.sql')
      await applyForwardMigration(db, '20270120680052_first_mail_never_stuck.sql')
    }
    await applyForwardMigration(db, '20270120680370_company_form_replay.sql')
    await applyForwardMigration(db, '20270120680711_invoice_review_inputs.sql')
    await applyForwardMigration(db, '20270120680712_case_overview_classification.sql')
    await applyForwardMigration(db, '20270120680713_import_progress_read.sql')
    if (ownerGuide) {
      // Schemabilden saknar startläget. Kör migreringens stopp före registreringen.
      const { insertMigrationReferenceRows } = await import('./helpers/migrationReferenceRows')
      await insertMigrationReferenceRows(db, ['public.platform_outbound_state'], file => file.startsWith('20260712100000_'))
      await applyForwardMigration(db, '20270120680570_platform_mail_freeze')
    }
  })
  // Supabase Auth lägger inbjudans adress i minnets inkorg.
  // Övriga anrop går till den lokala nätbryggan.
  const rest = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    const req = new Request(input, init)
    const url = new URL(req.url)
    if (url.origin === new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).origin && url.pathname.startsWith('/auth/v1/')) {
      const account = users.find(u => url.pathname === '/auth/v1/admin/users/' + u.id)
      if (account) return Response.json({ ...account, aud: 'authenticated', user_metadata: {}, email_confirmed_at: '2026-01-01T00:00:00Z' })
      if (url.pathname === '/auth/v1/otp') {
        const recipient = (await req.json()).email as string
        const destination = new URL(url.searchParams.get('redirect_to')!)
        const link = new URL(destination.searchParams.get('next')!, base)
        expect(users.some(u => u.email === recipient)).toBe(true)
        expect(link.pathname).toBe('/auth/company-invite')
        invites.set(recipient, link.searchParams.get('token')!)
        return Response.json({})
      }
      if (url.pathname === '/auth/v1/user') {
        const response = await rest(req)
        const user = await response.json()
        const current = users.find(u => u.id === user.id)
        return current ? Response.json({ ...user, email: current.email, email_confirmed_at: '2026-01-01T00:00:00Z' }) : Response.json(user, { status: response.status })
      }
    }
    const response = await rest(req)
    if (response.ok && url.pathname === '/rest/v1/rpc/gridex_seal_e66_with_request_handoff_v1') {
      const sealed = await response.clone().json()
      if (sealed?.state === 'complete') sealedValues = sealed.observationCount
    }
    if (!response.ok && url.pathname === '/rest/v1/rpc/gridex_normalize_e66_with_customer_outcome_v1') {
      normalizationErrors.push((await response.clone().json()).message)
    }
    if (!response.ok && url.pathname === '/rest/v1/rpc/canonical_approve_first_live_send') {
      const { code, message } = await response.clone().json()
      approvalErrors.push({ code, message })
    }
    if (!response.ok && url.pathname === '/rest/v1/rpc/gridex_create_supplier_switch_v1') {
      const { code, message, details } = await response.clone().json()
      switchErrors.push({ code, message, details })
    }
    if (!response.ok && ['/rest/v1/rpc/gridex_finalize_customer_contract_signature_v2',
      '/rest/v1/rpc/gridex_finalize_customer_contract_signature_v3', '/rest/v1/rpc/gridex_finalize_customer_contract_signature_v4',
      '/rest/v1/rpc/gridex_complete_online_signature_poa_archive_v1'].includes(url.pathname)) {
      const { code, message } = await response.clone().json()
      signatureErrors.push({ code, message })
    }
    return response
  }
  stack.signIn(REGISTRAR)
  const { createCompanyAction } = await import('@/app/admin/companies/actions')
  expect(await guide()).not.toContain(name)
  const fields = (adminEmail: string) => form({
    name, org_number: '999993-1232', primary_contact_email: 'kontakt@prov.example.invalid', admin_email: adminEmail, admin_name: 'Provansvarig',
    provision_key: '21000000-0000-4000-8000-000000000022',
  })
  const create = (adminEmail: string) => createCompanyAction({ ok: false, message: '' }, fields(adminEmail))
  const result = useCompanyScreens
    ? await (await import('./helpers/companyScreenFlow')).createFromScreen(fields(users[0].email),
      data => createCompanyAction({ ok: false, message: '' }, data))
    : await create(users[0].email)
  expect(result.ok, result.message).toBe(true)
  if (!ownerGuide) expect(await create(users[0].email)).toMatchObject({ ok: false, message: expect.stringContaining('redan behandlats') })
  if (!ownerGuide) expect(await create('annan@prov.example.invalid')).toMatchObject({ ok: false, message: expect.stringContaining('andra uppgifter') })
  company = (await guide()).match(/<option value="([a-f0-9-]+)">Nya Elbolaget<\/option>/)?.[1] ?? ''
  expect(company).toMatch(/^[a-f0-9-]{36}$/)
  for (const fn of boundary.after.splice(0)) await fn()
}, 300000)
afterAll(async () => {
  principalRecipient()?.dispose()
  await stack.stop()
  vi.useRealTimers()
  vi.unstubAllEnvs()
  expect(boundary.sent).not.toHaveBeenCalled()
  expect(stack.unsupported).toEqual([])
})

/** Mallens egna tillägg: ett som alla får och ett som kunden kan välja (25.23). */
const addition = (reference: string, name: string, amount: number, policy: 'mandatory' | 'customer_optional') => ({
  component_reference: reference, component_code: reference, internal_name: reference, customer_name: name, internal_description: null, customer_description: null,
  component_type: 'commercial_fee', amount, unit: 'sek_month', calculation_type: 'per_month', calculation_base: null, vat_treatment: 'standard',
  selection_policy: policy, default_selected: policy === 'mandatory', customer_can_deselect: policy === 'customer_optional', admin_must_select: false,
  informational_only: false, lifecycle: 'recurring', periodization_rule: 'none', invoice_line_name: name, accounting_classification: 'electricity_revenue',
  sort_order: 300, valid_from: null, valid_to: null, website_published: true, metadata: {},
  conditions: { contract_types: [], price_option_references: [], price_areas: [], customer_types: [], invoice_delivery_methods: [], sales_channels: [],
    minimum_site_count: null, maximum_site_count: null, minimum_annual_consumption_kwh: null, maximum_annual_consumption_kwh: null, valid_from: null, valid_to: null },
})

it('tar emot första administratörens inbjudan och väljer det nya bolaget', async () => {
  const { acceptCompanyInvitationAction } = await import('@/app/auth/company-invite/actions')
  const token = invites.get(users[0].email)
  expect(token).toBeTruthy()
  stack.signIn(users[0].id)
  const accepted = useCompanyScreens
    ? await (await import('./helpers/companyScreenFlow')).submitScreen(
        await page((await import('@/app/auth/company-invite/page')).default({ searchParams: Promise.resolve({ token }) })),
        '/auth/company-invite',
        screen => screen.getByRole('button', { name: 'Acceptera inbjudan' }).click(),
        values => submit(acceptCompanyInvitationAction, values))
    : await submit(acceptCompanyInvitationAction, { token: token! })
  expect(accepted.error).toBeUndefined()
  expect(accepted.message).toBeTruthy()
})

it('registrerar egen identitet, ombud, uppdragsbevis och två nätområden', async () => {
  stack.signIn(REGISTRAR, company)
  const { saveAgentSetting, onboardSupplierAction } = await import('@/app/admin/ediel/ny-elhandlare/actions')
  expect(await submit(saveAgentSetting, { company_id: company, environment, ediel_id: transportId })).toMatchObject({ agentSaved: '1' })
  expect(await guide()).toContain('Registrera bolagets eget Ediel-id')
  const { saveActorProfileAction } = await import('@/app/admin/platform/actor-testing/actions')
  await saveActorProfileAction(form({
    company_id: company, company_name: name, actor_role: 'supplier', org_number: '999993-1232', test_ediel_id: '40004',
    production_application_reference: '23-DDQ-PRODAT',
    production_ediel_id: supplierId, brp_status: 'active', esett_status: 'ready', technical_contact_email: 'drift@prov.example.invalid',
  }))
  const identity = await guide()
  const actor_id = field(identity, 'actor_id')
  expect(identity).toContain('Bolagets Ediel-id · ' + supplierId)
  const profile = { company_id: company, environment, actor_id, valid_from: '2026-01-19', path: 'new', roles: 'electricity_supplier' }
  expect(await submit(onboardSupplierAction, { ...profile, intent: 'save' })).toMatchObject({ saved: '1' })
  expect(await submit(onboardSupplierAction, { ...profile, intent: 'prepare' })).toMatchObject({ prepared: '1' })
  const view = (await import('@/app/admin/ediel/ombud/page')).default
  const relation_id = field(await page(view({ searchParams: Promise.resolve({ company }) })), 'relation_id')
  const actions = await import('@/app/admin/ediel/ombud/actions')
  async function save(action: (values: FormData) => Promise<unknown>, fields: Fields) {
    const result = await submit(action, { company_id: company, relation_id, ...fields })
    expect(result.status, result.message ?? action.name).toBe('ok')
  }
  await save(actions.saveTransportAgentAgreementAction, {
    edi_agreement_reference: 'Lokal referens', edi_agreement_signed_on: '2026-01-02',
    mandate_roles: 'electricity_supplier', mandate_scope: 'Elhandel',
  })
  await save(actions.saveAgentMandateAction, { processing_reference: 'Biträde', mandate_functions: 'Registrera byten' })
  await save(actions.saveStartNoticeAction, { notice_on: '2026-01-05' })
  await save(actions.saveEvidenceAction, {
    scope: 'agent', agent_edi_reference: 'Ombud', agent_edi_signed_on: '2026-01-02',
    svk_approval_reference: 'Beslut', svk_approved_on: '2026-01-02',
  })
  await save(actions.saveEvidenceAction, {
    scope: 'company', notice_reference: 'Anmälan', assignment_reference: 'Uppdrag',
    assignment_signed_on: '2026-01-02', processing_signed_on: '2026-01-02',
  })
  const { saveAreasAction } = await import('@/app/admin/ediel/ny-elhandlare/area-actions')
  expect(await submit(saveAreasAction, { company_id: company, environment, codes: [GRID.area, OTHER_GRID.area].join('\n') })).toMatchObject({ saved: '1' })
  const areas = await guide('Balansansvar')
  for (const grid of [GRID, OTHER_GRID]) expect(areas).toContain('gridAreaCode=' + grid.area)
  expect(await guide('Gemensamma uppgifter')).toContain(SHARED_ADDRESS)
}, 120000)

it('visar vald filpartner i guiden utan att ge sändrätt', async () => {
  stack.signIn(REGISTRAR, company)
  const { selectInvoiceProviderAction } = await import('@/app/admin/billing/integrations/actions')
  const before = await guide('Bolagets inställningar')
  expect(before.includes('Välj faktureringspartner för den här miljön.')).toBe(true)
  expect(before.includes('file_export (ready)')).toBe(false)
  expect(await submit(selectInvoiceProviderAction, { provider: 'file_export', environment })).toMatchObject({ provider: 'selected' })
  const summary = await guide('Bolagets inställningar')
  expect(summary.includes('file_export (ready)')).toBe(true)
  expect(summary.includes('Välj faktureringspartner för den här miljön.')).toBe(false)
  expect(summary.includes('Aktivera faktureringspartnern.')).toBe(false)
})

it('sparar primär balansansvarig på bolagskortet', async () => {
  stack.signIn(REGISTRAR, company)
  const { saveCompanyBrpAction } = await import('@/app/admin/companies/[id]/ediel-actions')
  expect(await submit(saveCompanyBrpAction, {
    company_id: company, environment, brp_ediel_id: BRP.ediel, brp_name: 'Balans ett', valid_from: '2026-01-19', is_default: 'on',
  })).toMatchObject({ success: 'Balansansvarig är sparad.' })
})

it.each([['operations_agent', users[1]], ['operations_manager', users[2]]] as const)('bjuder in %s genom bolagets användarsida', async (role, user) => {
  stack.signIn(REGISTRAR, company)
  const { inviteCompanyUserAction } = await import('@/app/admin/companies/actions')
  const result = await inviteCompanyUserAction({ ok: false, message: '' }, form({
    company_id: company, email: user.email, full_name: 'Provhandläggare', role_key: role,
  }))
  expect(result.ok, result.message).toBe(true)
  // Bolagets användarsida köar inbjudan. Det ordinarie efterjobbet behandlar kön.
  const { NextRequest } = await import('next/server')
  const { GET } = await import('@/app/api/internal/tenant-provisioning/cron/route')
  const secret = crypto.randomUUID()
  vi.stubEnv('TENANT_PROVISIONING_CRON_SECRET', secret)
  const response = await GET(new NextRequest(base + '/api/internal/tenant-provisioning/cron', { headers: { authorization: 'Bearer ' + secret } }))
  expect(response.status).toBe(200)
  const token = invites.get(user.email)
  expect(token).toBeTruthy()
  const { acceptCompanyInvitationAction } = await import('@/app/auth/company-invite/actions')
  stack.signIn(user.id)
  const accepted = useCompanyScreens
    ? await (await import('./helpers/companyScreenFlow')).submitScreen(
        await page((await import('@/app/auth/company-invite/page')).default({ searchParams: Promise.resolve({ token }) })),
        '/auth/company-invite',
        screen => screen.getByRole('button', { name: 'Acceptera inbjudan' }).click(),
        values => submit(acceptCompanyInvitationAction, values))
    : await submit(acceptCompanyInvitationAction, { token: token! })
  expect(accepted.message).toBeTruthy()
}, 120000)

it('registrerar balansansvar per område med två oberoende beslut per område', async () => {
  stack.signIn(users[1].id, company)
  const { registerCompanyBrpAction, reviewCompanyBrpAction } = await import('@/app/admin/ediel/signed-brp-declarations/actions')
  const render = (await import('@/app/admin/ediel/signed-brp-declarations/page')).default
  const screen = () => page(render({ searchParams: Promise.resolve({ companyId: company, environment }) }))
  const initial = await screen()
  expect(initial.includes('name="gridAreaCode"')).toBe(true)
  expect(initial.includes('name="brpEdielId"')).toBe(true)
  for (const [grid, brp] of [[GRID, BRP], [OTHER_GRID, OTHER_BRP]] as const) {
    const saved = await submit(registerCompanyBrpAction, {
      expectedCompanyId: company, environment, gridAreaCode: grid.area, direction: 'both',
      dsoEdielId: grid.ediel, brpEdielId: brp.ediel, validFrom: '2026-01-19',
      sourceReference: 'Underlag ' + grid.area, sourceVersion: '1',
      source: new File(['Lokalt prov ' + grid.area + ' ' + brp.ediel], grid.area + '.txt', { type: 'text/plain' }),
    })
    expect(saved).toMatchObject({ ok: 'registered' })
  }
  expect(await screen()).not.toContain('name="sourceSha256"')
  stack.signIn(users[2].id, company)
  const rows = (await screen()).match(/<form\b[^>]*>[^]*?<\/form>/g)?.filter(row => row.includes('name="sourceSha256"')) ?? []
  expect(rows).toHaveLength(4)
  for (const row of rows) expect(await submit(reviewCompanyBrpAction, {
    registrationId: field(row, 'registrationId'), sourceSha256: field(row, 'sourceSha256'),
    decision: 'approve', reason: 'Nätområde och båda aktörerna kontrollerade',
  })).toMatchObject({ ok: 'approved' })
  stack.signIn(REGISTRAR, company)
  expect(await guide('Balansansvar')).toContain('Balansansvar ✓')
}, 120000)

it('registrerar plattformens gemensamma prov i driftprövningen', async () => {
  stack.signIn(APPROVER)
  const { savePlatformEvidenceAction } = await import('@/app/admin/platform/go-live/actions')
  for (const type of ['TGT', 'RESTORE_REPLAY']) expect(await submit(savePlatformEvidenceAction, {
    company_id: company, evidence_type: type, tested_at: '2026-10-01T10:00', confirmation: 'APPROVE EVIDENCE',
    external_reference: 'prov/' + type, evidence_document_reference: 'dokument/' + type,
  })).toMatchObject({ status: 'prepared' })
})

it('sparar och granskar bolagets egna avtals- och kontaktuppgifter', async () => {
  stack.signIn(REGISTRAR, company)
  const { saveCompanyProfileAction } = await import('@/app/admin/companies/[id]/company-profile-actions')
  const { reviewShownLegalProfileAction } = await import('@/app/admin/companies/[id]/legal-profile-review-action')
  const profile: Fields = {
    company_id: company, name, legal_name: name, org_number: '999993-1232', vat_number: 'SE999993123201', website: 'https://prov.example.invalid',
    customer_number_prefix: 'NYA', primary_contact_name: 'Provansvarig', primary_contact_email: 'kontakt@prov.example.invalid',
    support_email: 'support@prov.example.invalid', phone: '080000000', customer_service_hours: 'Vardagar 8 till 17',
    billing_terms_summary: 'Betala inom 30 dagar.', complaints_contact_name: 'Kundtjänst', data_protection_contact_name: 'Dataskydd',
    complaints_email: 'service@prov.example.invalid', complaints_phone: '080000001',
    data_protection_email: 'data@prov.example.invalid', data_protection_phone: '080000002',
    billing_contact_email: 'ekonomi@prov.example.invalid', billing_contact_phone: '080000003',
  }
  for (const key of ['', 'billing_', 'complaints_', 'data_protection_']) Object.assign(profile, {
    [key + 'address_line_1']: 'Provgatan 1', [key + 'postal_code']: '11111', [key + 'city']: 'Stockholm', [key + 'country_code']: 'SE',
  })
  const saved = await submit(saveCompanyProfileAction, profile)
  expect(saved.success, saved.error).toContain('komplett')
  stack.signIn(APPROVER, company)
  if (useCompanyScreens) {
    const details = (await import('@/app/admin/companies/[id]/page')).default
    const html = await page(details({ params: Promise.resolve({ id: company }) }))
    const partner = await stack.db().query<{ missing: boolean }>("select to_regclass('public.billing_partner_customers') is null as missing")
    if (partner.rows[0].missing) {
      expect(html).toContain('Koppling till fakturapartner')
      expect(html).toContain('Kontrollera anslutningen till fakturapartnern och läs in sidan igen.')
      expect(html).not.toContain('Bolaget verkar redo att ansluta hemsidan.')
    }
    const control = html.match(/<form\b[^>]*>[^]*?<\/form>/g)?.find(r => r.includes('name="seen_profile"'))
    expect(control).toBeTruthy()
    const result = await (await import('./helpers/companyScreenFlow')).submitScreen(control!, '/admin/companies/' + company,
      screen => screen.getByRole('button', { name: 'Markera juridikprofilen som granskad' }).click(),
      values => {
        expect(values.company_id).toBe(company)
        expect(values.seen_profile).toMatch(/^[a-f0-9]{64}$/)
        return submit(reviewShownLegalProfileAction, values)
      })
    expect(result).toMatchObject({ success: expect.stringContaining('granskad') })
  } else {
    const seen_profile = (await stack.db().query<{ sha: string }>('select source_company_snapshot_sha256 as sha from public.tenant_legal_profiles where company_id=$1', [company])).rows[0].sha
    expect(await submit(reviewShownLegalProfileAction, { company_id: company, seen_profile })).toMatchObject({ success: expect.stringContaining('granskad') })
  }
  expect((await guide('Bolagets inställningar')).includes('Betala inom 30 dagar.')).toBe(true)
})

it('visar verifierad avsändardomän efter godkänt DNS-svar på bolagskortet', async () => {
  stack.signIn(REGISTRAR, company)
  const email = await import('@/app/admin/companies/[id]/email-actions')
  const args = { company_id: company }
  const address = 'service@prov.example.invalid'
  const setup = await submit(email.saveCompanyEmailSettingsAction, {
    ...args, sender_name: name, sender_email: address, reply_to_email: address, support_email: address, domain: 'prov.example.invalid',
  })
  expect(setup.success, setup.error).toBeTruthy()
  const started = await submit(email.startCompanyDomainVerificationAction, args)
  expect(started.success, started.error).toContain('startades')
  expect((await guide('Bolagets inställningar')).includes('Verifiera avsändardomänen.')).toBe(true)
  const checked = await submit(email.checkCompanyDomainVerificationAction, args)
  expect(checked.success, checked.error).toContain('kontrollerades')
  const display = await guide('Bolagets inställningar')
  expect(display.includes('Verifiera avsändardomänen.')).toBe(false)
  expect(display.includes('prov.example.invalid (verified)')).toBe(true)
})

it('registrerar giltiga mottagningsvillkor', async () => {
  stack.signIn(REGISTRAR, company)
  const { saveProductionTermsAction } = await import('@/app/admin/companies/[id]/production-actions')
  const saved = await submit(saveProductionTermsAction, {
    company_id: company, kind: 'receipt_terms', notice_scope: 'none', valid_from: '2026-01-19',
    terms_text: 'Lokalt avtal om mottagning', price_kind: 'fixed', price_name: 'Fast', price_fixed: '50',
    price_adjustment: '0', price_monthly_fee: '0', price_negative: 'floor_zero',
  })
  expect(saved.success, saved.error).toBeTruthy()
})

it('aktiverar verifierat ombud och förbereder båda rutterna i guiden', async () => {
  stack.signIn(REGISTRAR, company)
  const view = (await import('@/app/admin/ediel/ombud/page')).default
  const relation_id = field(await page(view({ searchParams: Promise.resolve({ company }) })), 'relation_id')
  const { setTransportAgentStatusAction } = await import('@/app/admin/ediel/ombud/actions')
  expect(await submit(setTransportAgentStatusAction, {
    company_id: company, relation_id, enabled: 'true', reason: 'Granskat lokalt avtal och balansansvar',
  })).toMatchObject({ status: 'ok' })
  const { createProductionRouteFromWizardAction } = await import('@/app/admin/platform/go-live/[companyId]/route-wizard/actions')
  const saved = await submit(createProductionRouteFromWizardAction, { company_id: company, message_family: ['PRODAT', 'UTILTS'], from_onboarding: 'true' })
  expect(saved.status, saved.message).toBe('created')
})

it('skapar separata testprofiler på sidan för systemtester', async () => {
  stack.signIn(REGISTRAR, company)
  const { saveSimpleSystemTestCompanySetupAction } = await import('@/app/admin/ediel/system-tests/actions')
  const profile = await submit(saveSimpleSystemTestCompanySetupAction, {
    companyId: company, actorRole: 'supplier', edielId: '40004', setupPackage: 'tgt_ddq_prodat_utilts',
    mailbox: 'test@prov.example.invalid', portalEmail: 'portal@prov.example.invalid', encryptionMode: 'none',
    portalEdielId: '91100', testBrpEdielId: '91109', prodatSubaddress: 'PRODAT', createBothRoutes: 'on',
  })
  expect(profile.setupStatus, profile.setupMessage).toBe('success')
}, 30000)

it.each(['PRODAT', 'UTILTS'])('registrerar och låter annan superadmin godkänna simulerat aktörsprov i %s', async messageFamily => {
  stack.signIn(REGISTRAR, company)
  const { saveAgtReadinessAction } = await import('@/app/admin/ediel/readiness/actions')
  const { registerPortalStatusAction, approvePortalStatusAction, savePortalSystemAction } = await import('@/app/admin/ediel/readiness/newBusinessActions')
  const system = { messageFamily, systemName: 'Provplattform', systemVersion: '1.0' }
  await saveAgtReadinessAction(form({
    companyId: company, actorRole: 'supplier', messageFamily, currentApprovalVersion: '1.0',
    testResourceName: 'Provkontakt', testResourceEmail: 'prov@exempel.invalid', testResourceConfirmed: 'on',
    edielPortalLoginConfirmed: 'on', applicationSystemSelected: 'on', ediSystemSelected: 'on',
  }))
  expect(await submit(savePortalSystemAction, system)).toMatchObject({ nyaAffarer: 'system_saved' })
  // Portalen ger ett resultat först efter att systemet har sparats.
  const afterChange = new Date(Math.ceil(Date.now() / 60000) * 60000 + 60000)
  await advancePrincipalClock(new Date(afterChange.getTime() + 60000))
  const portalStatusAt = afterChange.toLocaleString('sv-SE', { timeZone: 'Europe/Stockholm' }).replace(' ', 'T').slice(0, 16)
  expect(await submit(registerPortalStatusAction, {
    ...system, company: company + '|supplier', portalStatus: 'approved', portalStatusAt,
    evidenceReference: 'prov/' + messageFamily, legalEdielId: supplierId, unbEdielId: transportId,
    transportAgentEdielId: transportId, edielAddress: SHARED_ADDRESS,
  })).toMatchObject({ nyaAffarer: 'registered' })
  stack.signIn(APPROVER)
  const view = (await import('@/app/admin/ediel/readiness/page')).default
  const html = await page(view({ searchParams: Promise.resolve({}) }))
  const approval = html.match(/<form\b[^>]*>[^]*?<\/form>/g)?.find(r => r.includes('Godkänn beviset') && r.includes(messageFamily) && r.includes(company))
  expect(approval).toBeTruthy()
  const review = { companyId: company, actorRole: 'supplier', messageFamily, evidenceRegisteredAt: field(approval!, 'evidenceRegisteredAt') }
  const decision = useCompanyScreens
    ? await (await import('./helpers/companyScreenFlow')).submitScreen(approval!, '/admin/ediel/readiness',
      screen => screen.getByRole('button', { name: 'Godkänn beviset' }).click(),
      values => {
        expect(values).toMatchObject(review)
        return submit(approvePortalStatusAction, values)
      })
    : await submit(approvePortalStatusAction, review)
  expect(decision).toMatchObject({ nyaAffarer: 'approved' })
}, 120000)

async function configureWebsite() {
  stack.signIn(REGISTRAR, company)
  const { createIntegrationApiClientAction } = await import('@/app/admin/platform/api-clients/actions')
  if (ownerGuide) {
    const view = (await import('@/app/admin/platform/api-clients/page')).default
    const html = await page(view({ searchParams: Promise.resolve({ companyId: company }) }))
    const { postedForm } = await import('./helpers/intakeBrowser')
    return (await import('./helpers/companyScreenFlow')).submitScreen(html, '/admin/platform/api-clients', async browser => {
      await browser.locator('[name=companyId]').first().selectOption(company)
      await browser.locator('[name=customerPortalUrl]').fill(base + '/portal')
      await browser.locator('[name=allowedOrigins]').first().fill(base)
      await browser.locator('summary').filter({ hasText: 'Avancerat · normalt' }).click()
      await browser.locator('[name=name]').fill('Lokalt formulär')
      await browser.getByRole('button', { name: 'Anslut bolagets hemsida' }).click()
    }, (_, entries) => createIntegrationApiClientAction({ ok: false, message: '' }, postedForm(entries)))
  }
  return createIntegrationApiClientAction({ ok: false, message: '' }, form({
    companyId: company, name: 'Lokalt formulär', allowedOrigins: base, customerPortalUrl: base + '/portal', rateLimitPerMinute: '120',
  }))
}

if (ownerGuide) it('Klickguide visar var bolagets hemsida och avtalskanal behöver förberedas', async () => {
  const result = await activateCompany()
  expect(result.ok).toBe(false)
  expect(result.message).toContain('Avancerat')
  expect(result.message).toContain('Publicera på hemsidan')
  expect(result.message).not.toMatch(/tenant|website_sales/)
})

it('visar nästa steg för sparad webbplatsanslutning medan bolaget ansluts', async () => {
  const result = await configureWebsite()
  expect(result.ok).toBe(false)
  expect(result.message).toContain('Anslutningen är sparad.')
  expect(result.message).toContain('Spara avancerat')
  expect(result.token).toBeUndefined()
})

it('väljer diagnostik av webbplatsens avtal i avancerade inställningar', async () => {
  stack.signIn(REGISTRAR, company)
  const view = (await import('@/app/admin/platform/api-clients/page')).default
  const screen = () => page(view({ searchParams: Promise.resolve({ companyId: company }) }))
  const initial = await screen()
  expect(initial.includes('Lokalt formulär')).toBe(true)
  expect(initial.includes('Inte i drift')).toBe(true)
  const advanced = (html: string) => html.match(/<form\b[^>]*>[^]*?<\/form>/g)?.filter(row => row.includes('Spara avancerat')) ?? []
  const clients = advanced(initial)
  expect(clients.length).toBe(1)
  const options = clients[0].match(/<input[^>]*name="permissionGroups"[^>]*>/g) ?? []
  const selected = options.filter(row => row.includes('checked=""') || row.includes('value="website_contract_diagnostics"'))
    .map(row => field(row, 'permissionGroups'))
  expect(selected).toContain('website_contract_diagnostics')
  const { updateIntegrationApiClientPermissionsAction } = await import('@/app/admin/platform/api-clients/actions')
  if (ownerGuide) {
    const { postedForm } = await import('./helpers/intakeBrowser')
    await (await import('./helpers/companyScreenFlow')).submitScreen(initial, '/admin/platform/api-clients', async browser => {
      await browser.locator('summary').filter({ hasText: /^Avancerat$/ }).click()
      const edit = browser.locator('form').filter({ hasText: 'Spara avancerat' })
      await edit.locator('[value=website_contract_diagnostics]').check()
      await edit.getByRole('button', { name: 'Spara avancerat' }).click()
    }, (_, entries) => updateIntegrationApiClientPermissionsAction(postedForm(entries)))
  } else await updateIntegrationApiClientPermissionsAction(form({
    clientId: field(clients[0], 'clientId'), permissionGroups: selected, allowedOrigins: base,
  }))
  const after = advanced(await screen())[0].match(/<input[^>]*value="website_contract_diagnostics"[^>]*>/)?.[0]
  expect(after).toContain('checked=""')
})

let offerId = ''
it('publicerar ett fast erbjudande för första kundens område', async () => {
  stack.signIn(REGISTRAR, company)
  const { saveContractOfferAction, publishContractVersionAction, publishContractChannelAction } = await import('@/app/admin/contracts/actions')
  if (ownerGuide) {
    offerId = await (await import('./helpers/ownerClickGuide')).publishPrice(company, page)
    return
  }
  const draft = {
    company_id: company, name: 'Fast el SE3', contract_type: 'fixed', customer_type: 'private', invoice_fee_sek: '0', vat_rate: '25', price_areas: 'SE3',
    price_options_json: JSON.stringify([{
      price_option_reference: 'fast_el', option_code: 'fast_el', customer_name: 'Fast el',
      customer_type: 'private', default: true, selection_required: false, internal_description: null,
      contract_type: 'fixed', binding_months: 0, notice_months: 1, auto_renew_enabled: false, renewal_term_months: null,
      valid_from: null, valid_to: null, earliest_start_date: null, latest_start_date: null, status: 'active', sort_order: 0, version_number: 1,
      area_prices: [{ price_row_reference: 'fast_se3', price_area: 'SE3', amount: 100, unit: 'ore_per_kwh', vat_treatment: 'standard', valid_from: null, valid_to: null, metadata: {} }],
      metadata: {},
    }]), commercial_components_json: JSON.stringify([addition('klimat', 'Klimattillägg', 29, 'mandatory'), addition('service', 'Servicetillägg', 15, 'customer_optional')]),
    invoice_delivery_methods_json: '["email"]',
  }
  const offer = await submit(async values => {
    const result = await saveContractOfferAction({ status: 'idle', message: null }, values)
    throw Error(result.message ?? 'Avtalsutkastet returnerade inget id.')
  }, draft)
  expect(offer.edit_offer, offer.error).toBeTruthy()
  offerId = offer.edit_offer
  const ref = { company_id: company, id: offer.edit_offer }
  const published = await submit(publishContractVersionAction, ref)
  expect(published.success, published.error).toBeTruthy()
  const result = await submit(publishContractChannelAction, { ...ref, channel: 'website', return_surface: 'contracts' })
  expect(result.success).toBeUndefined()
  expect(result.error).toContain('Hemsidans avtalskanal är sparad.')
  expect(result.error).toContain('Referens')
  expect((await guide('Bolagets inställningar')).includes('Publicera ett pris')).toBe(false)
}, 120000)

async function activateCompany() {
  stack.signIn(APPROVER, company)
  const { setCompanyOperationalStatusAction } = await import('@/app/admin/companies/actions')
  const list = await page((await import('@/app/admin/companies/page')).default({}))
  const shown = list.match(/<form\b[^>]*>[^]*?<\/form>/g)?.find(item => item.includes('value="' + company + '"') && item.includes('name="next_status" value="active"'))
  expect(shown).toBeTruthy()
  const expected = { company_id: company, expected_version: field(shown!, 'expected_version'), next_status: 'active',
    reason: 'Lokalt prov av anslutningen' }
  const activate = (values: Record<string, string>) => setCompanyOperationalStatusAction({ ok: false, message: '' }, form(values))
  const active = useCompanyScreens
    ? await (await import('./helpers/companyScreenFlow')).submitScreen(shown!, '/admin/companies', async screen => {
        await screen.locator('input[name=reason]').fill(expected.reason)
        await screen.getByRole('button').click()
      }, values => {
        expect(values).toMatchObject(expected)
        return activate(values)
      })
    : await activate(expected)
  return active
}
it('aktiverar bolaget genom bolagslistan', async () => {
  const active = await activateCompany()
  expect(active.ok, active.message).toBe(true)
  expect((await guide('Godkännande för drift')).includes('aktivera bolaget i bolagslistan')).toBe(false)
})

it('kontrollerar webbplatsens avtal igen efter bolagsaktiveringen', async () => {
  stack.signIn(REGISTRAR, company)
  const { publishContractChannelAction } = await import('@/app/admin/contracts/actions')
  const published = ownerGuide
    ? await (await import('./helpers/ownerClickGuide')).publishChannel(company, offerId, page, 'website')
    : await submit(publishContractChannelAction, { company_id: company, id: offerId, channel: 'website', return_surface: 'contracts' })
  expect(published.success, published.error).toBeTruthy()
  const result = await configureWebsite()
  // Webbplatsen har en separat kontroll. Varken juridisk webbpublicering eller
  // extern kundautomation är beställd i detta lokala prov.
  expect(result.ok).toBe(false)
  expect(result.clientId, result.message).toBeTruthy()
  expect(result.launchReady).toBe(false)
  expect(result.readinessBlockers).toContain('Publicerade allmänna villkor saknas.')
  expect(result.readinessBlockers?.some(s => s.includes('Kundautomationens'))).toBe(true)
})

function recipientRegister() {
  const certificate = principalRecipient()
  const original = JSON.stringify({ edielId: GRID.ediel, fingerprint: certificate.fingerprint, version: 'prov-v1' })
  return {
    environment, receiverEdielId: GRID.ediel, registerVersion: 'prov-v1',
    originalReference: 'prov/register', legalAuthorityReference: 'prov/behörighet',
    processAuthorityReference: 'prov/process', ownerRegisterReference: 'prov/nätägare',
    validFrom: new Date(Date.now() - 3600000).toISOString(), validTo: new Date(Date.now() + 86400000).toISOString(),
    recipientFingerprints: certificate.fingerprint, anchors: certificate.anchor, crls: certificate.crl,
    crlDistributionPoints: 'https://crl.synthetic.example.invalid/list.crl',
    originalRegister: new File([original], 'provregister.json', { type: 'application/json' }),
  }
}

it('kräver två superadmin, samma original och samma granskning för alla bolags mottagarcertifikat', async () => {
  const { publishRecipientAction } = await import('@/app/admin/ediel/certificate-trust/platform/actions')
  const overview = (await import('@/app/admin/ediel/certificate-trust/platform/page')).default
  const screen = (proposal?: string) => page(overview({ searchParams: Promise.resolve({ proposal }) }))
  const submitTrust = (fields: Fields) => publishRecipientAction({}, form(fields))
  const register = recipientRegister()
  const proposal = { ...register, confirmPlatform: 'yes', decision: 'propose' }
  stack.signIn(users[2].id, company)
  await expect(submitTrust(proposal)).rejects.toThrow()
  stack.signIn(REGISTRAR, company)
  expect(await screen()).toContain('Inga öppna förslag.')
  expect(await submitTrust({ ...proposal, confirmPlatform: 'no' })).toHaveProperty('error')
  expect(await submitTrust({ ...proposal, originalRegister: new File(['syntetisk feltyp'], 'otillaten.p12') })).toHaveProperty('error')
  // Ett hämtat blad räcker inte. Även nätägarens uppgifter måste ha prövats.
  expect((await submitTrust(proposal)).error).toContain('verifierade elvägar')
  const { backfillGridOwnerVerificationAction } = await import('@/app/admin/network-owners/actions')
  if (ownerGuide) {
    const owners = (await import('@/app/admin/network-owners/page')).default
    await (await import('./helpers/companyScreenFlow')).submitScreen(
      await page(owners({ searchParams: Promise.resolve({}) })), '/admin/network-owners',
      async browser => browser.getByRole('button', { name: 'Kontrollera nätägare' }).click(),
      async () => backfillGridOwnerVerificationAction())
  } else await backfillGridOwnerVerificationAction()
  const saved = await submitTrust(proposal)
  expect(saved.notice, saved.error).toBeTruthy()
  const id = (await screen()).match(/\?proposal=([a-f0-9-]+)#review/)?.[1]
  expect(id).toBeTruthy()
  const own = await screen(id)
  expect(own).toContain('En annan superadmin måste fatta beslutet.')
  expect(own).not.toContain('name="approvePlatform"')
  stack.signIn(APPROVER, company)
  const review = await screen(id)
  expect(review).toContain(register.recipientFingerprints)
  expect(review).toContain('nat@prov.example.invalid')
  expect(review).toContain('prov/behörighet')
  const decision = { proposalId: field(review, 'proposalId'), reviewSha256: field(review, 'reviewSha256'),
    decision: 'approve', approvePlatform: 'yes', originalRegister: register.originalRegister }
  expect(decision.proposalId).toBe(id)
  stack.signIn(REGISTRAR, company)
  expect(await submitTrust(decision)).toHaveProperty('error')
  stack.signIn(APPROVER, company)
  for (const change of [{ originalRegister: new File(['annan version'], 'provregister.json') }, { reviewSha256: '0'.repeat(64) },
    { approvePlatform: 'no' }, { decision: 'okänd' }]) {
    expect(await submitTrust({ ...decision, ...change })).toHaveProperty('error')
  }
  expect(field(await screen(id), 'reviewSha256')).toBe(decision.reviewSha256)
  const result = await submitTrust(decision)
  expect(result.notice, result.error).toBeTruthy()
  const published = await screen()
  expect(published).toContain('Inga öppna förslag.')
  expect(published).toContain('Nuvarande och kommande beslut (1)')
  expect(published).toContain(register.recipientFingerprints)
  expect(await submitTrust(decision)).toHaveProperty('error')
  expect(boundary.sent).not.toHaveBeenCalled()
}, 30000)

it('förbereder kvittensrutter före godkännandet', async () => {
  stack.signIn(APPROVER, company)
  const { openCompanyProductionRoutesAction, materializeCompanyGridOwnerRouteAction, bulkMaterializeOperationalRoutesAction } = await import('@/app/admin/ediel/route-readiness/actions')
  const routes = (await import('@/app/admin/ediel/route-readiness/page')).default
  const routePage = () => page(routes({ searchParams: Promise.resolve({}) }))
  const before = await routePage()
  expect(before).toMatch(/Pröva och öppna bolagets sändningsvägar/)
  const routeButtons = before.match(/<form\b[^>]*>[^]*?<\/form>/g)?.filter(row => row.includes('Skapa meddelandeväg för drift') && row.includes(company)) ?? []
  expect(routeButtons.length).toBe(2)
  for (const button of routeButtons) {
    const fields = Object.fromEntries(Array.from(button.matchAll(/<input[^>]*name="([^"]+)"[^>]*value="([^"]*)"/g), v => [v[1], v[2]]))
    expect(fields.companyId).toBe(company)
    expect(['PRODAT', 'UTILTS']).toContain(fields.messageFamily)
    if (ownerGuide) {
      const result = await (await import('./helpers/companyScreenFlow')).submitScreen(button, '/admin/ediel/route-readiness',
        browser => browser.getByRole('button', { name: 'Skapa meddelandeväg för drift' }).click(),
        values => submit(materializeCompanyGridOwnerRouteAction, values))
      expect(result.status, result.code).toBe('ok')
      continue
    }
    if (fields.messageFamily === 'UTILTS') {
      expect(before.includes('Skapa och rätta meddelandevägar')).toBe(true)
      const filter = { companyId: company, messageFamily: 'UTILTS', environment: 'production' }
      const planned = await submit(bulkMaterializeOperationalRoutesAction, { ...filter, mode: 'dry-run' })
      expect(planned.code, planned.code).toBe('bulk_dry_run_completed')
      const applied = await submit(bulkMaterializeOperationalRoutesAction, { ...filter, mode: 'apply' })
      expect(applied.code, applied.code).toBe('bulk_materialized_and_repaired')
      continue
    }
    expect(fields.messageCode).toBe('Z03')
    const result = await submit(materializeCompanyGridOwnerRouteAction, fields)
    expect(result.status, fields.messageFamily + ' ' + result.code).toBe('ok')
  }

  const { loadReplyRouteOverview } = await import('@/lib/ediel/replyRoutes')
  const opened = ownerGuide
    ? await (await import('./helpers/companyScreenFlow')).submitScreen(await routePage(), '/admin/ediel/route-readiness',
      browser => browser.getByRole('button', { name: /Pröva och öppna bolagets sändningsvägar/ }).click(),
      values => submit(openCompanyProductionRoutesAction, values))
    : await submit(openCompanyProductionRoutesAction, { companyId: company })
  expect(opened.code).toBe('production_routes_some_closed')
  expect(await loadReplyRouteOverview(company, APPROVER)).toMatchObject({
    open: 2, closed: 0, missing: 0, unclear: [], problems: [],
  })
}, 120000)

it('prövar rutt och godkänner för det nya bolaget i den isolerade provplattformen', async () => {
  stack.signIn(APPROVER, company)
  const view = (await import('@/app/admin/platform/go-live/[companyId]/page')).default
  const screen = () => page(view({ params: Promise.resolve({ companyId: company }) }))
  const initial = await screen()
  const capability = 'supplier|PRODAT|Z03'
  expect(initial.includes('value="' + capability + '"')).toBe(true)
  const { capabilityLabel } = await import('@/lib/ediel/productionActivation')
  const label = capabilityLabel({ actorRole: 'supplier', messageFamily: 'PRODAT' })
  const group = initial.match(/<optgroup[^>]*>[^]*?<\/optgroup>/g)?.find(item => item.includes('label="' + label + '"'))
  const route = group?.match(/<option[^>]*value="([a-f0-9-]+)"/)?.[1]
  expect(route).toBeTruthy()
  const choice = { company_id: company, capability, route_profile_id: route! }
  const { runProductionDryRunAction } = await import('@/app/admin/platform/actor-testing/actions')
  const dry = await submit(runProductionDryRunAction, choice)
  expect(dry.status, dry.message).toBe('prepared')
  const { approveCompanyProductionAction } = await import('@/app/admin/platform/go-live/approval-actions')
  const approve = (await screen()).match(/<button\b[^>]*>Kontrollera och aktivera<\/button>/)?.[0]
  expect(approve).toBeTruthy()
  expect(approve).not.toContain('disabled=""')
  const live = ownerGuide
    ? await (await import('./helpers/ownerClickGuide')).attest(await screen(), company)
    : useCompanyScreens
    ? await (await import('./helpers/companyScreenFlow')).approvalFromScreen(await screen(), choice,
        values => submit(approveCompanyProductionAction, values))
    : await submit(approveCompanyProductionAction, choice)
  expect(live.status, live.message).toBe('live')
  expect((await screen()).includes('Bolaget är i drift.')).toBe(true)
}, 120000)

it('prövar de fasta rutterna med bolagets godkända avsändarprofil', async () => {
  stack.signIn(APPROVER, company)
  const { openCompanyProductionRoutesAction } = await import('@/app/admin/ediel/route-readiness/actions')
  const routes = (await import('@/app/admin/ediel/route-readiness/page')).default
  const routePage = () => page(routes({ searchParams: Promise.resolve({}) }))
  const approval = (await routePage()).match(/<form\b[^>]*>[^]*?<\/form>/g)?.find(r => r.includes(company) && r.includes('Godkänn första utskicket'))
  expect(approval).toBeUndefined()
  expect(approvalErrors).toEqual([])
  const opened = await submit(openCompanyProductionRoutesAction, { companyId: company })
  const checked = await routePage()
  expect(opened.code).toBe('production_routes_some_closed')
  expect(checked.match(/Det här är en mall från guiden för sändningsvägar/g)).toHaveLength(2)
  const summary = checked.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
  expect(summary.includes('mottagare ' + GRID.ediel + ' Production send lock är inte godkänt.')).toBe(false)
  // The list contains only missing or blocked routes after the recheck.
  expect(summary.includes('Provnät · PRODAT/Z03 · production Ediel-ID ' + GRID.ediel)).toBe(false)
  expect(summary.includes('production lock locked')).toBe(false)
  if (useCompanyScreens) {
    // En nätägare saknar helt väg i provkatalogen. Inga profiler får
    // tillhöra den aktören. För övriga kontrolleras varje verifierad väg.
    const owners = await stack.db().query(`select a.actor_id as owner,
      count(distinct c.route_id)::int as routes, count(distinct m.route_profile_id)::int as linked
      from public.platform_actor_roles a
      left join public.platform_actor_routes r on r.actor_id=a.actor_id and r.environment='production'
        and r.status='active' and r.is_verified
      left join gridex_registry_import.route_market_current c on c.route_id=r.id
      left join public.company_market_party_routes m on m.market_party_id=a.actor_id and m.company_id=$1
      where a.actor_role='grid_owner' and a.is_active
      group by a.actor_id`, [company])
    expect(owners.rows).toHaveLength(2)
    expect(owners.rows).toContainEqual({ owner: OTHER_GRID.actor, routes: 0, linked: 0 })
    expect(owners.rows).toContainEqual(expect.objectContaining({ owner: GRID.actor, routes: 2 }))
    const { rows } = await stack.db().query(`select r.message_family as family,
      count(distinct r.id)::int as expected, count(distinct p.id)::int as prepared
      from gridex_registry_import.route_market_current c
      join public.platform_actor_routes r on r.id=c.route_id
      join public.platform_actor_roles a on a.actor_id=r.actor_id and a.actor_role='grid_owner' and a.is_active
      left join public.ediel_route_profiles p on p.company_id=$1 and p.environment=r.environment
        and p.message_family=r.message_family and p.metadata->>'platform_actor_route_id'=r.id::text
      where r.environment='production' and r.status='active' and r.is_verified
      group by r.message_family order by r.message_family`, [company])
    expect(rows).toEqual([
      { family: 'PRODAT', expected: 1, prepared: 1 },
      { family: 'UTILTS', expected: 1, prepared: 1 },
    ])
  }
  expect(boundary.sent).not.toHaveBeenCalled()
}, 120000)

it('kräver ägarens kundbundna beslut före signering och ett separat transportkvitto före nästa kund', async () => {
  stack.signIn(APPROVER, company)
  const { readFirstZ03Status, firstZ03Allowed } = await import('@/lib/ediel/production/firstZ03Consent')
  const { approveFirstZ03Action } = await import('@/app/admin/platform/go-live/first-z03-actions')
  const { assignFirstSendOwnerAction } = await import('@/app/admin/platform/go-live/first-mail-actions')
  const responsible = async () => (await stack.db().query<{ person: string }>(
    'select owner_user_id as person from gridex_first_z03.owner_bindings where company_id=$1 and revoked_at is null', [company])).rows
  // Registreringens första administratör är förvald. Bara den utsedda ser och fattar beslutet.
  expect(await responsible()).toEqual([{ person: users[0].id }])
  const draft = await prepareFirstZ03Principal(stack.db(), company, async membership => {
    expect(await readFirstZ03Status(company)).toMatchObject({ allowed: false, pending: false, bindingId: null })
    expect((await submit(assignFirstSendOwnerAction.bind(null, company), { owner_membership: membership })).beslut).toBe('utsedd-sparad')
  })
  expect(await responsible()).toEqual([{ person: APPROVER }])
  const pending = await readFirstZ03Status(company)
  expect(pending).toMatchObject({ allowed: false, pending: false, bindingId: expect.any(String) })
  const subject = { contractId: draft.contract_id }
  expect(await firstZ03Allowed(company, subject)).toBe(false)
  const result = await submit(approveFirstZ03Action.bind(null, company, pending.bindingId!), { contract_choice: draft.customer_id + '/' + draft.contract_id, first_z03: 'approve' })
  expect(result.beslut).toBe('anmalan-godkand')
  expect(await readFirstZ03Status(company)).toMatchObject({ allowed: false, pending: true })
  expect(await firstZ03Allowed(company, subject)).toBe(false)
  expect(boundary.sent).not.toHaveBeenCalled()
  expect(boundary.deliveries).toHaveLength(0)
  await recordEarlierTransport(stack.db(), company, pending.bindingId!)
  expect(await readFirstZ03Status(company)).toMatchObject({ allowed: true, pending: false })
}, 120000)

const point = '735999888000000017'
const normalizationErrors: string[] = []
let sealedValues = 0
let customerId = '', siteId = '', pointId = '', networkId = '', startDate = '', contractId = ''
async function customerStorage() {
  const { supabaseService } = await import('@/lib/supabase/service')
  const upload = vi.fn(customerFiles.upload)
  const download = async (bucket: string, path: string) => {
    const data = customerFiles.get(bucket + '/' + path)
    if (!data) throw Error('Dokumentet saknas')
    return { data, error: null }
  }
  const storage = vi.spyOn(supabaseService.storage, 'from').mockImplementation(bucket => ({
    upload: (path: string, file: Blob | Buffer) => upload(bucket, path, file),
    download: (path: string) => download(bucket, path),
    createSignedUrl: async (path: string) => customerFiles.get(bucket + '/' + path)
      ? { data: { signedUrl: base + '/lagring/' + bucket + '/' + path }, error: null }
      : { data: null, error: { message: 'Dokumentet saknas' } },
  }) as unknown as ReturnType<typeof supabaseService.storage.from>)
  return { storage, upload }
}

it('kontrollerar nätägarregistret inför kundintaget', async () => {
  stack.signIn(REGISTRAR, company)
  const { backfillGridOwnerVerificationAction } = await import('@/app/admin/network-owners/actions')
  await backfillGridOwnerVerificationAction()
})

it('publicerar priset i den interna kanalen före kundintaget', async () => {
  stack.signIn(REGISTRAR, company)
  const { publishContractChannelAction } = await import('@/app/admin/contracts/actions')
  const published = await submit(publishContractChannelAction, { company_id: company, id: offerId, channel: 'internal', return_surface: 'contracts' })
  expect(published.success, published.error).toBeTruthy()
})

it('registrerar första kunden med signerat avtal och fullmakt för uppgiftsinhämtning', async () => {
  stack.signIn(users[2].id, company)
  const view = (await import('@/app/admin/customers/intake/page')).default
  const html = await page(view({ searchParams: Promise.resolve({ new: '1' }) }))
  const gridOwnerId = html.match(/<option[^>]*value="([a-f0-9-]+)"[^>]*>Provnät<\/option>/)?.[1]
  expect(gridOwnerId, 'Nätägaren saknas i kundregistreringen').toBeTruthy()
  // Signeringsalternativen visas i klienten när man väljer ett avtal.
  const { requireAdminPageKeyAccess } = await import('@/lib/admin/guards')
  const { canPresentAdminLink } = await import('@/lib/admin/actionPresentation')
  expect(canPresentAdminLink(await requireAdminPageKeyAccess('customers.intake'), { allOf: ['contracts.create'] })).toBe(true)
  const contractOfferId = html.match(/<option[^>]*value="([a-f0-9-]+)"[^>]*>Fast el SE3/)?.[1]
  expect(contractOfferId, 'Handläggaren saknar det publicerade priset').toBe(offerId)
  expect(html).toMatch(/<select[^>]*name="priceAreaCode"[^>]*>[^]*?<option[^>]*value="SE3"/)
  expect(html).toMatch(/<input[^>]*name="gridAreaCode"/)
  const pdf = (kind: string) => new File([new Uint8Array(minimalPdf(kind))], kind + '.pdf', { type: 'application/pdf' })
  const { storage, upload } = await customerStorage()
  const { initialIntakeActionState } = await import('@/app/admin/customers/actionState')
  const { createCustomerAction } = await import('@/app/admin/customers/actions')
  const today = new Date()
  const start = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 3, 0))
  const signed = today.toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' })
  try {
    expect(html.includes('name="billingAddressSameAsSite"')).toBe(true)
    const intake = form({
      billingAddressSameAsSite: 'on', invoiceEmail: 'kund@prov.example.invalid',
      customerType: 'private', intakeFlowType: 'switch', firstName: 'Syntetisk', lastName: 'Kund',
      personalNumber: '199001011239', email: 'kund@prov.example.invalid', street: 'Provgatan 2', postalCode: '12345',
      city: 'Stockholm', country: 'SE', facilityId: point, meterPointId: point, gridAreaCode: GRID.area, priceAreaCode: 'SE3',
      gridOwnerId: gridOwnerId!, currentSupplierId: '__unknown__', siteType: 'consumption',
      contractOfferId: contractOfferId!,
      requestedStartMode: 'specific_date', contractStartDate: start.toISOString().slice(0, 10),
      authorizationStatus: 'signed', authorizationValidFrom: signed, authorizationValidTo: new Date(start.getTime() + 86400000 * 30).toISOString().slice(0, 10),
      signedPowerOfAttorneyFile: pdf('Fullmakt'), contractSigningMethod: 'uploaded_signed', contractSignedDate: signed,
      postCreateAction: 'open_customer',
    })
    const tooLarge = new File([new Uint8Array(minimalPdf('Avtal')), new Uint8Array(Math.floor(10.1 * 1024 * 1024))], 'Avtal.pdf', { type: 'application/pdf' })
    intake.set('signedAgreementFile', tooLarge)
    const rejected = await createCustomerAction(initialIntakeActionState, intake)
    expect(rejected.fieldErrors.signedAgreementFile).toMatch(/högst 10 M/i)
    expect(rejected.createdCustomerId).toBeFalsy()
    expect(upload).not.toHaveBeenCalled()
    intake.set('signedAgreementFile', pdf('Avtal'))
    const result = await createCustomerAction(initialIntakeActionState, intake)
    customerId = result.createdCustomerId!
    contractId = result.createdContractId!
    pointId = result.createdMeteringPointId!
    networkId = result.createdGridOwnerId!
    expect(result.createdGridOwnerId, result.message ?? 'Nätägaren följde inte med vid registreringen').toBe(gridOwnerId)
    siteId = result.createdSiteId!
    startDate = start.toISOString().slice(0, 10)
    expect(result.status, [result.message, JSON.stringify(result.fieldErrors)].join(' ')).toBe('success')
    expect(result.createdCustomerId).toBeTruthy()
    expect(result.createdContractId).toBeTruthy()
    expect(result.createdPowerOfAttorneyId).toBeTruthy()
    expect(result.createdMeteringPointId).toBeTruthy()
    expect(result.createdContractSigningMethod).toBe('uploaded_signed')
    expect(upload).toHaveBeenCalledWith('customer-documents',
      expect.stringContaining(customerId + '/site-' + siteId + '/complete_agreement/'), expect.any(Blob))
  } finally { storage.mockRestore() }
}, 120000)

it('hämtar en verifierad arkivkopia och oförändrat original från skilda flikar', async () => {
  stack.signIn(REGISTRAR, company)
  const view = (await import('@/app/admin/customers/[id]/page')).default
  const tab = (tab: string) => page(view({ params: Promise.resolve({ id: customerId }), searchParams: Promise.resolve({ tab }) }))
  const html = await tab('contracts')
  expect(html.includes('Arkiverad avtals-PDF saknas')).toBe(false)
  const archive = html.match(/href="(\/api\/admin\/customer-contract-documents\/([a-f0-9-]+))"/)
  expect(archive, 'Verifierad kopia saknas på avtalet').toBeTruthy()
  const originals = await tab('authorization-documents')
  expect(originals.includes('Fullmakt och komplett avtal')).toBe(true)
  const agreement = originals.match(/<article\b[^>]*>[^]*?<\/article>/g)?.find(r => r.includes('Komplett avtal · Signerat avtal från kundintag'))
  const link = agreement?.match(/href="(\/api\/admin\/customer-documents\/([a-f0-9-]+)\?mode=download)"/)
  expect(link, 'Länk till undertecknat original saknas').toBeTruthy()
  const { GET } = await import('@/app/api/admin/customer-documents/[documentId]/route')
  const { NextRequest } = await import('next/server')
  const { storage } = await customerStorage()
  try {
    const result = await GET(new NextRequest(base + link![1]), { params: Promise.resolve({ documentId: link![2] }) })
    expect(result.status).toBe(200)
    expect(result.headers.get('content-type')).toBe('application/pdf')
    expect(result.headers.get('content-disposition')).toMatch(/^attachment/)
    expect(result.headers.get('cache-control')).toContain('no-store')
    expect(result.headers.get('location')).toBeNull()
    const original = Buffer.from(await result.arrayBuffer())
    expect(original).toEqual(minimalPdf('Avtal'))
    const { GET: readArchive } = await import('@/app/api/admin/customer-contract-documents/[documentId]/route')
    const copy = await readArchive(new Request(base + archive![1]), { params: Promise.resolve({ documentId: archive![2] }) })
    expect(copy.status).toBe(200)
    expect(copy.headers.get('content-disposition')).toContain('avtal-' + contractId + '.pdf')
    expect(Buffer.from(await copy.arrayBuffer())).toEqual(original)
  } finally { storage.mockRestore() }
}, 120000)

it('bekräftar egen elleverantör på det aktiva bolagets kort och läser om kundkortet', async () => {
  expect(customerId, 'Första kunden behöver vara registrerad.').toBeTruthy()
  stack.signIn(REGISTRAR, company)
  const { NextRequest } = await import('next/server')
  const { GET } = await import('@/app/api/admin/customer-switch-form-options/route')
  async function choices() {
    const before = stack.calls.length
    const response = await GET(new NextRequest(base + '/api/admin/customer-switch-form-options?customerId=' + customerId))
    expect(response.status).toBe(200)
    expect(stack.calls.slice(before).some(call => call.method === 'GET' && call.path === 'customers'
      && call.query.includes('id=eq.' + customerId) && call.query.includes('company_id=eq.' + company))).toBe(true)
    const options = await response.json()
    expect(options.customer.id).toBe(customerId)
    return options as {
      ownSupplier: { name: string } | null, ownSupplierResolution: string,
      suppliers: Array<{ name: string, org_number: string, id: string }>
    }
  }
  const first = await choices()
  expect(first.ownSupplier).toBeNull()
  const org = '999993-1232'
  expect(first.suppliers.some(row => row.name === name && row.org_number === org)).toBe(false)
  const { registerOwnSupplierAction } = await import('@/app/admin/companies/[id]/own-supplier-actions')
  const wrong = await submit(registerOwnSupplierAction, { company_id: company, confirm_org_number: '999991-1234' })
  expect(wrong.error).toContain('organisationsnumret')
  expect((await choices()).ownSupplier).toBeNull()
  const registered = await submit(registerOwnSupplierAction, { company_id: company, confirm_org_number: org })
  expect(registered.success, registered.error).toBeTruthy()
  const own = await choices()
  expect(own.ownSupplier?.name).toBe(name)
  expect(own.ownSupplierResolution).toBe('explicit_flag')
})

async function switchFromCard(target = { customerId, siteId }) {
  const { createDynamicSupplierSwitchRequestAction } = await import('@/app/admin/customers/[id]/switch-create-actions')
  return createDynamicSupplierSwitchRequestAction(form({
    customer_id: target.customerId, site_id: target.siteId, request_type: 'switch',
    switch_direction: 'to_us', requested_start_date: startDate, current_supplier_name: '', current_supplier_org_number: '',
  }))
}

async function readSwitch(targetText: string | null, count: number) {
  const view = (await import('@/app/admin/operations/switches/page')).default
  const list = await page(view({ searchParams: Promise.resolve({}) }))
  expect(list.includes('Inga leveransärenden på den här sidan matchade filtret.')).toBe(count === 0)
  const rows = list.match(/<article\b[^>]*>[^]*?<\/article>/g)?.filter(row => row.includes('Öppna ärende')) ?? []
  expect(rows).toHaveLength(count)
  if (!targetText) return undefined
  const matching = rows.filter(row => row.includes(targetText))
  expect(matching).toHaveLength(1)
  return matching[0]
}

it('kräver att det signerade uppdraget faktiskt gäller leverantörsbyte', async () => {
  stack.signIn(REGISTRAR, company)
  expect(await switchFromCard()).toMatchObject({ code: 'readiness', message: expect.stringMatching(/fullmakt/i) })
  expect(switchErrors).toEqual([])
  expect(await readSwitch(null, 0)).toBeUndefined()
  const view = (await import('@/app/admin/operations/tasks/page')).default
  const list = await page(view({ searchParams: Promise.resolve({}) }))
  expect(list.includes('Fullmakt saknas')).toBe(true)
  expect(list.includes('Nätägare saknas')).toBe(false)
})

it('visar den signerade kundens avtal i fullmaktsformuläret för anläggningen', async () => {
  stack.signIn(REGISTRAR, company)
  const view = (await import('@/app/admin/customers/[id]/page')).default
  const html = await page(view({ params: Promise.resolve({ id: customerId }), searchParams: Promise.resolve({ tab: 'authorization-documents' }) }))
  const upload = html.match(/<form\b[^>]*>[^]*?<\/form>/g)?.find(r => r.includes('name="poa_contract_id"'))
  expect(upload).toBeTruthy()
  expect(field(upload!, 'customer_id')).toBe(customerId)
  const select = (key: string) => upload?.match(new RegExp('<select[^>]*name="' + key + '"[^>]*>[^]*?</select>'))?.[0]
  expect(select('site_id')).toContain('value="' + siteId + '"')
  expect(select('poa_contract_id')).toContain('value="' + contractId + '"')
  expect(select('poa_contract_id')).not.toContain('value="' + offerId + '"')
}, 120000)

it('bifogar en separat signerad fullmakt för leverantörsbyte till exakt kundavtal', async () => {
  stack.signIn(REGISTRAR, company)
  const { uploadCustomerAuthorizationDocumentAction } = await import('@/app/admin/customers/[id]/document-actions')
  const { storage, upload } = await customerStorage()
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' })
  try {
    const save = (poa_contract_id: string, document = 'Fullmakt leverantorsbyte') => uploadCustomerAuthorizationDocumentAction({
      status: 'idle', message: null, documentId: null, duplicateDocumentId: null,
    }, form({
      poa_contract_id,
      customer_id: customerId, site_id: siteId, document_type: 'power_of_attorney', title: 'Fullmakt för leverantörsbyte',
      reference: 'Lokalt dokument', signed_date: today, valid_from: today,
      valid_to: new Date(Date.parse(startDate) + 86400000 * 30).toISOString().slice(0, 10),
      signer_name: 'Syntetisk Kund', signer_identity_number: '199001011239', poa_scope: 'supplier_switch',
      mark_as_signed: 'on', sync_to_power_of_attorney: 'on', set_as_active: 'on',
      document_file: new File([new Uint8Array(minimalPdf(document))], 'Byte.pdf', { type: 'application/pdf' }),
    }))
    // Bolagets prisversion är inte kundens signerade avtal.
    const wrong = await save(offerId)
    expect(wrong.status).toBe('error')
    expect(wrong.message).toMatch(/avtal/i)
    expect(wrong.documentId).toBeNull()
    expect(upload).not.toHaveBeenCalled()
    // Same bytes as the information mandate in intake, with a different filename.
    const original = await save(contractId, 'Fullmakt')
    expect(original.status, original.message ?? undefined).toBe('error')
    expect(original.message).toContain('separat signerad fullmakt')
    expect(original.documentId).toBeNull()
    expect(upload).not.toHaveBeenCalled()
    const before = stack.calls.length
    const result = await save(contractId)
    expect(result.status, result.message ?? undefined).toBe('success')
    expect(stack.calls.slice(before).some(call => call.method === 'GET' && call.path === 'customer_contracts'
      && ['id=eq.' + contractId, 'company_id=eq.' + company, 'customer_id=eq.' + customerId, 'status=eq.signed']
        .every(filter => call.query.includes(filter)))).toBe(true)
    expect(upload).toHaveBeenCalledTimes(1)
    expect(result.documentId).toBeTruthy()
    const repeated = await save(contractId)
    expect(repeated.status, repeated.message ?? undefined).toBe('duplicate')
    expect(repeated.duplicateDocumentId).toBe(result.documentId)
    expect(upload).toHaveBeenCalledTimes(1)
  } finally { storage.mockRestore() }
})

let firstSwitchId = ''
it('öppnar ett byte för den första kunden med inskannat avtal och separat fullmakt', async () => {
  stack.signIn(users[2].id, company)
  const before = stack.calls.length
  const { storage } = await customerStorage()
  try {
    expect(await switchFromCard()).toBeUndefined()
  } finally { storage.mockRestore() }
  expect(switchErrors).toEqual([])
  stack.signIn(REGISTRAR, company)
  const row = await readSwitch(pointId, 1)
  expect(row).toContain('Syntetisk Kund')
  expect(row).toContain(name)
  expect(row).not.toContain('Aktivera leverans')
  firstSwitchId = row?.match(/href="\/admin\/operations\/switches\/([a-f0-9-]+)"/)?.[1] ?? ''
  expect(firstSwitchId).toBeTruthy()
  const writes = stack.calls.slice(before).filter(c => c.method === 'POST')
  expect(writes).toContainEqual(expect.objectContaining({ role: 'authenticated', path: 'rpc/gridex_create_supplier_switch_v1' }))
  expect(writes.some(call => call.path === 'supplier_switch_requests')).toBe(false)
  expect(boundary.sent).not.toHaveBeenCalled()
}, 120000)

// Oberoende kontroll av reservvägen. Ett historiskt värde före ett bekräftat
// byte får inte bli underlag för fakturering från det nya bolaget.
const history = '2026-11'
it('visar ett manuellt mätvärde på rätt kund och punkt före leveransstart', async () => {
  stack.signIn(REGISTRAR, company)
  expect(customerId && siteId && pointId && networkId).toBeTruthy()
  const view = (await import('@/app/admin/metering/page')).default
  const screen = () => page(view({ searchParams: Promise.resolve({}) }))
  const before = await screen()
  expect(before.includes('Inga mätvärden ännu.')).toBe(true)
  expect(before.includes('Registrera inkommet mätvärde')).toBe(true)
  const { ingestMeteringValueAction } = await import('@/app/admin/cis/actions')
  await ingestMeteringValueAction(form({
    customer_id: customerId, site_id: siteId, metering_point_id: pointId, grid_owner_id: networkId,
    reading_type: 'consumption', value_kwh: '1.25', period_start: history + '-15T10:00', period_end: history + '-15T11:00',
    read_at: history + '-15T11:00', source_system: 'manual_admin', raw_payload_note: 'Manuell kontroll av historiskt mätvärde.',
  }))
  const row = (await screen()).match(/<tr\b[^>]*>[^]*?<\/tr>/g)?.find(r => r.includes('manual_admin'))
  const short = (id: string) => id.slice(0, 8) + '…' + id.slice(-4)
  expect(row).toContain(short(customerId))
  expect(row).toContain(short(pointId))
  expect(row).toContain('1.25')
}, 120000)

it('visar inget utkast för en månad före den avtalade leveransstarten', async () => {
  stack.signIn(REGISTRAR, company)
  const view = (await import('@/app/admin/billing/page')).default
  const screen = () => page(view({ searchParams: Promise.resolve({ month: history }) }))
  const before = await screen()
  const update = before.match(/<form\b[^>]*>[^]*?<\/form>/g)?.find(r => r.includes('Uppdatera fakturaunderlag'))
  expect(update).toBeTruthy()
  const fields = Object.fromEntries(Array.from(update!.matchAll(/<input[^>]*name="([^"]+)"[^>]*value="([^"]*)"/g), v => [v[1], v[2]]))
  expect(fields).toMatchObject({
    billing_month: history, expected_company_id: company, expected_actor_user_id: REGISTRAR,
    expected_provider: 'file_export', expected_environment: environment,
  })
  const { prepareInvoiceDraftsAction } = await import('@/app/admin/billing/actions')
  const prepared = await submit(prepareInvoiceDraftsAction, fields)
  expect(prepared).toMatchObject({ prepared: '1', month: history })
  const after = await screen()
  expect(after.includes('Inga faktureringsunderlag finns för urvalet ännu.')).toBe(true)
  expect(after.includes('name="approval_selection_sha256"')).toBe(false)
}, 120000)

// Digital signering använder ordinarie kundsida och arkiverar både avtalet och fullmakten.
const digitalPoint = '735999888000000024'
let digitalContractId = '', digitalCustomerId = '', digitalSiteId = '', digitalPointId = '', switchId = ''

/** Ägaren läser vilket meddelande det gäller, godkänner det och den ordinarie kön skickar det. */
async function sendFirstMail(type: string) {
  const { rows } = await stack.db().query<{ id: string; status: string; blocked_reason: string }>(
    'select id,status,blocked_reason from public.tenant_email_outbox where company_id=$1 and email_type=$2', [company, type])
  expect(rows).toEqual([{ id: expect.any(String), status: 'blocked_tenant_state', blocked_reason: 'first_mail_owner_consent_required' }])
  stack.signIn(APPROVER, company)
  const client = await (await import('@/lib/supabase/server')).createSupabaseServerClient()
  const mail = { p_company: company, p_channel: 'customer_email', p_id: rows[0].id }
  const review = await client.rpc('gridex_review_first_mail_v1' as never, mail as never)
  expect(review.error).toBeNull()
  const { binding, basis } = review.data as unknown as { binding: string; basis: string }
  const confirmed = await client.rpc('gridex_confirm_first_mail_v1' as never, { ...mail, p_binding: binding, p_basis: basis, p_confirm: true } as never)
  expect(confirmed).toMatchObject({ data: true, error: null })
  const { sendTenantEmailNow } = await import('@/lib/email/emailOutbox')
  await sendTenantEmailNow(rows[0].id)
}

it('låter en andra kund signera digitalt och hämtar det arkiverade avtalet', async () => {
  // Plattformens nödstopp är öppnat. Bolagets egen spärr för första mejlet gäller fortfarande.
  await stack.db().query(`insert into public.platform_outbound_state(id,globally_frozen,freeze_reason) values(true,false,'Lokalt prov')
    on conflict(id) do update set globally_frozen=false`)
  stack.signIn(users[2].id, company)
  const intake = (await import('@/app/admin/customers/intake/page')).default
  const html = await page(intake({ searchParams: Promise.resolve({ new: '1' }) }))
  const contractOfferId = html.match(/<option[^>]*value="([a-f0-9-]+)"[^>]*>Fast el SE3/)?.[1]
  expect(contractOfferId, 'Erbjudandet saknas i kundintaget').toBe(offerId)
  const { createCustomerAction } = await import('@/app/admin/customers/actions')
  const { initialIntakeActionState } = await import('@/app/admin/customers/actionState')
  const customer = await createCustomerAction(initialIntakeActionState, form({
    customerType: 'private', intakeFlowType: 'switch', firstName: 'Digital', lastName: 'Provkund',
    personalNumber: '199001021238', email: boundary.recipient, street: 'Digitalgatan 8', postalCode: '12345',
    city: 'Stockholm', country: 'SE', facilityId: digitalPoint, meterPointId: digitalPoint, gridAreaCode: GRID.area, priceAreaCode: 'SE3',
    gridOwnerId: networkId, currentSupplierId: '__unknown__', siteType: 'consumption', contractOfferId: contractOfferId!,
    requestedStartMode: 'specific_date', contractStartDate: startDate,
    contractSigningMethod: 'send_for_signing', postCreateAction: 'open_customer',
  }))
  expect(customer.status, customer.message ?? undefined).toBe('success')
  expect(customer.createdCustomerId).toBeTruthy()
  expect(customer.createdCustomerId).not.toBe(customerId)
  expect(customer.createdSiteId).toBeTruthy()
  expect(customer.createdMeteringPointId).toBeTruthy()
  digitalCustomerId = customer.createdCustomerId!
  digitalSiteId = customer.createdSiteId!
  digitalPointId = customer.createdMeteringPointId!
  digitalContractId = customer.createdContractId!
  expect(customer.createdContractId).toBeTruthy()
  // Bolagets första signeringsmejl väntar på ägarens ja. Det skickas inte och går inte förlorat.
  expect(customer.signingLinkStatus, customer.signingLinkMessage ?? undefined).toBe('needs_review')
  expect(boundary.inbox).toHaveLength(0)
  await sendFirstMail('contract.signature_requested')
  expect(boundary.inbox).toHaveLength(1)
  stack.signIn(users[2].id, company)
  const token = boundary.inbox[0].match(/\/sign\/contract\/([a-f0-9]{64})/)?.[1]
  expect(Boolean(token)).toBe(true)

  stack.signIn(null)
  const agreement = (await import('@/app/sign/contract/[token]/page')).default
  const screen = () => page(agreement({ params: Promise.resolve({ token: token! }) }))
  const terms = await screen()
  expect(terms.includes('Granska och signera ditt elavtal')).toBe(true)
  // Kunden ser tillägget som ingår innan avtalet signeras, men inte det som ingen har valt.
  expect(terms).toContain('Klimattillägg: 29 kr/mån')
  expect(terms).not.toContain('Servicetillägg')
  expect(terms.includes(digitalPoint)).toBe(true)
  expect(terms.includes('name="power_of_attorney_accepted"')).toBe(true)
  expect(terms).toContain('Beställ el med betalningsskyldighet')
  expect(terms).toContain('Lokalt avtal om mottagning')
  expect(terms).not.toContain('name="negative_spot_payment"')
  const payment = terms.match(/<input[^>]*name="payment_obligation"[^>]*>/)?.[0]
  expect(payment).toContain('required')
  expect(payment).not.toContain('checked')
  const { signContractAction } = await import('@/app/sign/contract/[token]/actions')
  const { storage } = await customerStorage()
  try {
    const result = await submit(signContractAction, {
      token: field(terms, 'token'), power_of_attorney_accepted: 'yes',
      payment_obligation: field(terms, 'payment_obligation'),
      receipt_version: field(terms, 'receipt_version'), receipt_sha256: field(terms, 'receipt_sha256'),
      power_of_attorney_terms_version: field(terms, 'power_of_attorney_terms_version'),
    })
    expect(signatureErrors).toEqual([])
    expect(result.signed, result.error).toBe('1')
    expect((await screen()).includes('Avtalet är signerat')).toBe(true)
    stack.signIn(REGISTRAR, company)
    const view = (await import('@/app/admin/customers/[id]/page')).default
    const card = await page(view({ params: Promise.resolve({ id: digitalCustomerId }), searchParams: Promise.resolve({ tab: 'contracts' }) }))
    const documentId = card.match(/href="\/api\/admin\/customer-contract-documents\/([a-f0-9-]+)"/)?.[1]
    expect(card.includes('Arkiverad avtals-PDF saknas')).toBe(false)
    expect(documentId, 'Länk till arkiverat digitalt avtal saknas').toBeTruthy()
    const { GET } = await import('@/app/api/admin/customer-contract-documents/[documentId]/route')
    const document = await GET(new Request(base + '/api/admin/customer-contract-documents/' + documentId), {
      params: Promise.resolve({ documentId: documentId! }),
    })
    expect(document.status).toBe(200)
    expect(document.headers.get('content-disposition')).toContain('avtal-' + customer.createdContractId + '.pdf')
    expect(Buffer.from(await document.arrayBuffer()).subarray(0, 5).toString()).toBe('%PDF-')
  } finally { storage.mockRestore() }
}, 120000)

it('tar med kundens valda tillägg i avtalets pris och på fakturan', async () => {
  stack.signIn(REGISTRAR, company)
  const { createContractFromOfferAction } = await import('@/components/admin/customers/contracts/actions')
  await submit(createContractFromOfferAction, {
    customer_id: digitalCustomerId, contract_offer_id: offerId, site_id: digitalSiteId, metering_point_id: digitalPointId, signing_method: 'draft',
    requested_start_mode: 'specific_date', starts_at: startDate, price_option_reference: 'fast_el', invoice_delivery_method: 'email', selected_component_references: 'service',
  })
  const { rows } = await stack.db().query<{ status: string; price_snapshot: Record<string, unknown> }>(
    'select status,price_snapshot from public.customer_contracts where customer_id=$1 order by created_at', [digitalCustomerId])
  const { resolvePricingConfiguration } = await import('@/lib/pricing/priceSourceResolver')
  const { calculatePriceComponents } = await import('@/lib/pricing/priceComponentCalculator')
  const { frozenPriceLines } = await import('@/lib/customer-contracts/frozenPriceDisplay')
  const priced = async (snapshot: Record<string, unknown>) => {
    const underlay = { companyId: company, customerId: digitalCustomerId, meteringPointId: digitalPointId, periodStart: startDate, periodEnd: startDate, totalKwh: 96, priceArea: 'SE3' } as never
    const config = await resolvePricingConfiguration({ companyId: company, underlay, contract: { price_snapshot: snapshot } })
    return calculatePriceComponents({ underlay, components: config.priceComponents, vatRate: config.vatRate, energySubtotalSek: 96 } as never)
      .lines.filter(line => line.amountExVat !== 0).map(line => [line.description, line.amountExVat])
  }
  expect(await priced(rows.at(-1)!.price_snapshot)).toEqual([['Klimattillägg', 29], ['Servicetillägg', 15]])
  expect(frozenPriceLines(rows.at(-1)!.price_snapshot).join(' ')).toContain('Servicetillägg: 15 kr/mån')
}, 120000)

it('startar ett byte direkt för den digitala kunden och stoppar manuella dubbletter före leverans', async () => {
  stack.signIn(users[2].id, company)
  const { storage } = await customerStorage()
  try {
    const before = stack.calls.length
    const posted = stack.calls.slice(0, before).filter(c => c.method === 'POST')
    expect(posted.filter(c => c.path === 'rpc/gridex_claim_signed_switch_job_v1'))
      .toEqual([expect.objectContaining({ role: 'service_role' })])
    expect(posted.filter(c => c.path === 'rpc/gridex_create_supplier_switch_v1'))
      .toEqual([expect.objectContaining({ role: 'authenticated' }), expect.objectContaining({ role: 'service_role' })])
    await expect(switchFromCard({ customerId: digitalCustomerId, siteId: digitalSiteId }))
      .rejects.toThrow('Det finns redan ett öppet leverantörsbyte för anläggningen.')
    expect(stack.calls.slice(before).filter(c => c.method === 'POST' && c.path === 'rpc/gridex_create_supplier_switch_v1')).toEqual([])
    expect(switchErrors).toEqual([])
    stack.signIn(REGISTRAR, company)
    const row = await readSwitch(digitalPointId, 2)
    expect(row).toContain(digitalPoint)
    expect(row).toContain('Digital Provkund')
    expect(row).toContain(name)
    expect(row).toContain(digitalPointId)
    expect(row).not.toContain('Aktivera leverans')
    switchId = row?.match(/href="\/admin\/operations\/switches\/([a-f0-9-]+)"/)?.[1] ?? ''
    expect(switchId).toBeTruthy()
    expect(switchId).not.toBe(firstSwitchId)
    expect(await signedSwitchJobs(stack.db(), company, digitalCustomerId)).toEqual([
      { digital: false, status: 'queued', attempts: 0, trigger: 'contract_signed' },
      { digital: false, status: 'queued', attempts: 0, trigger: null },
      { digital: true, status: 'needs_review', attempts: 1, trigger: 'contract_signed' },
    ])
    expect(boundary.sent).not.toHaveBeenCalled()
  } finally { storage.mockRestore() }
}, 120000)

it('visar varför handläggaren ännu inte kan förbereda Z03', async () => {
  stack.signIn(REGISTRAR, company)
  const { storage } = await customerStorage()
  try {
    const id = firstSwitchId
    expect(id).toBeTruthy()
    const detail = (await import('@/app/admin/operations/switches/[id]/page')).default
    const summary = () => page(detail({ params: Promise.resolve({ id }) }))
    const details = await summary()
    expect(details.includes(customerId)).toBe(true)
    expect(details.includes(pointId)).toBe(true)
    const prepare = details.match(/<form\b[^>]*>[^]*?<\/form>/g)?.find(r => r.includes('Anmäl leverantörsbyte') && r.includes('name="forceRegenerate"'))
    expect(prepare).toBeTruthy()
    const { prepareZ03WithReasonAction } = await import('@/app/admin/operations/switches/prepare-outbound-action')
    expect(field(prepare!, 'switchRequestId')).toBe(id)
    const request = () => prepareZ03WithReasonAction(null, form({ switchRequestId: id, forceRegenerate: field(prepare!, 'forceRegenerate') }))
    // Platform administration cannot substitute for an accepted company membership.
    const denied = await request()
    expect(denied?.error).toContain('Du saknar behörighet för kontrollen.')
    expect((await summary()).includes('Kontrollera uppgifterna i ärendet innan du gör anmälan.')).toBe(true)
    // Bolagets administratör och driftchef har rätten genom sina roller. Då är det avtalets uppgifter som saknas.
    for (const user of [users[0], users[2]]) {
      stack.signIn(user.id, company)
      expect((await request())?.error).toContain('Kontrollen av avtalet kunde inte slutföras. Inget har skickats.')
    }
    stack.signIn(REGISTRAR, company)
    expect((await summary()).includes('Kontrollera uppgifterna i ärendet innan du gör anmälan.')).toBe(true)
  } finally { storage.mockRestore() }
}, 120000)

for (const kind of ['masterdata_declaration', 'contract_requested_method']) {
  it('registrerar och låter en annan handläggare godkänna ' + kind + ' från samma avtalsfil', async () => {
    stack.signIn(users[1].id, company)
    const { storage } = await customerStorage()
    const originals = (await import('@/app/admin/ediel/contract-originals/page')).default
    const { registerContractSourceAction, reviewContractOriginalAction } = await import('@/app/admin/ediel/contract-originals/actions')
    const screen = (artifactId?: string) => page(originals({ searchParams: Promise.resolve({ contractId, artifactId }) }))
    try {
      const first = (await screen()).match(/<form\b[^>]*>[^]*?<\/form>/g)?.find(r => r.includes('value="' + kind + '"') && r.includes('name="sourceVersion"'))
      expect(first).toBeTruthy()
      expect(field(first!, 'contractId')).toBe(contractId)
      if (kind === 'contract_requested_method') expect(first).toMatch(/name="requestedMethod"[^>]*>[^]*?<option[^>]*value="Z04"/)
      const supplied: Fields = kind === 'masterdata_declaration'
        ? { identityType: 'person', identity: '199001011239', name: 'Kund', firstName: 'Syntetisk', street: 'Provgatan 2',
            box: '', careOf: '', postalCode: '12345', city: 'Stockholm', country: 'SE', validFrom: startDate }
        : { requestedMethod: 'Z04' }
      const result = await submit(registerContractSourceAction, {
        kind, contractId, environment, sourceVersion: '1', sourceReference: 'Avtalet, sida 1',
        agreement: new File([new Uint8Array(minimalPdf('Avtal'))], 'Avtal.pdf', { type: 'application/pdf' }),
        ...supplied,
      })
      expect(result.artifactId, result.error).toBeTruthy()
      const artifactId = result.artifactId
      expect((await screen(artifactId)).includes('name="decision"')).toBe(false)
      stack.signIn(users[2].id, company)
      const review = (await screen(artifactId)).match(/<form\b[^>]*>[^]*?<\/form>/g)?.find(r => r.includes('name="decision"'))
      expect(review).toBeTruthy()
      const reviewed = await submit(reviewContractOriginalAction, {
        artifactId: field(review!, 'artifactId'), sourceHash: field(review!, 'sourceHash'),
        agreementHash: field(review!, 'agreementHash'), claimsHash: field(review!, 'claimsHash'),
        decision: 'approve', reason: 'Kontrollerad mot samma signerade avtal.',
      })
      expect(reviewed.error).toBeUndefined()
      expect((await screen(artifactId)).includes('Bekräfta tillgänglighet för avtalsprocessen')).toBe(true)
    } finally { storage.mockRestore() }
  }, 120000)
}

it('förbereder Z03 efter att både kundens uppgifter och mätmetod har granskats', async () => {
  stack.signIn(users[2].id, company)
  const { storage } = await customerStorage()
  try {
    const id = firstSwitchId
    const detail = (await import('@/app/admin/operations/switches/[id]/page')).default
    const summary = () => page(detail({ params: Promise.resolve({ id }) }))
    const business = await summary()
    const check = business.match(/<form\b[^>]*>[^]*?<\/form>/g)?.find(r => r.includes('Kontrollera uppgifter'))
    expect(check).toBeTruthy()
    expect(field(check!, 'request_id')).toBe(id)
    const { processCustomerOperationJobs } = await import('@/lib/customer-operations/automation')
    const result = await processCustomerOperationJobs({ workerId: 'lokalt-prov-kundbyte', limit: 10 })
    // Det digitala avtalet har redan prövats direkt vid underskriften.
    // Bara de två jobben för det inskannade avtalet återstår för arbetaren.
    expect(result).toMatchObject({ claimed: 2, completed: 1, needsReview: 0, failed: 0,
      statusNotPersisted: 0, followUpEventFailures: 0, exhaustedTerminalized: 0, errors: [] })
    // De två jobben körs samtidigt för samma byte. Exakt ett utför arbetet och
    // det andra väntar. Vilket som hinner först är inte bestämt.
    const jobs = await signedSwitchJobs(stack.db(), company, digitalCustomerId) as Array<{ status: string }>
    const winner = jobs[0]?.status === 'completed' ? 0 : 1
    expect(jobs).toEqual([
      { digital: false, status: winner === 0 ? 'completed' : 'queued', attempts: 1, trigger: 'contract_signed' },
      { digital: false, status: winner === 1 ? 'completed' : 'queued', attempts: 1, trigger: null },
      { digital: true, status: 'needs_review', attempts: 1, trigger: 'contract_signed' },
    ])
    stack.signIn(REGISTRAR, company)
    const ready = await summary()
    const messages = async (request: unknown) => (await stack.db().query(`select id from public.ediel_messages where company_id=$1 and switch_request_id=$2 and message_code='Z03'`, [company, request])).rows
    expect(await messages(id)).toHaveLength(1)
    stack.signIn(users[2].id, company)
    const events = (await import('@/app/admin/events/page')).default
    const history = await page(events({ searchParams: Promise.resolve({}) }))
    expect(history.includes('/admin/ediel/contract-originals?contractId=' + digitalContractId)).toBe(true)
    expect(result.errors).toEqual([])
    stack.signIn(REGISTRAR, company)
    const other = await page(detail({ params: Promise.resolve({ id: switchId }) }))
    expect(other.length).toBeGreaterThan(0)
    expect(await messages(switchId)).toHaveLength(0)
    expect(ready.includes('Inga kopplade Ediel-meddelanden ännu.')).toBe(false)
    expect(boundary.sent).not.toHaveBeenCalled()
  } finally { storage.mockRestore() }
}, 120000)

if (useNativeTransportProof) {
  function receiveZ03() {
    const [outer, der] = boundary.deliveries[0].toString('latin1').split(/\r?\n\r?\n/)
    expect(outer).toMatch(/Content-Type: application\/pkcs7-mime; smime-type=enveloped-data/i)
    expect(outer).toMatch(/Content-Transfer-Encoding: base64/i)
    expect(outer).toMatch(/To: nat@prov\.example\.invalid/i)
    return principalRecipient().openEnvelope(Buffer.from(der, 'base64')).toString('latin1').split(/\r?\n\r?\n/)
  }

  it('lämnar bara kundens Z03 till det simulerade nätbolaget efter avsändarkontrollerna', async () => {
    stack.signIn(users[2].id, company)
    const { storage } = await customerStorage()
    const detail = (await import('@/app/admin/operations/switches/[id]/page')).default
    const screen = () => page(detail({ params: Promise.resolve({ id: firstSwitchId }) }))
    try {
      const { processEdielOutboxWithResultAction } = await import('@/app/admin/ediel/outbox/actions')
      boundary.acceptOnce = true
      const result = await processEdielOutboxWithResultAction(null, form({ environment, limit: '1' }))
      expect(result).toMatchObject({ sent: 1, failed: 0, blocked: 0, deliveryUncertain: 0 })
      expect(boundary.deliveries).toHaveLength(1)
      const [headers, body] = receiveZ03()
      expect(headers).toMatch(/Content-Type: application\/EDIFACT/i)
      expect(headers).toMatch(/Content-Transfer-Encoding: base64/i)
      const wire = Buffer.from(body, 'base64').toString('latin1')
      expect(wire).toContain('PRODAT')
      expect(wire).toContain('Z03')
      expect(wire).toContain(point)
      expect(wire).not.toContain(digitalPoint)
      stack.signIn(REGISTRAR, company)
      expect((await screen()).includes('Skicka nu')).toBe(false)
      expect(boundary.sent).not.toHaveBeenCalled()
    } finally {
      storage.mockRestore()
      boundary.acceptOnce = false
    }
  }, 120000)

  it('tar emot nätets bekräftelse från den simulerade brevlådan och visar startdatum på bytet', async () => {
    stack.signIn(users[2].id, company)
    const { simulatedZ04, mailboxSource } = await import('./helpers/newPrincipalMockNetwork')
    const { runInboundEdielMailEngine } = await import('@/lib/inbound-mail/edielMailboxPoller')
    const wire = Buffer.from(receiveZ03()[1], 'base64').toString('latin1')
    acceptIncoming(mailboxSource(simulatedZ04(wire, point, startDate, supplierId), SHARED_ADDRESS))
    const result = await runInboundEdielMailEngine({
      environment,
      actorUserId: users[2].id,
      sharedOnly: true,
      force: true,
    })
    expect(result).toMatchObject({ fetchedMessages: 1, storedEmails: 1, processedJobs: 1, failedJobs: 0 })
    expect(result.edielMessageIds).toHaveLength(1)
    const { listEdielMessages } = await import('@/lib/ediel/db')
    const replies = await listEdielMessages({ companyId: company, direction: 'outbound', family: 'APERAK' })
    expect(replies.filter(row => row.related_message_id === result.edielMessageIds[0])).toEqual([
      expect.objectContaining({ company_id: company, grid_owner_id: networkId, ack_outcome: 'positive' }),
    ])
    const detail = (await import('@/app/admin/operations/switches/[id]/page')).default
    const screen = await page(detail({ params: Promise.resolve({ id: firstSwitchId }) }))
    const summary = screen.replace(/<[^>]*>/g, ' ').replace(/ +/g, ' ')
    expect(summary).toContain('Nätägaren har bekräftat bytet')
    expect(summary).toMatch(/Önskad leveransstart (.+?) Bekräftad leveransstart \1 Fullmaktsunderlag/)
    expect(summary).not.toContain('Bekräftad leveransstart Saknas')
    expect(screen.includes('Slutför leverantörsbyte')).toBe(false)
    await advancePrincipalClock(new Date(startDate + 'T09:00:00Z'))
    stack.signIn(users[2].id, company)
    const next = await page(detail({ params: Promise.resolve({ id: firstSwitchId }) }))
    const button = next.match(/<form\b[^>]*>[^]*?<\/form>/g)?.find((r) => r.includes('Slutför leverantörsbyte'))
    expect(button).toBeTruthy()
    expect(field(button!, 'request_id')).toBe(firstSwitchId)
    const { finalizeSupplierSwitchExecutionAction } = await import('@/app/admin/operations/actions')
    await finalizeSupplierSwitchExecutionAction(form({ request_id: firstSwitchId }))
    const after = await page(detail({ params: Promise.resolve({ id: firstSwitchId }) }))
    expect(after.includes('Leverantörsbytet är slutfört.')).toBe(true)
    expect(after.includes('Slutför leverantörsbyte')).toBe(false)
  }, 120000)
  // Samma mätvärden från en adress som ingen har registrerat för nätföretaget (R4456_SIMULATED_ISSUER 2).
  if (process.env.R4456_SIMULATED_ISSUER === '2') it('stoppar mätvärdena från en okänd adress före värden, underlag och utkast', async () => {
    await advancePrincipalClock(new Date(Date.parse(startDate) + 32 * 3600000))
    stack.signIn(users[2].id, company)
    const { simulatedMeterDay, mailboxSource } = await import('./helpers/newPrincipalMockNetwork')
    const { runInboundEdielMailEngine } = await import('@/lib/inbound-mail/edielMailboxPoller')
    const wire = await simulatedMeterDay({
      companyId: company, actorUserId: users[2].id, customerId, siteId, pointId, gridId: networkId,
      external: point, sender: supplierId, agent: transportId,
    }, startDate)
    const mail = mailboxSource(wire, SHARED_ADDRESS).toString('latin1')
    const unknown = mail.replace(/^From: .+$/m, 'From: annan@okand.invalid')
    expect(unknown).not.toBe(mail)
    acceptIncoming(Buffer.from(unknown, 'latin1'))
    // Fler körningar än det riktiga brevet behöver får inte ändra beslutet.
    for (let i = 0; i < 22; i++) {
      const run = await runInboundEdielMailEngine({ environment, actorUserId: users[2].id, sharedOnly: true, force: true, resumeDurableE66: true })
      if (i === 0) expect(run).toMatchObject({ fetchedMessages: 1, storedEmails: 1, processedJobs: 1 })
      expect(run.failedJobs).toBe(0)
    }
    const { listEdielMessages } = await import('@/lib/ediel/db')
    const rows = await listEdielMessages({ companyId: company, direction: 'inbound', family: 'UTILTS' })
    expect(rows).toHaveLength(1)
    const [message] = rows
    const { readUtiltsIssuerIdentityAuthority, utiltsIssuerIdentityFacts } = await import('@/lib/ediel/utilts/issuerIdentityAuthority')
    const { resolveCanonicalMessagePolicy } = await import('@/lib/ediel/core/messagePolicy')
    const policy = resolveCanonicalMessagePolicy(message)!
    const authority = await readUtiltsIssuerIdentityAuthority({ message, policy })
    expect(utiltsIssuerIdentityFacts({ authority, message, policy })).toMatchObject({ status: 'held' })
    const { supabaseService } = await import('@/lib/supabase/service')
    const review = await supabaseService.from('ediel_manual_review_items').select('issue_type,status').eq('company_id', company).eq('ediel_message_id', message.id)
    expect(review).toMatchObject({ error: null, data: [{ issue_type: 'UTILTS_ISSUER_IDENTITY_BASIS_UNAVAILABLE', status: 'open' }] })
    // Handläggarens eget värde före leveransstarten är det enda som finns.
    const values = await supabaseService.from('metering_values').select('id').eq('company_id', company).eq('metering_point_id', pointId).gte('read_at', startDate)
    expect(values).toMatchObject({ error: null, data: [] })
    expect(sealedValues).toBe(0)
    const { POST } = await import('@/app/api/internal/billing/generate-underlay/route')
    const { NextRequest } = await import('next/server')
    const month = startDate.slice(0, 7)
    const res = await POST(new NextRequest('http://localhost/api/internal/billing/generate-underlay', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID(), Origin: 'http://localhost' },
      body: JSON.stringify({ billing_month: month, expected_company_id: company, expected_actor_user_id: users[2].id }),
    }))
    const body = await res.json()
    expect(message.processing_status).toBe('manual_review')
    expect(body.data).toMatchObject({ sourceRows: 0, needsReview: 1, readyForPricing: 0, results: [{ status: 'needs_review', sourceRows: 0, underlayId: null }] })
    stack.signIn(REGISTRAR, company)
    await (await import('./helpers/newPrincipalInvoiceProfile')).configureNewPrincipalInvoiceProfile(company)
    const view = (await import('@/app/admin/billing/page')).default
    const before = await page(view({ searchParams: Promise.resolve({ month }) }))
    const update = before.match(/<form\b[^>]*>[^]*?<\/form>/g)?.find(r => r.includes('Uppdatera fakturaunderlag'))
    expect(update).toBeTruthy()
    const { prepareInvoiceDraftsAction } = await import('@/app/admin/billing/actions')
    await submit(prepareInvoiceDraftsAction, Object.fromEntries(Array.from(update!.matchAll(/<input[^>]*name="([^"]+)"[^>]*value="([^"]*)"/g), v => [v[1], v[2]])))
    const { listInvoiceReviewRows } = await import('@/lib/billing/invoiceReviewData')
    const drafts = await listInvoiceReviewRows({ companyId: company, billingMonth: month, activePath: { provider: 'file_export', environment } })
    expect(drafts.filter(row => row.customerInvoiceId || row.invoiceExportItemId)).toEqual([])
    expect(boundary.deliveries).toHaveLength(1)
  }, 300000)
  else it('tar emot första leveransdygnets kvartar och öppnar fakturaunderlaget', async () => {
    await advancePrincipalClock(new Date(Date.parse(startDate) + 32 * 3600000))
    stack.signIn(users[2].id, company)
    const { simulatedMeterDay, mailboxSource } = await import('./helpers/newPrincipalMockNetwork')
    const { runInboundEdielMailEngine } = await import('@/lib/inbound-mail/edielMailboxPoller')
    const wire = await simulatedMeterDay(
      {
        companyId: company,
        actorUserId: users[2].id,
        customerId,
        siteId,
        pointId,
        gridId: networkId,
        external: point,
        sender: supplierId,
        agent: transportId,
      },
      startDate,
    )
    acceptIncoming(mailboxSource(wire, SHARED_ADDRESS))
    // Nätföretaget är antingen registrerat i förväg (R4456_SIMULATED_ISSUER 1) eller styrkt av brevets egna kontroller (0).
    // Båda vägarna ska nå hela fakturaunderlaget.
    for (let i = 0; i < 22 && !sealedValues; i++) {
      const run = await runInboundEdielMailEngine({
        environment,
        actorUserId: users[2].id,
        sharedOnly: true,
        force: true,
        resumeDurableE66: true,
      })
      expect(run.failedJobs).toBe(0)
      if (i === 0) expect(run).toMatchObject({ fetchedMessages: 1, storedEmails: 1, processedJobs: 1 })
    }
    const { listEdielMessages } = await import('@/lib/ediel/db')
    const rows = await listEdielMessages({ companyId: company, direction: 'inbound', family: 'UTILTS' })
    expect(rows).toHaveLength(1)
    const [message] = rows
    expect(message).toMatchObject({
      message_code: 'E66',
      customer_id: customerId,
      site_id: siteId,
      metering_point_id: pointId,
    })
    const { readUtiltsIssuerIdentityAuthority, utiltsIssuerIdentityFacts } = await import(
      '@/lib/ediel/utilts/issuerIdentityAuthority'
    )
    const { resolveCanonicalMessagePolicy } = await import('@/lib/ediel/core/messagePolicy')
    const policy = resolveCanonicalMessagePolicy(message)!
    const authority = await readUtiltsIssuerIdentityAuthority({ message, policy })
    const issuer = utiltsIssuerIdentityFacts({ authority, message, policy })
    expect(issuer).toMatchObject({ status: 'qualified', holdReason: null })
    const { POST } = await import('@/app/api/internal/billing/generate-underlay/route')
    const { NextRequest } = await import('next/server')
    const res = await POST(
      new NextRequest('http://localhost/api/internal/billing/generate-underlay', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': crypto.randomUUID(),
          Origin: 'http://localhost',
        },
        body: JSON.stringify({
          billing_month: startDate.slice(0, 7),
          expected_company_id: company,
          expected_actor_user_id: users[2].id,
        }),
      }),
    )
    const { data } = await res.json()
    expect(res.ok).toBe(true)
    expect(normalizationErrors).toEqual([])
    expect(sealedValues).toBe(96)
    expect(data).toMatchObject({
      sourceRows: 96,
      needsReview: 0,
      readyForPricing: 1,
      results: [{ status: 'ready_for_pricing', sourceRows: 96, underlayId: expect.any(String) }],
    })
    stack.signIn(REGISTRAR, company)
    await (await import('./helpers/newPrincipalInvoiceProfile')).configureNewPrincipalInvoiceProfile(company)
    const month = startDate.slice(0, 7)
    const view = (await import('@/app/admin/billing/page')).default
    const screen = () => page(view({ searchParams: Promise.resolve({ month }) }))
    const before = await screen()
    const update = before.match(/<form\b[^>]*>[^]*?<\/form>/g)?.find((r) => r.includes('Uppdatera fakturaunderlag'))
    expect(update).toBeTruthy()
    const fields = Object.fromEntries(
      Array.from(update!.matchAll(/<input[^>]*name="([^"]+)"[^>]*value="([^"]*)"/g), (v) => [v[1], v[2]]),
    )
    const { prepareInvoiceDraftsAction } = await import('@/app/admin/billing/actions')
    const prepared = await submit(prepareInvoiceDraftsAction, fields)
    expect(prepared).toMatchObject({ prepared: '1', month })
    const after = await screen()
    const { getInvoiceReviewDetail, listInvoiceReviewRows } = await import('@/lib/billing/invoiceReviewData')
    const drafts = await listInvoiceReviewRows({
      companyId: company,
      billingMonth: month,
      activePath: { provider: 'file_export', environment },
    })
    expect(after.includes('Inga faktureringsunderlag finns för urvalet ännu.')).toBe(false)
    expect(drafts).toMatchObject([{
      customerId, billingMonth: month, underlayId: data.results[0].underlayId,
      totalKwh: 96, status: 'ready_for_review', blocker: null,
      customerInvoiceId: expect.any(String), invoiceExportItemId: expect.any(String),
    }])
    // 96 kWh at the signed 100 öre/kWh, the included addition of 29 SEK per month, plus 25 percent VAT.
    expect(drafts[0].amountIncVat).toBe(156.25)
    const invoiceExportItemId = drafts[0].invoiceExportItemId!
    expect(after).toContain('/admin/billing/invoices/' + invoiceExportItemId)
    expect(await getInvoiceReviewDetail({ companyId: company, invoiceExportItemId })).toMatchObject({
      lifecycleStage: 'invoice_projected',
      customer: { id: customerId },
      invoice: { id: drafts[0].customerInvoiceId, billing_underlay_id: data.results[0].underlayId },
    })
    expect(boundary.deliveries).toHaveLength(1)
  }, 300000)
}

it('låter bara plattformens två superadmin i bolaget verifiera ett eget bolagsbeslut för samma nätägare', async () => {
  const { proposeTrustEditionAction, decideTrustEditionAction } = await import('@/app/admin/ediel/certificate-trust/actions')
  const overview = (await import('@/app/admin/ediel/certificate-trust/page')).default
  // Bolagets egna roller når inte certifikaten, även om de får hantera kommunikation.
  stack.signIn(users[2].id, company)
  await expect(proposeTrustEditionAction(form(recipientRegister()))).rejects.toThrow('Endast plattformens superadmin får hantera certifikat.')
  await expect(overview()).rejects.toThrow()
  await stack.db().query("insert into public.admin_users(user_id,role,is_active) select x,'super_admin',true from unnest($1::uuid[]) x", [[users[1].id, users[2].id]])
  stack.signIn(users[1].id, company)
  await proposeTrustEditionAction(form(recipientRegister()))
  const proposalId = field(await page(overview()), 'proposalId')
  await expect(decideTrustEditionAction(form({ proposalId, decision: 'approve' }))).rejects.toMatchObject({ message: 'ediel_certificate_trust_four_eyes_required' })
  stack.signIn(users[2].id, company)
  const proposed = await page(overview())
  expect(proposed).toContain(GRID.ediel)
  expect(field(proposed, 'proposalId')).toBe(proposalId)
  await decideTrustEditionAction(form({ proposalId, decision: 'approve' }))
  expect(await page(overview())).toContain('Inga öppna förslag.')
})

if (ownerGuide) it('Klickguide från pris och öppnad mejlspärr till den första anmälan', async () => {
  const guide = await import('./helpers/ownerClickGuide')
  stack.signIn(REGISTRAR, company)
  expect(offerId).toBeTruthy()
  const intake = (await import('@/app/admin/customers/intake/page')).default
  stack.signIn(users[2].id, company)
  expect((await page(intake({ searchParams: Promise.resolve({ new: '1' }) }))).includes('Fast el SE3')).toBe(false)
  stack.signIn(REGISTRAR, company)
  const published = await guide.publishChannel(company, offerId, page, 'internal')
  expect(published.success, published.error).toBeTruthy()
  const details = (await import('@/app/admin/companies/[id]/page')).default
  const { registerOwnSupplierAction } = await import('@/app/admin/companies/[id]/own-supplier-actions')
  const own = await (await import('./helpers/companyScreenFlow')).submitScreen(
    await page(details({ params: Promise.resolve({ id: company }) })), '/admin/companies/' + company,
    async browser => {
      await browser.locator('[name=confirm_org_number]').fill('999993-1232')
      await browser.getByRole('button', { name: 'Registrera bolaget som egen elleverantör' }).click()
    }, values => submit(registerOwnSupplierAction, values))
  expect(own.success, own.error).toBeTruthy()
  await guide.openMail(page)
  stack.signIn(users[2].id, company)
  const customer = await guide.createDraft(company, digitalPoint, GRID.area, boundary.recipient, offerId)
  stack.signIn(users[0].id, company)
  await guide.approveSwitch(company, customer, page)
  stack.signIn(users[2].id, company)
  await guide.requestSignature(customer, page)
  expect(boundary.inbox).toHaveLength(0)
  stack.signIn(users[0].id, company)
  await guide.approveMail(company, users[0].id, page)
  expect(await readSwitch(null, 0)).toBeUndefined()
  expect(boundary.inbox).toHaveLength(1)
  stack.signIn(null)
  const { storage } = await customerStorage()
  try {
    await guide.sign(boundary.inbox[0], digitalPoint, page)
    expect(signatureErrors).toEqual([])
  } finally { storage.mockRestore() }
  stack.signIn(users[0].id, company)
  const calls = stack.calls.filter(call => call.method === 'POST' && call.path === 'rpc/gridex_create_supplier_switch_v1')
  expect(switchErrors).toEqual([])
  expect(calls.map(call => call.role)).toEqual(['service_role'])
  // Ägaren ser anläggningsnumret. Mätpunktens interna id visas bara på plattformen.
  const listStart = stack.calls.length
  const ownerRow = await readSwitch(digitalPoint, 1)
  expect(ownerRow).toContain('Digital Provkund')
  expect(ownerRow).toContain(name)
  expect(stack.calls.slice(listStart).some(call => call.method === 'GET' && call.path === 'customers'
    && call.query.includes(customer.id) && call.query.includes('company_id=eq.' + company))).toBe(true)
  expect(ownerRow).toMatch(/href="\/admin\/operations\/switches\/[a-f0-9-]+"/)
  stack.signIn(REGISTRAR, company)
  expect(await readSwitch(customer.point, 1)).toContain(digitalPoint)
  expect(boundary.deliveries).toHaveLength(0)
}, 180000)
