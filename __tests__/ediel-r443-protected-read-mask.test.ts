// r443: R19, G2-SKYDDAD-ID
// Varje läsning som visas för en person döljer en kund med skyddad folkbokföring.
// Verkligt: databasklienten med den gemensamma maskningen, sidorna, routerna, åtgärderna och
// SQL-funktionerna (supabase/schema.sql plus radens migrationer i PGlite).
// Utbytt gräns: inloggningen, Reacts anropsminne per sidvisning, PDF-lagringen och nätet mot Capway.
import { AsyncLocalStorage } from 'node:async_hooks'
import fs from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { selectAs } from './helpers/twoTenantNativeSql'

const io = vi.hoisted(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://synthetic.example.test'
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'synthetic-anon-key'
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'synthetic-service-key'
  return { db: null as unknown as PGlite, fetch: null as unknown as typeof fetch, user: '', company: '', permissions: [] as string[],
    page: null as unknown as AsyncLocalStorage<Map<unknown, unknown>> }
})
vi.mock('server-only', () => ({}))
// React keeps one value per rendered request, and none outside a render.
vi.mock('react', async original => {
  const react = await original<typeof import('react')>()
  io.page = new AsyncLocalStorage()
  return { ...react, cache: (work: (...args: unknown[]) => unknown) => (...args: unknown[]) => {
    const store = io.page.getStore()
    if (!store) return work(...args)
    const kept = (store.get(work) ?? new Map()) as Map<string, unknown>
    store.set(work, kept)
    const key = JSON.stringify(args)
    if (!kept.has(key)) kept.set(key, work(...args))
    return kept.get(key)
  } }
})
vi.mock('@/lib/supabase/server', async () => {
  const { supabaseService } = await import('@/lib/supabase/service')
  return { createSupabaseServerClient: async () => supabaseService }
})
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('NEXT_NOT_FOUND') }, unstable_rethrow: () => undefined,
  redirect: (url: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { url }) } }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: ({ title }: { title: string }) => title }))
vi.mock('@/lib/tenant/adminScope', () => {
  const scope = async () => ({ isPlatformAdmin: false, companyId: io.company, companyName: 'ALFA' })
  return { resolveAdminTenantReadScope: scope, resolveAdminSelectedCompanyReadScope: scope, tenantReadCompanyId: (_: boolean, id: string) => id }
})
vi.mock('@/lib/admin/actionPresentation', () => ({ canPresentCompanyOperationalAction: async () => false, canPresentAdminLink: () => false }))
const guard = () => ({ userId: io.user, companyId: io.company, permissions: io.permissions, roles: [], email: null, isAdmin: true, isPlatformAdmin: false })
vi.mock('@/lib/admin/guards', () => ({ requireAdminPageKeyAccess: async () => guard(), isPlatformAdminContext: () => false }))
vi.mock('@/lib/auth/requirePermissionServer', () => ({ requirePermissionServer: async () => guard() }))
vi.mock('@/lib/admin/apiGuards', () => ({ requireAdminApiAccess: async () => ({ guard: guard() }), requireAdminReadableCompany: async () => io.company,
  jsonError: (error: string, status: number) => Response.json({ error }, { status }), apiErrorResponse: (error: Error, status: number) => Response.json({ error: error.message }, { status }) }))
vi.mock('@/lib/tenant/entityGuards', () => ({ assertCompanyAccessForGuard: async (company: string, actor: { companyId: string }) => { if (company !== actor.companyId) throw new Error('nekad') },
  loadCustomerTenantContext: async (_: string, actor: { companyId: string }) => ({ companyId: actor.companyId }) }))
vi.mock('@/lib/masterdata/selfSupplier', () => ({ resolveOwnElectricitySupplier: async () => ({ supplier: null, resolution: null }) }))
vi.mock('@/lib/tenant/governance', async original => ({ ...await original<object>(), requireCompanyOperationalForWrites: async () => undefined }))
vi.mock('@/lib/customers/poaDocuments', () => ({ ensurePoaPdfArchive: async () => ({ pdf: Buffer.from('%PDF-fullmakt') }) }))

