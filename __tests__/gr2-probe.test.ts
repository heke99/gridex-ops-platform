// r4456: R19, F12
// Skyddet följer personen när kundkort slås ihop: filer, kundkort, identitetsändring, kundintag, import
// och ärenden prövas likadant för varje kort som hör till samma person i samma bolag.
// Verkligt: supabase/schema.sql plus radens migrering i PGlite, serverkoden och databasklienten.
// Utbytt gräns: inloggningen, importens AI-tolkning och själva numerändringen efter prövningen.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'
import { selectAs } from './helpers/twoTenantNativeSql'

const io = vi.hoisted(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://synthetic.example.test'
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'synthetic-anon-key'
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'synthetic-service-key'
  return { db: null as unknown as PGlite, user: '', company: '', changed: [] as string[], broken: '' as string, answer: undefined as unknown }
})
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/customers/adminIntakeScope', () => ({ requireAdminCustomerIntakeContext: async () => ({ actor: { userId: io.user }, companyId: io.company }) }))
vi.mock('@/app/admin/customers/actions.part-3', () => ({ recordDocumentAiExtractionForImport: async () => undefined }))
vi.mock('@/lib/admin/guards', async original => ({ ...await original<object>(), requireAdminActionAccess: async () => ({ userId: io.user, companyId: io.company }),
  requireCompanyOperationalActionAccess: async (company: string) => { if (company !== io.company) throw new Error('Forbidden'); return { userId: io.user, companyId: company } } }))
vi.mock('@/lib/tenant/scope', async original => ({ ...await original<object>(), assertUserCanOperateCompany: async (_: string, company: string) => company }))
vi.mock('@/app/admin/customers/[id]/profile-actions.part-1', async original => ({ ...await original<object>(), getActorUserId: async () => io.user }))
vi.mock('@/lib/customer-service/identityChange', async original => ({ ...await original<object>(),
  requestCustomerIdentityChange: async (input: { customerId: string }) => { io.changed.push(input.customerId); return { status: 'applied', requestId: input.customerId } } }))

vi.mock('@/lib/admin/apiGuards', async original => ({ ...await original<object>(), requireAdminApiAccess: async () => ({ guard: { userId: io.user, companyId: io.company, isPlatformAdmin: false }, response: null }) }))
vi.mock('@/lib/tenant/entityGuards', async original => ({ ...await original<object>(), assertCompanyAccessForGuard: async () => undefined }))
vi.mock('@/lib/customers/poaDocuments', async original => ({ ...await original<object>(), ensurePoaPdfArchive: async () => ({ pdf: new Uint8Array([1, 2, 3]) }) }))
vi.mock('@/lib/ediel/production/customerLifeEventExport', () => ({ readCustomerLifeEventExportProjection: async () => null }))
vi.mock('@/lib/ediel/production/customerMasterdataSource', async original => ({ ...await original<object>(), prepareCustomerMasterdataSource: async () => undefined }))
import { GET as poaGet } from '@/app/api/admin/powers-of-attorney/[powerOfAttorneyId]/document/route'
import { buildCustomerIdentityPayload, buildSitePayload, getCustomerExportContext } from '@/lib/cis/db-shared'
import { createPartnerExport } from '@/lib/cis/db-data'
import { listDuplicateCustomerGroups } from '@/lib/customers/duplicates'
import { getCustomers, listCustomersPageForCompany } from '@/lib/customers/getCustomers'
import { resolveSwedishProdatCustomerIdentity } from '@/lib/ediel/prodat/customerIdentity'
import { requestIdentityChangeAction } from '@/app/admin/customers/[id]/identity-actions'
import { findIntakeDuplicateMatches, INTAKE_FOR_AUTHORISED_HANDLER, mapUnknownErrorToIntakeState } from '@/app/admin/customers/actions.part-2'
import { previewCustomerImportAction } from '@/app/admin/customers/actions.part-4'
import { mergeCustomersAction } from '@/app/admin/customers/duplicates/actions'
import { withProtectedCustomerMask } from '@/lib/customers/protectedCustomerMask'
import {
  bindProtectedIdentity, customerFileAccess, protectedCustomerAccess, protectedCustomerIds, readProtectedIdentityCases, registerProtectedIdentity, revokeProtectedIdentity,
} from '@/lib/customers/protectedIdentity'
import { publicReference } from '@/lib/integrations/publicReferences'
import { findStaffCase } from '@/lib/staff-api/cases'
import { findStaffCustomer } from '@/lib/staff-api/customers'
import { supabaseService } from '@/lib/supabase/service'

