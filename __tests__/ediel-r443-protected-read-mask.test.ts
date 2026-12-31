// r443: R19, G2-SKYDDAD-ID
// Varje läsning som visas för en person döljer en kund med skyddad folkbokföring.
// Verkligt: databasklienten med den gemensamma maskningen, sidorna, routerna, åtgärderna och
// SQL-funktionerna (supabase/schema.sql plus radens migrationer i PGlite).
// Utbytt gräns: inloggningen, Reacts anropsminne per sidvisning, PDF-lagringen och nätet mot Capway.
import { AsyncLocalStorage } from 'node:async_hooks'
import type { PGlite } from '@electric-sql/pglite'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyProtectedCustomerRegister } from './helpers/protectedCustomerRegister'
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
vi.mock('@/lib/customers/poaDocuments', async original => ({ ...await original<typeof import('@/lib/customers/poaDocuments')>(), readStoredPoaPdf: async () => Buffer.from('%PDF-fullmakt'), ensurePoaPdfArchive: async () => ({ pdf: Buffer.from('%PDF-fullmakt') }) }))

import CustomerDuplicatesPage from '@/app/admin/customers/duplicates/page'
import InvoiceReviewDetailPage from '@/app/admin/billing/invoices/[id]/page'
import PowersOfAttorneyPage from '@/app/admin/powers-of-attorney/page'
import { GET as switchFormOptions } from '@/app/api/admin/customer-switch-form-options/route'
import { GET as poaDocument } from '@/app/api/admin/powers-of-attorney/[powerOfAttorneyId]/document/route'
import CustomerName from '@/components/admin/CustomerName'
import { listTenantSupportCustomerOptions } from '@/lib/customer-cases/support'
import { showsCustomersOwnData, withProtectedCustomerMask } from '@/lib/customers/protectedCustomerMask'
import { customerFileAccess, protectedCustomerAccess, registerProtectedIdentity } from '@/lib/customers/protectedIdentity'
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
  await applyProtectedCustomerRegister(db)
  await db.exec('alter role service_role with bypassrls; grant usage on schema extensions to service_role; grant execute on all functions in schema extensions to service_role')
  // The seed rows of the correction and retention journals are not part of the schema export.
  await db.exec('alter table public.customer_sites disable trigger e035_process_after_write')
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
  await db.query(`insert into public.ediel_messages(id,company_id,customer_id,direction,message_family,message_code) values($1,$2,$3,'outbound','PRODAT','Z03')`, [sentMessage, alfa, person])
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

  it('listan över saknade PDF:er läser maskerat och lämnar bara ut id, även för en skyddad kund med sparad PDF', async () => {
    const { poaIdsNeedingPdf } = await import('@/lib/customers/poaDocuments')
    const { poaMailEvidenceFingerprint } = await import('@/lib/email/poaMailEvidence')
    const { data } = await supabaseService.from('powers_of_attorney').select('*').in('id', [poa, poaNeighbour])
    const save = async (id: string, path: string | null, fingerprint: string) => {
      await io.db.exec('set session_replication_role = replica')
      await io.db.query(`update public.powers_of_attorney set document_path=$2,metadata=$3 where id=$1`, [id, path, JSON.stringify({ document_archive: { sha256: 'a'.repeat(64), evidence_sha256: fingerprint } })])
      await io.db.exec('set session_replication_role = origin')
    }
    const current = new Map((data as Array<Record<string, unknown>>).map(row => [String(row.id), poaMailEvidenceFingerprint(row)]))
    const missing = () => inPage(async () => [...await poaIdsNeedingPdf(supabaseService, [poa, poaNeighbour])])
    asUser(handler)
    try {
      for (const id of [poa, poaNeighbour]) await save(id, `arkiv/${id}.pdf`, current.get(id)!)
      expect(await missing()).toEqual([])
      const list = await html(() => PowersOfAttorneyPage({ searchParams: Promise.resolve({}) }))
      noSecret(list)
      expect(list.match(/Öppna PDF/g)).toHaveLength(2)
      // Motprov: en vanlig kunds gamla PDF och en skyddad kunds saknade PDF räknas fortfarande.
      await save(poaNeighbour, `arkiv/${poaNeighbour}.pdf`, 'äldre')
      expect(await missing()).toEqual([poaNeighbour])
      await save(poa, null, current.get(poa)!)
      expect((await missing()).sort()).toEqual([poa, poaNeighbour].sort())
    } finally { for (const id of [poa, poaNeighbour]) await save(id, null, '') }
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

  // Läses utanför en sida, där inget maskeras av sig självt: läsningens egen prövning måste räcka.
  it('valet av kund till första anmälan och ägarens granskning av första mejlet döljer en skyddad kund', async () => {
    const { readFirstSwitchContracts } = await import('@/lib/ediel/production/firstSwitchContracts')
    const { readFirstMailView } = await import('@/lib/email/firstMailApproval')
    const other = uid(0x51), mailHidden = uid(0x52), mailShown = uid(0x53), real = io.fetch
    await io.db.exec('set session_replication_role = replica')
    await io.db.query(`update public.customer_contracts set status='draft',energy_direction='consumption' where id=$1`, [agreement])
    await io.db.query(`insert into public.customer_contracts(id,company_id,customer_id,status,energy_direction) values($1,$2,$3,'draft','consumption')`, [other, alfa, neighbour])
    for (const [id, customer, name, email] of [[mailHidden, person, 'Skyddet Testperson', 'hemlig@example.test'], [mailShown, neighbour, 'Vanlig Granne', 'granne@example.test']])
      await io.db.query(`insert into public.tenant_email_outbox(id,company_id,customer_id,email_type,to_email,subject,html_body,status,blocked_reason)
        values($1,$2,$3,'contract.signature_requested',$4,$5,$5,'blocked_tenant_state','first_mail_owner_consent_required')`, [id, alfa, customer, email, `Hej ${name}`])
    await io.db.exec('set session_replication_role = origin')
    // Vem som är ägare och om mejlet får godkännas prövas i egna databasprov.
    io.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => String(input).includes('gridex_first_mail_overview_v1') ? Response.json({ ownerUserId: ordinary, decisions: [] })
      : String(input).includes('gridex_review_first_mail_v1') ? Response.json({ message: 'prov' }, { status: 400 })
      : /_email_outbox\?/.test(String(input)) ? counted(await real(input, init)) : real(input, init)) as typeof fetch
    // Databasbryggan räknar inte raderna åt frågan, det gör den riktiga tjänsten.
    const counted = async (answer: Response) => {
      const text = await answer.text(), found = JSON.parse(text) as unknown
      return new Response(text, { status: answer.status, headers: { 'content-type': 'application/json', ...(Array.isArray(found) ? { 'content-range': `0-0/${found.length}` } : {}) } })
    }
    try {
      const choices = await readFirstSwitchContracts(alfa)
      noSecret(choices)
      expect(choices.rows.map(row => [row.customerId, row.customer])).toEqual([[neighbour, expect.stringContaining('Vanlig Granne')]])
      const denied = await audited('document_denied', ordinary)
      const view = await readFirstMailView(alfa, ordinary)
      noSecret(view)
      expect(await audited('document_denied', ordinary)).toBe(denied + 1)
      expect(view.items.find(row => row.id === mailHidden)).toMatchObject({ recipientName: 'Skyddade uppgifter', recipientAddress: '', subject: '', content: '', approval: null })
      expect(view.items.find(row => row.id === mailShown)).toMatchObject({ recipientName: expect.stringContaining('Vanlig Granne'), recipientAddress: 'granne@example.test', content: 'Hej Vanlig Granne' })
      // Den som inte är ägare får inget av mejlens innehåll.
      expect((await readFirstMailView(alfa, handler)).items).toEqual([])
    } finally {
      io.fetch = real
      await io.db.exec('set session_replication_role = replica')
      await io.db.query('delete from public.tenant_email_outbox where id=any($1)', [[mailHidden, mailShown]])
      await io.db.query('delete from public.customer_contracts where id=$1', [other])
      await io.db.exec('set session_replication_role = origin')
    }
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