import CustomerDuplicatesPage from '@/app/admin/customers/duplicates/page'
import InvoiceReviewDetailPage from '@/app/admin/billing/invoices/[id]/page'
import PowersOfAttorneyPage from '@/app/admin/powers-of-attorney/page'
import { GET as switchFormOptions } from '@/app/api/admin/customer-switch-form-options/route'
import { GET as poaDocument } from '@/app/api/admin/powers-of-attorney/[powerOfAttorneyId]/document/route'
import CustomerName from '@/components/admin/CustomerName'
import { createPartnerExport } from '@/lib/cis/db-data'
import { listTenantSupportCustomerOptions } from '@/lib/customer-cases/support'
import { showsCustomersOwnData, withProtectedCustomerMask } from '@/lib/customers/protectedCustomerMask'
import { customerFileAccess, protectedCustomerAccess, registerProtectedIdentity, revokeProtectedIdentity, readProtectedIdentityCases } from '@/lib/customers/protectedIdentity'
import { partitionRestrictedInvoiceRows } from '@/lib/gdpr/invoiceExportRestriction'
import { listCustomersForInfoRequestSelector } from '@/lib/onboarding/infoRequests'
import { supabaseService } from '@/lib/supabase/service'

const KEY = 'customers.protected_identity.manage'
const uid = (n: number) => `7f000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const alfa = uid(0xa), beta = uid(0xb), handler = uid(0xa1), ordinary = uid(0xa2), foreignHandler = uid(0xb1)
const person = uid(0xc1), neighbour = uid(0xc2), twin = uid(0xc3), foreignPerson = uid(0xc4)
const site = uid(0xf1), run = uid(0x11), item = uid(0x12), poa = uid(0x21), poaNeighbour = uid(0x22), foreignPoa = uid(0x23)
const agreement = uid(0x31), agreementFile = uid(0x32), sentMessage = uid(0x33), changeSource = uid(0x34)
const SECRETS = ['Skyddet', 'Testperson', '199001011239', '1239', 'hemlig@example.test', '0700000001', 'Hemliga gatan']
const LABEL = 'Begränsade uppgifter'

/** One rendered page: the request store exists, as in Next. */
const inPage = <T>(work: () => Promise<T>) => io.page.run(new Map(), work)
const html = (work: () => Promise<ReactElement>) => inPage(async () => renderToStaticMarkup(await work()))
const asUser = (user: string, company = alfa) => { io.user = user; io.company = company; io.permissions = user === ordinary ? ['customers.read'] : ['customers.read', KEY] }
const rows = async <T>(sql: string, args: unknown[] = []) => (await io.db.query<T>(sql, args)).rows
const noSecret = (value: unknown) => { const text = typeof value === 'string' ? value : JSON.stringify(value); for (const secret of SECRETS) expect(text).not.toContain(secret) }
const audited = async (action: string, user: string) => (await rows(`select 1 from public.audit_logs where action=$1 and actor_user_id=$2`, [`protected_identity.${action}`, user])).length

beforeAll(async () => {
  io.db = await createFullCanonicalDatabase()
  const db = io.db
  for (const file of ['20261223500000_customer_protected_identity_grid_binding.sql', '20261223520000_protected_customer_read_and_partner_hold.sql',
    '20261223530000_protected_customer_message_guards.sql']) {
    await db.exec(fs.readFileSync(`supabase/migrations/${file}`, 'utf8'))
  }
  await db.exec('alter role service_role with bypassrls; grant usage on schema extensions to service_role; grant execute on all functions in schema extensions to service_role')
  // The seed rows of the correction and retention journals are not part of the schema export.
  await db.exec('alter table public.customer_sites disable trigger e035_process_after_write')
  for (const table of ['partner_exports', 'invoice_export_items']) {
    await db.exec(`alter table public.${table} disable trigger zz_finance_actual_source_consumption; alter table public.${table} disable trigger zz_finance_retention_target`)
  }
  await db.exec('set session_replication_role = replica')
  await db.query(`insert into auth.users(id,email_confirmed_at) select unnest($1::uuid[]),now()`, [[handler, ordinary, foreignHandler]])
  await db.query(`insert into public.user_profiles(id,user_status) select unnest($1::uuid[]),'active'`, [[handler, ordinary, foreignHandler]])
  await db.query(`insert into public.companies(id,name,status) values($1,'ALFA','active'),($2,'BETA','active')`, [alfa, beta])
  await db.query(`insert into public.company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at) values
    ($1,$2,'member','active',true,now()),($1,$3,'admin','active',true,now()),($4,$5,'member','active',true,now())`, [alfa, handler, ordinary, beta, foreignHandler])
  await db.exec(`insert into public.permissions(key,name) values('customers.read','r') on conflict do nothing`)
  await db.query(`insert into public.user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
    select m.u,m.c,p.id,p.key,'allow','active',true from (values($1::uuid,$2::uuid,true),($3,$2,false),($4,$5,true)) m(u,c,h)
    join public.permissions p on p.key='customers.read' or (p.key='${KEY}' and m.h)`, [handler, alfa, ordinary, foreignHandler, beta])
  // The protected customer and "twin" share an e-mail address; neighbour and twin share a name.
  await db.query(`insert into public.customers(id,company_id,customer_type,status,customer_number,full_name,first_name,last_name,personal_number,email,phone) values
    ($1,$2,'private','active','K-1','Skyddet Testperson','Skyddet','Testperson','199001011239','hemlig@example.test','0700000001'),
    ($3,$2,'private','active','K-2','Vanlig Granne','Vanlig','Granne','198001011230','granne@example.test','0700000002'),
    ($4,$2,'private','active','K-3','Vanlig Granne','Vanlig','Granne','197001011230','hemlig@example.test','0700000003'),
    ($5,$6,'private','active','B-1','Skyddet Testperson','Skyddet','Testperson','199001011239','annan@example.test',null)`,
  [person, alfa, neighbour, twin, foreignPerson, beta])
  await db.query(`insert into public.customer_sites(id,company_id,customer_id,site_name,street,postal_code,city) values($1,$2,$3,'Hemliga gatan 1','Hemliga gatan 1','11122','Teststad')`, [site, alfa, person])
  const snapshot = (name: string) => JSON.stringify({ customer: { name, identity: '199001011239' }, legal_text_title: 'Fullmakt' })
  await db.query(`insert into public.powers_of_attorney(id,company_id,customer_id,scope,status,reference,signer_name,signer_identity_number,fullmakt_snapshot,accepted_at,signed_at) values
    ($1,$2,$3,'supplier_switch','signed','F-1','Skyddet Testperson','199001011239',$4,now(),now()),($5,$2,$6,'supplier_switch','signed','F-2','Vanlig Granne','198001011230',$7,now(),now()),
    ($8,$9,$10,'supplier_switch','signed','F-3','Skyddet Testperson','199001011239',$4,now(),now())`,
  [poa, alfa, person, snapshot('Skyddet Testperson'), poaNeighbour, neighbour, snapshot('Vanlig Granne'), foreignPoa, beta, foreignPerson])
  await db.query(`insert into public.invoice_export_items(id,company_id,export_run_id,customer_id,status) values($1,$2,$3,$4,'pending')`, [item, alfa, run, person])
  // Journal triggers that run even in replica mode need the same seed rows.
  for (const table of ['customer_contracts', 'ediel_messages']) await db.exec(`alter table public.${table} disable trigger user`)
  await db.query(`insert into public.customer_contracts(id,company_id,customer_id) values($1,$2,$3)`, [agreement, alfa, person])
  await db.query(`insert into public.customer_contract_documents(id,company_id,customer_contract_id,document_type,document_sha256) values($1,$2,$3,'signed_agreement',$4)`, [agreementFile, alfa, agreement, 'a'.repeat(64)])
  await db.query(`insert into public.ediel_messages(id,company_id,customer_id,direction,message_family) values($1,$2,$3,'outbound','PRODAT')`, [sentMessage, alfa, person])
  await db.query(`insert into gridex_requested_customer_changes.artifacts(id,company_id,environment,agreement_id,supply_period_id,contract_id,raw_payload,claims,claims_hash,source_bytes,source_hash,source_reference,source_version,submitted_by)
    values($1,$2,'test',$3,$3,$4,'x','{}',$5,'\\x41',encode(sha256('\\x41'),'hex'),'r','1',$6)`, [changeSource, alfa, uid(0x35), agreement, 'a'.repeat(64), handler])
  await db.exec('set session_replication_role = origin')
  const { committedServiceFetch } = await import('./helpers/committedServiceBridge')
  io.fetch = committedServiceFetch(() => io.db) as typeof fetch
  // Two reads the bridge has no grammar for; neither concerns a customer in the fixture.
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => /\/(electricity_suppliers|grid_owner_information_requests)\?/.test(String(input))
    ? Promise.resolve(Response.json([])) : io.fetch(input, init))
  await registerProtectedIdentity({ companyId: alfa, actorUserId: handler }, { customerId: person, evidenceReference: 'UNDERLAG-1', evidenceDate: '2026-12-01' })
}, 180_000)
afterAll(async () => { vi.unstubAllGlobals(); await io.db?.close() })
beforeEach(() => asUser(ordinary))

describe('skyddad kund döljs i varje läsning (R19)', () => {
  it('dubblettlistan visar inte kunden och röjer inte att e-postadressen är hens', async () => {
    const page = await html(() => CustomerDuplicatesPage())
    // K-3 has the same e-mail address and is shown with it, but not as somebody's duplicate.
    noSecret(page.replace('E-post: hemlig@example.test', ''))
    expect(page).toContain('Samma namn')
    expect(page).toContain('Vanlig Granne')
    expect(page).not.toContain('Samma e-post')
    expect(page).not.toContain('K-1')
  }, 30_000)

  it('kundnamn, kundväljare och fullmaktslista visar neutral text men behåller kundnumret', async () => {
    const [name, support, info] = await inPage(async () => [renderToStaticMarkup(await CustomerName({ id: person })),
      await listTenantSupportCustomerOptions(alfa), await listCustomersForInfoRequestSelector(alfa)] as const)
    expect(name).toBe(`${LABEL} (K-1)`)
    for (const options of [support, info]) {
      noSecret(options.filter(option => option.id !== twin))
      expect(options.find(option => option.id === person)?.label).toContain(LABEL)
      expect(options.find(option => option.id === neighbour)?.label).toContain('Vanlig Granne')
    }
    const list = await html(() => PowersOfAttorneyPage({ searchParams: Promise.resolve({}) }))
    noSecret(list)
    expect(list).toContain(LABEL)
    expect(list).toContain('Vanlig Granne')
  }, 30_000)

  it('en sökning på namn eller e-post hittar inte kunden, men kundnumret gör det', async () => {
    const find = (column: string, value: string) => inPage(async () => (await supabaseService.from('customers').select('customer_number').eq('company_id', alfa).eq(column, value).order('customer_number')).data)
    expect(await find('email', 'hemlig@example.test')).toEqual([{ customer_number: 'K-3' }])
    expect(await find('personal_number', '199001011239')).toEqual([])
    expect(await find('customer_number', 'K-1')).toEqual([{ customer_number: 'K-1' }])
    const signed = await inPage(async () => (await supabaseService.from('powers_of_attorney').select('reference').eq('company_id', alfa).ilike('signer_name', '%Testperson%')).data)
    expect(signed).toEqual([])
  }, 30_000)

  it('ett API-svar lämnar tomma fält i stället för text i e-post och nummer', async () => {
    const answer = await (await switchFormOptions(Object.assign(new Request('https://ops.example.test/x'), { nextUrl: new URL(`https://ops.example.test/x?customerId=${person}`) }) as never)).json()
    expect(answer.customer).toEqual({ id: person, customer_type: 'private', first_name: null, last_name: null, company_name: LABEL, org_number: null, personal_number: null })
    noSecret(answer)
  }, 30_000)

  it('fakturan och fullmakten öppnas bara med behörigheten, och varje försök loggas', async () => {
    const invoice = () => InvoiceReviewDetailPage({ params: Promise.resolve({ id: item }) })
    const denied = await html(invoice)
    expect(denied).toContain('Fakturan är begränsad')
    noSecret(denied)
    expect(await audited('invoice_denied', ordinary)).toBe(1)
    const pdf = (id: string) => poaDocument(Object.assign(new Request('https://ops.example.test/x'), { nextUrl: new URL('https://ops.example.test/x') }) as never, { params: Promise.resolve({ powerOfAttorneyId: id }) })
    const refused = await pdf(poa)
    expect([refused.status, await refused.json()]).toEqual([403, { error: 'Kunden hanteras av behörig handläggare.' }])
    expect((await pdf(poaNeighbour)).status).toBe(200)
    expect(await audited('power_of_attorney_denied', ordinary)).toBe(1)

    asUser(handler)
    await expect(inPage(invoice)).rejects.toThrow('Fakturan saknar uppgifter') // past the restriction, into the invoice's own check
    expect(await audited('invoice_viewed', handler)).toBe(1)
    const opened = await pdf(poa)
    expect([opened.status, await opened.text()]).toEqual([200, '%PDF-fullmakt'])
    expect(await audited('power_of_attorney_viewed', handler)).toBe(1)

    // Another company: neither its handler nor its permission reaches ALFA's documents.
    asUser(foreignHandler, beta)
    expect((await pdf(poa)).status).toBe(404)
    expect((await pdf(foreignPoa)).status).toBe(200) // BETA has not registered any protection
    expect(await protectedCustomerAccess({ companyId: alfa, actorUserId: foreignHandler, customerId: person, subject: 'invoice' })).toBe('denied')
  }, 30_000)

  it('avtal, sända Ediel-meddelanden och arkiverade underlag följer samma prövning', async () => {
    const ask = (userId: string, companyId: string, file: string) => customerFileAccess({ companyId, userId }, file)
    for (const file of [agreementFile, sentMessage, changeSource, item]) {
      expect([await ask(ordinary, alfa, file), await ask(handler, alfa, file)]).toEqual(['denied', 'allowed'])
      expect(await ask(foreignHandler, beta, file)).toBe('none') // the file is not BETA's, so its own read finds nothing
    }
    expect(await audited('document_denied', ordinary)).toBe(4)
  }, 30_000)

  it('den behöriga ser uppgifterna först när kunden öppnats och loggats, och bara på den sidan', async () => {
    asUser(handler)
    const name = async () => renderToStaticMarkup(await CustomerName({ id: person }))
    expect(await inPage(name)).toBe(`${LABEL} (K-1)`)
    const seen = await audited('card_viewed', handler)
    const shown = await inPage(async () => {
      await protectedCustomerAccess({ companyId: alfa, actorUserId: handler, customerId: person })
      return name()
    })
    expect(shown).toBe('Skyddet Testperson (K-1)')
    expect(await audited('card_viewed', handler)).toBe(seen + 1)
    expect(await inPage(name)).toBe(`${LABEL} (K-1)`)
  }, 30_000)

  it('kunden själv och systemets egna jobb läser de riktiga uppgifterna', async () => {
    const read = async () => (await supabaseService.from('customers').select('full_name').eq('id', person).single()).data
    expect(await inPage(async () => { showsCustomersOwnData(); return read() })).toEqual({ full_name: 'Skyddet Testperson' })
    expect(await read()).toEqual({ full_name: 'Skyddet Testperson' })
    expect(await withProtectedCustomerMask(read)()).toEqual({ full_name: LABEL })
  }, 30_000)

  it('en dold uppgift som skickas tillbaka i ett formulär sparas aldrig', async () => {
    const saved = await supabaseService.from('customers').update({ email: LABEL }).eq('id', person)
    expect(saved.error?.message).toContain('protected_customer_masked_value_not_saved')
    expect(await rows('select email from public.customers where id=$1', [person])).toEqual([{ email: 'hemlig@example.test' }])
  }, 30_000)

  it('kan registret inte läsas visas ingenting', async () => {
    const real = io.fetch
    io.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => String(input).includes('gridex_protected_customer_links_v1')
      ? Response.json({ message: 'nere' }, { status: 503 }) : real(input, init)) as typeof fetch
    try {
      const answer = await inPage(async () => supabaseService.from('customers').select('full_name').eq('id', neighbour))
      expect(answer.data).toBeNull()
      expect(answer.error?.message).toContain('protected_customer_scope_unavailable')
    } finally { io.fetch = real }
  }, 30_000)

  it('med egen session ser vanlig personal inte fullmakter eller fakturaposter för kunden', async () => {
    const visible = async (userId: string) => (await selectAs(io.db, { role: 'authenticated', userId }, 'select reference from public.powers_of_attorney order by 1')).data
    expect(await visible(ordinary)).toEqual([{ reference: 'F-2' }])
    expect(await visible(handler)).toEqual([{ reference: 'F-1' }, { reference: 'F-2' }])
    expect(await visible(foreignHandler)).toEqual([{ reference: 'F-3' }])
  }, 30_000)
})