const MIGRATION = '20261226600000_protected_person_across_merged_cards'
const KEY = 'customers.protected_identity.manage'
const LABEL = 'Begränsade uppgifter'
const uid = (n: number) => `7a000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const other = (id: string, kind: number) => `${id.slice(0, 6)}${String(kind).padStart(2, '0')}${id.slice(8)}`
const alfa = uid(0xa), beta = uid(0xb), handler = uid(0xa1), ordinary = uid(0xa2), foreignHandler = uid(0xb1), grid = uid(0xd1)
const site = (card: string) => other(card, 1), point = (card: string) => other(card, 2), message = (card: string) => other(card, 3), caseId = (card: string) => other(card, 4)

// En person per rad: korten i den ordning de slogs ihop, och vilket kort skyddet registrerades på.
const PEOPLE = [
  { name: 'X→Y, skydd på X', cards: [uid(1), uid(2)], registered: uid(1) },
  { name: 'X→Y, skydd på Y', cards: [uid(3), uid(4)], registered: uid(4) },
  { name: 'X→Y→Z, skydd på X', cards: [uid(5), uid(6), uid(7)], registered: uid(5) },
  { name: 'X→Y→Z, skydd på Z', cards: [uid(8), uid(9), uid(10)], registered: uid(10) },
]
const [oldOpen, open] = [uid(11), uid(12)] // en vanlig kund med ett sammanslaget kort
const foreignCard = uid(13) // BETA:s kort som felaktigt pekar på ALFA:s skyddade kort
// Kort som slås ihop i proven.
const [source, primary, plainSource, protectedPrimary, last, openSource, openPrimary] = [21, 22, 23, 24, 25, 26, 27].map(uid)
const cards = [...PEOPLE.flatMap(person => person.cards), oldOpen, open, source, primary, plainSource, protectedPrimary, last, openSource, openPrimary]
const ASKED = PEOPLE.flatMap(person => person.cards.map((card, index) => ({ label: `${person.name}, kort ${index + 1}`, card, person })))
const digits = (card: string) => String(Number(card.slice(-12))).padStart(3, '0')
const personalNumber = (card: string) => `19900101${digits(card)}0`
const facility = (card: string) => `735999260731${digits(card)}000`
const nameOf = (card: string) => `Hemlig Person ${digits(card)}`
const mail = (card: string) => `hemlig${digits(card)}@example.test`

const rows = async <T>(sql: string, args: unknown[] = []) => (await io.db.query<T>(sql, args)).rows
const registration = async (card: string) => (await rows<{ id: string }>('select id from public.customer_protected_identities where customer_id=$1 and grid_owner_id is null order by registered_at desc limit 1', [card]))[0]?.id
/** Audit rows of one action by one user on this person's registration. */
const logged = async (action: string, user: string, registered: string) => (await rows('select 1 from public.audit_logs where action=$1 and actor_user_id=$2 and entity_id=$3',
  [`protected_identity.${action}`, user, await registration(registered)])).length
const asUser = (user: string, company = alfa) => Object.assign(io, { user, company })
const form = (values: Record<string, string | string[]>) => {
  const data = new FormData()
  for (const [key, value] of Object.entries(values)) for (const each of [value].flat()) data.append(key, each)
  return data
}
const register = (card: string) => registerProtectedIdentity({ companyId: alfa, actorUserId: handler }, { customerId: card, evidenceReference: 'UNDERLAG-1', evidenceDate: '2026-12-01' })
const merge = (into: string, from: string[]) => mergeCustomersAction(form({ primaryCustomerId: into, reason: 'Samma person', sourceCustomerIds: from }))
const mergedInto = async (card: string) => (await rows<{ m: string | null }>('select merged_into_customer_id m from public.customers where id=$1', [card]))[0].m
const flagged = async (id: string) => (await rows<{ f: boolean | null }>('select protected_identity f from public.customer_sites where id=$1', [id]))[0].f

beforeAll(async () => {
  io.db = await createFullCanonicalDatabase()
  const db = io.db
  await db.exec('alter role service_role with bypassrls; grant usage on schema extensions to service_role; grant usage on schema auth to authenticated; grant execute on all functions in schema extensions to service_role')
  // Rättelsejournalens och gallringens grundrader ingår inte i schemafångsten.
  await db.exec(`insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid = t.tgrelid where t.tgname = 'e035_process_after_write' on conflict do nothing;
    insert into gridex_ediel_retention.process_class_catalog values ('correction_process_fact_body', 'facts', 'fixture') on conflict do nothing`)
  for (const table of ['ediel_messages', 'customer_cases']) await db.exec(`alter table public.${table} disable trigger user`)
  await db.exec('set session_replication_role = replica')
  const users = [handler, ordinary, foreignHandler]
  await db.query(`insert into auth.users(id,email_confirmed_at) select unnest($1::uuid[]),now()`, [users])
  await db.query(`insert into public.user_profiles(id,user_status) select unnest($1::uuid[]),'active'`, [users])
  await db.query(`insert into public.companies(id,name,status) values($1,'ALFA','active'),($2,'BETA','active')`, [alfa, beta])
  await db.query(`insert into public.company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at) values
    ($1,$2,'member','active',true,now()),($1,$3,'admin','active',true,now()),($4,$5,'member','active',true,now())`, [alfa, handler, ordinary, beta, foreignHandler])
  await db.exec(`insert into public.permissions(key,name) values('${KEY}','r') on conflict do nothing`)
  await db.query(`insert into public.user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
    select m.u,m.c,p.id,p.key,'allow','active',true from (values($1::uuid,$2::uuid),($3,$4)) m(u,c) join public.permissions p on p.key='${KEY}'`, [handler, alfa, foreignHandler, beta])
  await db.query(`insert into public.grid_owners(id,company_id,name,ediel_id,environment,owner_code) values($1,$2,'Nätbolag Nord','91100','production','91100')`, [grid, alfa])
  for (const card of [...cards, foreignCard]) {
    const company = card === foreignCard ? beta : alfa
    await db.query(`insert into public.customers(id,company_id,customer_type,status,customer_number,full_name,personal_number,email) values($1,$2,'private','active',$3,$4,$5,$6)`,
      [card, company, `K-${digits(card)}`, nameOf(card), personalNumber(card), mail(card)])
    await db.query(`insert into public.customer_sites(id,company_id,customer_id,site_name,facility_id) values($1,$2,$3,'A',$4)`, [site(card), company, card, facility(card)])
    await db.query(`insert into public.metering_points(id,company_id,customer_id,site_id,customer_site_id,grid_owner_id,metering_point_id,meter_point_id) values($1,$2,$3,$4,$4,$5,$6,$6)`,
      [point(card), company, card, site(card), company === alfa ? grid : null, facility(card)])
    await db.query(`insert into public.ediel_messages(id,company_id,customer_id,direction,message_family,message_code) values($1,$2,$3,'outbound','PRODAT','Z03')`, [message(card), company, card])
    await db.query(`insert into public.customer_cases(id,company_id,customer_id,case_type,status,priority,title,source,metadata) values($1,$2,$3,'other','open','normal','Fråga','tenant_support_mail',$4)`,
      [caseId(card), company, card, JSON.stringify({ support_case: true, support_public_reference: publicReference('support_case', company, caseId(card)) })])
  }
  const link = (from: string, into: string) => db.query(`update public.customers set merged_into_customer_id=$1,status='inactive' where id=$2`, [into, from])
  for (const person of PEOPLE) for (const [index, card] of person.cards.slice(0, -1).entries()) await link(card, person.cards[index + 1])
  await link(oldOpen, open)
  await link(foreignCard, PEOPLE[0].registered)
  // Den första personen slogs ihop före migreringen: raden finns, men inte flaggan på det andra kortets anläggning.
  await db.query(`insert into public.customer_protected_identities(company_id,customer_id,evidence_reference,evidence_date,registered_by) values($1,$2,'UNDERLAG-0','2026-12-01',$3)`, [alfa, PEOPLE[0].registered, handler])
  await db.exec('set session_replication_role = origin')
  await applyForwardMigration(db, MIGRATION)
  const { committedServiceFetch } = await import('./helpers/committedServiceBridge')
  const real = committedServiceFetch(() => io.db)
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input))
    if (io.broken && url.pathname.endsWith(io.broken)) return io.answer === undefined ? Response.json({ message: 'nere' }, { status: 503 }) : Response.json(io.answer)
    // Bryggan saknar filter på metadata; ärendet läses med samma bolag och referens som i anropet.
    if (url.pathname.endsWith('/customer_cases')) {
      const found = await rows(`select * from public.customer_cases where company_id::text=$1 and metadata->>'support_public_reference'=$2`,
        [url.searchParams.get('company_id')?.slice(3), url.searchParams.get('metadata->>support_public_reference')?.slice(3)])
      return Response.json(found[0] ?? null)
    }
    return real(input, init)
  })
  for (const person of PEOPLE.slice(1)) await register(person.registered)
}, 240_000)
afterAll(async () => { vi.unstubAllGlobals(); await io.db?.close() })
beforeEach(() => { asUser(ordinary); Object.assign(io, { broken: '', answer: undefined }); io.changed.length = 0 })
const reg = async (card: string, kind: string) => (await rows(`select public.gridex_register_protected_identity_v1($1,$2,$3,'UNDERLAG-1','2026-12-01',$4)`, [alfa, handler, card, kind]))
const ctx = (card: string) => getCustomerExportContext({ customerId: card, siteId: site(card), meteringPointId: point(card), companyId: alfa, actorUserId: handler } as never)
const [x, y] = PEOPLE[0].cards
it('G1 fullmakten på det andra kortet: obehörig 403 och logg, behörig 200', async () => {
  const poa = other(y, 8)
  await rows('set session_replication_role = replica')
  await rows(`insert into public.powers_of_attorney(id,company_id,customer_id) values($1,$2,$3)`, [poa, alfa, y])
  await rows('set session_replication_role = origin')
  const get = async (user: string) => { asUser(user); return (await poaGet({ nextUrl: new URL('https://a.test/') } as never, { params: Promise.resolve({ powerOfAttorneyId: poa }) })).status }
  expect([await get(ordinary), await get(handler), await get(foreignHandler)]).toEqual([403, 200, 403])
  expect([await logged('power_of_attorney_denied', ordinary, x), await logged('power_of_attorney_viewed', handler, x)]).toEqual([1, 1])
}, 60_000)
it('G2 egen sekretessmarkering plus skyddad folkbokföring på ett annat kort: hålls', async () => {
  await rows('update public.customers set merged_into_customer_id=$1 where id=$2', [openPrimary, openSource])
  await reg(openPrimary, 'secrecy_marking')
  expect(resolveSwedishProdatCustomerIdentity((await ctx(openPrimary)).customer as never)).toMatchObject({ id: personalNumber(openPrimary) })
  await rows(`insert into public.customer_protected_identities(company_id,customer_id,evidence_reference,evidence_date,registered_by) values($1,$2,'U','2026-12-01',$3)`, [alfa, openSource, handler])
  const found = await ctx(openPrimary)
  expect(() => resolveSwedishProdatCustomerIdentity(found.customer as never)).toThrow('prodat_protected_identity_source_required')
}, 60_000)
it('G3 partnerexport och underlag för ett kort som är skyddat via ett annat', async () => {
  await reg(source, 'secrecy_marking')
  await rows('update public.customers set merged_into_customer_id=$1 where id=$2', [primary, source])
  const base = { actorUserId: ordinary, customerId: primary, siteId: site(primary), exportKind: 'customer_snapshot' as const }
  await expect(createPartnerExport({ ...base, targetSystem: 'annat_system' })).rejects.toThrow('faktureringspartnern')
  const own = await ctx(primary)
  const payload = JSON.stringify({ ...buildCustomerIdentityPayload(own), ...buildSitePayload(own.site) })
  for (const value of [nameOf(primary), personalNumber(primary), mail(primary)]) expect(payload).not.toContain(value)
  expect(JSON.stringify(buildCustomerIdentityPayload(own, { billingPartner: true }))).toContain(personalNumber(primary))
}, 60_000)
it('G4 sammanslagning nekas när skyddet står på ett kort som redan är sammanslaget, även sist i listan', async () => {
  await expect(merge(open, [last, y])).rejects.toThrow('behörig handläggare')
  await expect(merge(y, [last])).rejects.toThrow('behörig handläggare')
  const { error } = await supabaseService.rpc('gridex_merge_customers_v1' as never, { p_company_id: alfa, p_primary_customer_id: open, p_source_customer_ids: [last, y], p_actor_user_id: ordinary, p_reason: 'd' } as never) as never as { error: { message: string } }
  expect(error.message).toBe('protected_customer_handler_required')
  expect([await mergedInto(last), await mergedInto(y)]).toEqual([null, null])
}, 60_000)
it('G5 kundlista och sökning visar inget om det andra kortet', async () => {
  const list = JSON.stringify(await getCustomers({ companyId: alfa } as never))
  for (const card of [x, y]) for (const value of [nameOf(card), mail(card), personalNumber(card)]) expect(list).not.toContain(value)
  expect(list).toContain(nameOf(open))
  const found = await listCustomersPageForCompany({ companyId: alfa, query: nameOf(y) } as never)
  expect(JSON.stringify(found)).not.toContain(y)
}, 60_000)
it('G6 dubblettsidan: ser den behöriga kunden att slå ihop?', async () => {
  await rows(`update public.customers set email='samma@example.test' where id=any($1::uuid[])`, [[y, open, last]])
  asUser(handler)
  const groups = await withProtectedCustomerMask(() => listDuplicateCustomerGroups(alfa))()
  expect(groups.flatMap(group => group.candidates.map(each => each.id)).sort()).toEqual([open, last, y].sort())
}, 60_000)
it('G7 personal-API:t loggar nekandet i registrets logg', async () => {
  const count = async () => (await rows(`select 1 from public.audit_logs where action like 'protected_identity.%denied'`)).length
  const before = await count()
  await expect(findStaffCustomer(alfa, publicReference('customer', alfa, y)!)).rejects.toMatchObject({ status: 403 })
  expect(await count()).toBe(before + 1)
}, 60_000)
it('G8 filens öppning lyfter masken för personens alla kort', async () => {
  const names = await withProtectedCustomerMask(async () => { await customerFileAccess({ companyId: alfa, userId: handler }, message(y))
    return ((await supabaseService.from('customers').select('id,full_name').in('id', [x, y]).order('id')).data as { full_name: string }[]).map(row => row.full_name) })()
  expect(names).toEqual([nameOf(x), nameOf(y)])
}, 60_000)