describe('exporten till faktureringspartnern hålls tills ägaren har svarat (R19)', () => {
  const held = (operation: string, customer = person) => rows<{ r: boolean }>('select public.gridex_customer_processing_restricted_v1($1,$2,$3) r', [alfa, customer, operation]).then(found => found[0].r)
  const invoice = (customer: string) => rows<{ status: string; error_code: string | null }>(
    `insert into public.invoice_export_items(company_id,export_run_id,customer_id,status) values($1,$2,$3,'pending') returning status,error_code`, [alfa, run, customer])

  it('håller fakturafil, överföring och partnerexport, men inte andra behandlingar eller kunder', async () => {
    expect([await held('invoice_export'), await held('partner_export'), await held('communications'), await held('invoice_export', neighbour)]).toEqual([true, true, false, false])
    const line = (id: string, customer: string) => ({ id, customer_id: customer })
    expect(await partitionRestrictedInvoiceRows(alfa, [line('a', person), line('b', neighbour)])).toEqual({ allowed: [line('b', neighbour)], held: [line('a', person)] })
    await expect(createPartnerExport({ actorUserId: ordinary, customerId: person, exportKind: 'customer_snapshot', targetSystem: 'partner' })).rejects.toThrow('Exporten till faktureringspartnern hålls.')
    // Also when the application is passed by.
    await expect(io.db.query(`insert into public.partner_exports(company_id,customer_id,export_kind,target_system) values($1,$2,'customer_snapshot','partner')`, [alfa, person])).rejects.toThrow('customer_processing_restricted')
    expect(await rows('select 1 from public.partner_exports')).toEqual([])
  }, 30_000)

  it('en ny faktura spärras för granskning och släpps när skyddet upphört', async () => {
    await io.db.exec('set session_replication_role = origin')
    await io.db.query('alter table public.invoice_export_items drop constraint if exists invoice_export_items_export_run_id_fkey')
    expect(await invoice(person)).toEqual([{ status: 'restricted_review', error_code: 'customer_processing_restricted' }])
    expect(await invoice(neighbour)).toEqual([{ status: 'pending', error_code: null }])
    const scope = { companyId: alfa, actorUserId: handler }
    const [open] = await readProtectedIdentityCases(scope)
    expect(open.history.map(event => event.action)).toContain('protected_identity.invoice_denied')
    await revokeProtectedIdentity(scope, open.id, 'Skyddet upphörde')
    expect(await held('invoice_export')).toBe(false)
    expect(await invoice(person)).toEqual([{ status: 'pending', error_code: null }])
  }, 30_000)
})
