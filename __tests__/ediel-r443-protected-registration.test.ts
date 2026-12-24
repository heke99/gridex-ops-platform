// r443: R19, G2-SKYDDAD-ID
// Registrering av skyddad folkbokföring och nätföretagets kund-id per nät och anläggning.
// Åtgärderna, sidan, kundkortet, kundsökningen, exportunderlaget och SQL-funktionerna är
// verkliga: supabase/schema.sql plus 20261223500000 i PGlite med supabase-js som klient.
// Utbytt gräns: inloggningen (guards), Nexts omdirigering och kundens livshändelser.
import { inspect } from 'node:util'
import type { PGlite } from '@electric-sql/pglite'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CommittedCall } from './helpers/committedServiceBridge'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { selectAs } from './helpers/twoTenantNativeSql'

const io = vi.hoisted(() => ({ db: null as unknown as PGlite, calls: [] as CommittedCall[], user: '', company: '', permissions: [] as string[], masterdata: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', async () => {
  const { committedServiceClient } = await import('./helpers/committedServiceBridge')
  return { supabaseService: committedServiceClient(() => io.db, io.calls) }
})
vi.mock('@/lib/supabase/server', async () => {
  const { supabaseService } = await import('@/lib/supabase/service')
  return { createSupabaseServerClient: async () => supabaseService }
})
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { url }) },
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
}))
vi.mock('@/components/admin/AdminHeader', () => ({ default: ({ title }: { title: string }) => title }))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminTenantReadScope: async () => ({ isPlatformAdmin: false, companyId: io.company }) }))
vi.mock('@/lib/ediel/production/customerLifeEventExport', () => ({ readCustomerLifeEventExportProjection: async () => null }))
vi.mock('@/lib/ediel/production/customerMasterdataSource', async original => ({ ...await original<object>(), prepareCustomerMasterdataSource: io.masterdata }))
vi.mock('@/lib/admin/guards', async () => {
  const { hasPermissionRequirement } = await import('@/lib/admin/accessModel')
  const access = async (need: Parameters<typeof hasPermissionRequirement>[1] | string, second?: Parameters<typeof hasPermissionRequirement>[1]) => {
    if (!hasPermissionRequirement(io.permissions, typeof need === 'string' ? second! : need)) throw new Error('Forbidden')
    return { userId: io.user, companyId: io.company, permissions: io.permissions, isAdmin: true, isPlatformAdmin: false }
  }
  return { requireAdminPageAccess: access, requireAdminActionAccess: access, requireCompanyOperationalActionAccess: access, isPlatformAdminContext: () => false }
})

import {
  bindProtectedIdentityAction, registerProtectedIdentityAction, revealProtectedIdentityAction, revokeProtectedIdentityAction,
} from '@/app/admin/customers/protected/actions'
import ProtectedCustomersPage from '@/app/admin/customers/protected/page'
import { CustomerAdminDetailPage } from '@/app/admin/customers/[id]/page.part-4'
import { buildCustomerIdentityPayload, buildSitePayload, getCustomerExportContext } from '@/lib/cis/db-shared'
import { listCustomersPageForCompany } from '@/lib/customers/getCustomers'
import { protectedCustomerIds } from '@/lib/customers/protectedIdentity'
import { resolveSwedishProdatCustomerIdentity, resolveSwedishProdatEndUserExport } from '@/lib/ediel/prodat/customerIdentity'
import { prodatCustomerNadSegment } from '@/lib/ediel/prodat/render/segments'
import { findStaffCustomer } from '@/lib/staff-api/customers'
import { publicReference } from '@/lib/integrations/publicReferences'
import { applyForwardMigration } from './helpers/forwardMigration'

const KEY = 'customers.protected_identity.manage'
const uid = (n: number) => `7e000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const alfa = uid(0xa), beta = uid(0xb), handler = uid(0xa1), ordinary = uid(0xa2), foreignHandler = uid(0xb1)
const person = uid(0xc1), neighbour = uid(0xc2), foreignPerson = uid(0xc3)
const north = uid(0xd1), south = uid(0xd2), foreignGrid = uid(0xd3)
const [pointNorth, pointSouth, pointOpen] = [uid(0xe1), uid(0xe2), uid(0xe3)]
const [siteNorth, siteSouth, siteOpen, siteLater] = [uid(0xf1), uid(0xf2), uid(0xf3), uid(0xf4)]
const NORTH_ID = 'NORD-KUND-77', SOUTH_ID = 'SYD+KUND 88'
const PERSONAL = ['Skyddet Testperson', '199001011239', 'hemlig@example.test', '0700000001', 'Hemliga gatan 1']

const form = (values: Record<string, string>) => {
  const data = new FormData()
  for (const [key, value] of Object.entries(values)) data.set(key, value)
  return data
}
async function target(action: Promise<unknown>): Promise<string> {
  try { await action } catch (error) {
    const url = (error as { url?: string }).url
    if (url) return url
    throw error
  }
  throw new Error('no redirect')
}
const asUser = (user: string, company: string, permissions: string[]) => { io.user = user; io.company = company; io.permissions = permissions }
const proof = { evidence_reference: 'UNDERLAG-1', evidence_date: '2026-12-01' }
const register = (customer = 'K-1') => registerProtectedIdentityAction(form({ customer_ref: customer, ...proof }))
const bind = (point: string, value: string, more: Record<string, string> = {}) =>
  bindProtectedIdentityAction(form({ customer_id: person, metering_point_id: point, grid_customer_id: value, ...proof, ...more }))
const rows = async <T>(sql: string, args: unknown[] = []) => (await io.db.query<T>(sql, args)).rows
const activeBinding = async (point: string) => (await rows<{ id: string }>(
  'select id from public.customer_protected_identities where metering_point_id=$1 and revoked_at is null', [point]))[0]?.id
const context = (site: string, point: string) => getCustomerExportContext({ customerId: person, siteId: site, meteringPointId: point, requireCustomerMasterdata: true })
const flags = async () => Object.fromEntries((await rows<{ id: string; f: boolean }>('select id,protected_identity f from public.customer_sites where customer_id=$1', [person])).map(r => [r.id, r.f]))
const card = async () => renderToStaticMarkup(await CustomerAdminDetailPage({ params: Promise.resolve({ id: person }), searchParams: Promise.resolve({}) }))

const LEVELS = ['log', 'info', 'debug', 'warn', 'error', 'trace', 'dir'] as const
const logs = LEVELS.map(level => vi.spyOn(console, level).mockImplementation(() => {}))

beforeAll(async () => {
  io.db = await createFullCanonicalDatabase()
  const db = io.db
  await applyForwardMigration(db, '20261223500000_customer_protected_identity_grid_binding')
  // r4456: R19, F12. Appen frågar efter personens alla kort och skickar skyddstypen; båda kommer med den här migreringen.
  await applyForwardMigration(db, '20261226600000_protected_person_across_merged_cards')
  // Supabase gives service_role BYPASSRLS and the extensions schema; the stub role has neither.
  await db.exec('alter role service_role with bypassrls; grant usage on schema extensions to service_role; grant execute on all functions in schema extensions to service_role')
  // The correction journal's seed rows are not part of the schema export.
  await db.exec(`alter table public.customer_sites disable trigger e035_process_after_write; alter table public.metering_points disable trigger e035_process_after_write`)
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
  await db.query(`insert into public.customers(id,company_id,customer_type,status,customer_number,full_name,personal_number,email,phone) values
    ($1,$2,'private','active','K-1',$3,$4,$5,$6),($7,$2,'private','active','K-2','Vanlig Granne','198001011230','granne@example.test','0700000002'),
    ($8,$9,'private','active','K-1','Annan Kund','197001011230','annan@example.test','0700000003')`,
  [person, alfa, PERSONAL[0], PERSONAL[1], PERSONAL[2], PERSONAL[3], neighbour, foreignPerson, beta])
  await db.query(`insert into public.grid_owners(id,company_id,name,ediel_id,environment,owner_code) values($1,$2,'Nätbolag Nord','91100','production','91100'),($3,$2,'Nätbolag Syd','91200','production','91200'),($4,$5,'Nätbolag Beta','91300','production','91300')`,
    [north, alfa, south, foreignGrid, beta])
  // Site "open" was already flagged by hand before the registration.
  await db.query(`insert into public.customer_sites(id,company_id,customer_id,site_name,street,postal_code,city,grid_owner_id,protected_identity) values
    ($1,$2,$3,$4,$4,'11122','Teststad',$5,false),($6,$2,$3,'B','B-gatan','11122','Teststad',$7,false),($8,$2,$3,'C','C-gatan','11122','Teststad',$5,true)`,
  [siteNorth, alfa, person, PERSONAL[4], north, siteSouth, south, siteOpen])
  await db.query(`insert into public.customer_addresses(company_id,customer_id,type,street_1,postal_code,city) values($1,$2,'registered',$3,'11122','Teststad')`, [alfa, person, PERSONAL[4]])
  await db.query(`insert into public.customer_contacts(company_id,customer_id,type,name,email) values($1,$2,'primary',$3,$4)`, [alfa, person, PERSONAL[0], PERSONAL[2]])
  await db.query(`insert into public.metering_points(id,company_id,customer_id,site_id,customer_site_id,grid_owner_id,metering_point_id,meter_point_id) values
    ($1,$2,$3,$4,$4,$5,'735999260731000007','735999260731000007'),($6,$2,$3,$7,$7,$8,'735999260731000014','735999260731000014'),($9,$2,$3,$10,$10,$5,'735999260731000021','735999260731000021')`,
  [pointNorth, alfa, person, siteNorth, north, pointSouth, siteSouth, south, pointOpen, siteOpen])
  await db.exec('set session_replication_role = origin')
}, 180_000)
afterAll(async () => { for (const log of logs) log.mockRestore(); await io.db?.close() })
beforeEach(() => { io.masterdata.mockClear(); asUser(handler, alfa, ['customers.read', KEY]) })

describe('registrering och nätbindning för skyddad folkbokföring (R19)', () => {
  it('bara en namngiven behörig person kan registrera, och ingen roll har behörigheten', async () => {
    expect(await rows(`select 1 from public.role_permissions where permission_key='${KEY}'`)).toEqual([])
    asUser(ordinary, alfa, ['customers.read'])
    expect(await target(register())).toContain('error=protected_identity_permission_required')
    // Även om sidans spärr skulle passeras prövar databasen personen igen.
    asUser(ordinary, alfa, ['customers.read', KEY])
    expect(await target(register())).toContain('error=protected_identity_permission_required')
    expect(io.calls.at(-1)).toMatchObject({ name: 'gridex_register_protected_identity_v1', error: 'protected_identity_permission_required' })
    asUser(foreignHandler, alfa, ['customers.read', KEY])
    expect(await target(register())).toContain('error=protected_identity_permission_required')
    expect(await rows('select id from public.customer_protected_identities')).toEqual([])
  }, 30_000)

  it('registreringen spärrar kundens anläggningar och går att göra om utan dubblett', async () => {
    expect(await target(registerProtectedIdentityAction(form({ customer_ref: 'K-1', evidence_reference: 'X', evidence_date: '2999-01-01' })))).toContain('error=protected_identity_evidence_required')
    expect(await target(bind(pointNorth, NORTH_ID))).toContain('error=protected_identity_registration_required')
    expect(await target(register())).toBe('/admin/customers/protected?ok=registered')
    expect(await target(register())).toContain('ok=registered')
    expect(await rows('select customer_id from public.customer_protected_identities')).toEqual([{ customer_id: person }])
    expect(await flags()).toEqual({ [siteNorth]: true, [siteSouth]: true, [siteOpen]: true })
    // En anläggning som läggs till senare spärras också, och flaggan kan inte tas bort vid sidan av registret.
    await io.db.query(`insert into public.customer_sites(id,company_id,customer_id,site_name,grid_owner_id) values($1,$2,$3,'D',$4)`, [siteLater, alfa, person, north])
    await io.db.query('update public.customer_sites set protected_identity=false where id=$1', [siteNorth])
    expect(await flags()).toMatchObject({ [siteLater]: true, [siteNorth]: true })
  }, 30_000)

  it('utan eget kund-id för nätet hålls exporten, och de vanliga uppgifterna kopieras inte', async () => {
    const own = await context(siteNorth, pointNorth)
    expect(own.customer).toMatchObject({ protected_identity: { grid_owner_customer_id: null } })
    expect(io.masterdata).not.toHaveBeenCalled()
    expect(() => resolveSwedishProdatCustomerIdentity(own.customer as never)).toThrow('prodat_protected_identity_source_required')
    expect(() => resolveSwedishProdatEndUserExport({ customer: own.customer as never })).toThrow(expect.objectContaining({ message: 'prodat_protected_identity_source_required', reason: 'grid_binding_missing' }))
  }, 30_000)

  it('binder kund-id till rätt nät och anläggning och väljer aldrig ett annat näts id', async () => {
    expect(await target(bind(pointNorth, ' '.repeat(3)))).toContain('error=protected_identity_grid_id_invalid')
    expect(await target(bind(pointNorth, 'X'.repeat(36)))).toContain('error=protected_identity_grid_id_invalid')
    expect(await target(bind(pointNorth, '19900101-1239'))).toContain('error=protected_identity_ordinary_number')
    const ok = await target(bind(pointNorth, NORTH_ID))
    expect(ok).toBe('/admin/customers/protected?ok=bound') // värdet finns aldrig i adressen
    expect(await target(bind(pointNorth, NORTH_ID))).toContain('ok=bound')
    expect(await target(bind(pointNorth, 'ANNAT-ID'))).toContain('error=protected_identity_binding_exists')
    expect(await target(bind(pointSouth, SOUTH_ID))).toContain('ok=bound')
    const nad = async (site: string, point: string) => {
      const identity = resolveSwedishProdatCustomerIdentity((await context(site, point)).customer as never)
      expect(identity).toMatchObject({ agency: '89', qualifier: null })
      return prodatCustomerNadSegment({ customerId: identity.id, idAgency: identity.agency, customerIdCodeListQualifier: identity.qualifier, customerName: 'X' })
    }
    expect(await nad(siteNorth, pointNorth)).toMatch(/^NAD\+UD\+NORD-KUND-77::89\+\+/)
    expect(await nad(siteSouth, pointSouth)).toMatch(/^NAD\+UD\+SYD\?\+KUND 88::89\+\+/)
    // Samma nät men en anläggning utan eget underlag.
    expect((await context(siteOpen, pointOpen)).customer).toMatchObject({ protected_identity: { grid_owner_customer_id: null } })
    // Byter anläggningen nät gäller inte det gamla nätets id.
    await io.db.query('update public.metering_points set grid_owner_id=$1 where id=$2', [south, pointNorth])
    expect((await context(siteNorth, pointNorth)).customer).toMatchObject({ protected_identity: { grid_owner_customer_id: null } })
    await io.db.query('update public.metering_points set grid_owner_id=$1 where id=$2', [north, pointNorth])
  }, 30_000)

  it('Z03L är fortsatt spärrad med orsak tills källan anger namnet', async () => {
    const own = await context(siteNorth, pointNorth)
    expect(() => resolveSwedishProdatEndUserExport({ customer: own.customer as never })).toThrow(expect.objectContaining({ message: 'prodat_protected_identity_source_required', reason: 'name_rule_missing' }))
    const page = renderToStaticMarkup(await ProtectedCustomersPage({ searchParams: Promise.resolve({}) }))
    expect(page).toContain('Nätföretagets kund-id saknas för 1 av 3 anläggningar')
    expect(await target(bind(pointOpen, 'NORD-KUND-78'))).toContain('ok=bound')
    expect(renderToStaticMarkup(await ProtectedCustomersPage({ searchParams: Promise.resolve({}) }))).toContain('källorna anger inte vilket namn')
  }, 30_000)

  it('ärendesidan visar aldrig värde, namn eller adress, och värdet visas bara på begäran och loggas', async () => {
    const page = renderToStaticMarkup(await ProtectedCustomersPage({ searchParams: Promise.resolve({}) }))
    expect(page).toContain('Kund K-1')
    expect(page).toContain('Nätbolag Nord, Ediel-ID 91100')
    for (const secret of [NORTH_ID, 'SYD+KUND', ...PERSONAL]) expect(page).not.toContain(secret)
    const row = await activeBinding(pointNorth)
    expect(await revealProtectedIdentityAction({ value: null, error: null }, form({ row_id: row }))).toEqual({ value: NORTH_ID, error: null })
    expect(await rows(`select actor_user_id,entity_id from public.audit_logs where action='protected_identity.value_viewed'`)).toEqual([{ actor_user_id: handler, entity_id: row }])
    expect((await rows(`select 1 from public.audit_logs where action='protected_identity.list_viewed' and actor_user_id=$1`, [handler])).length).toBeGreaterThan(0)
  }, 30_000)

  it('en vanlig användare och ett annat bolag ser varken register, kundkort eller sökträff', async () => {
    const row = await activeBinding(pointNorth)
    for (const [user, company] of [[ordinary, alfa], [foreignHandler, beta], [foreignHandler, alfa]] as const) {
      asUser(user, company, ['customers.read', KEY])
      const answer = await revealProtectedIdentityAction({ value: null, error: null }, form({ row_id: row }))
      expect(answer).toEqual({ value: null, error: expect.any(String) })
      expect(JSON.stringify(answer)).not.toContain(NORTH_ID)
      expect(await target(revokeProtectedIdentityAction(form({ row_id: row, reason: 'x' })))).toContain('error=')
    }
    asUser(foreignHandler, beta, ['customers.read', KEY])
    const foreign = renderToStaticMarkup(await ProtectedCustomersPage({ searchParams: Promise.resolve({}) }))
    expect(foreign).toContain('Inga kunder är registrerade.')
    expect([...await protectedCustomerIds(beta)]).toEqual([])
    // Direkt klient: varken bolagets användare eller tjänstekontot kan läsa eller skriva förbi kommandona.
    for (const caller of [{ role: 'authenticated', userId: ordinary }, { role: 'authenticated', userId: handler }] as const) {
      expect((await selectAs(io.db, caller, 'select * from public.customer_protected_identities')).error?.code).toBe('42501')
    }
    expect((await selectAs(io.db, { role: 'service_role' }, `update public.customer_protected_identities set revoked_at=now()`)).error?.code).toBe('42501')
    expect(await rows(`select distinct p.proname from pg_proc p,unnest(array['anon','authenticated']) r where p.proname like 'gridex%protected%' and has_function_privilege(r,p.oid,'EXECUTE') order by 1`))
      // De två läsningarna är öppna med avsikt: dolda rader och okopplade meddelanden utan innehåll (egna prov).
      .toEqual([{ proname: 'gridex_protected_customer_hidden_rows_v1' }, { proname: 'gridex_protected_customer_undecided_v1' }])

    // Med egen session: kunden, adressen, kontakten och anläggningen finns inte för den som saknar behörigheten.
    const visible = async (userId: string, sql: string) => (await selectAs(io.db, { role: 'authenticated', userId }, sql)).data
    for (const table of ['customer_addresses', 'customer_contacts', 'customer_sites']) {
      const sql = `select count(*)::int n from public.${table} where customer_id='${person}'`
      expect(await visible(ordinary, sql)).toEqual([{ n: 0 }])
      expect((await visible(handler, sql) as { n: number }[])[0].n).toBeGreaterThan(0)
    }
    expect(await visible(ordinary, 'select customer_number from public.customers order by 1')).toEqual([{ customer_number: 'K-2' }])
    expect(await visible(handler, 'select customer_number from public.customers order by 1')).toEqual([{ customer_number: 'K-1' }, { customer_number: 'K-2' }])
    expect((await selectAs(io.db, { role: 'authenticated', userId: ordinary }, 'select gridex_protected_customers.hidden_from_caller_v1()')).error?.code).toBe('42501')

    asUser(ordinary, alfa, ['customers.read'])
    const denied = await card()
    expect(denied).toContain('Kundkortet är begränsat')
    for (const secret of [NORTH_ID, ...PERSONAL, 'kyddad']) expect(denied).not.toContain(secret)
    expect((await rows(`select 1 from public.audit_logs where action='protected_identity.card_denied' and actor_user_id=$1`, [ordinary])).length).toBe(1)
    await expect(findStaffCustomer(alfa, publicReference('customer', alfa, person)!)).rejects.toMatchObject({ code: 'customer_access_restricted' })

    const search = (query: string) => listCustomersPageForCompany({ companyId: alfa, summaryOnly: true, includeTotal: false, query })
    const all = await search('')
    expect(all.rows.find(r => r.id === person)).toMatchObject({ full_name: 'Begränsade uppgifter', customer_number: 'K-1', email: null, phone: null, personal_number: null })
    expect(all.rows.find(r => r.id === neighbour)).toMatchObject({ full_name: 'Vanlig Granne', email: 'granne@example.test' })
    expect((await search('Testperson')).rows).toEqual([])
    expect((await search('K-1')).rows.map(r => r.id)).toEqual([person])
  }, 30_000)

  it('partnerexport och nätbegäran får bara kundnumret', async () => {
    const own = await context(siteNorth, pointNorth)
    const payload = { ...buildCustomerIdentityPayload(own), ...buildSitePayload(own.site) }
    expect(payload).toMatchObject({ customer: { id: person, customer_number: 'K-1', restricted: true }, primary_contact: null, site: { id: siteNorth, street: null } })
    for (const secret of [NORTH_ID, ...PERSONAL]) expect(JSON.stringify(payload)).not.toContain(secret)
  }, 30_000)

  it('återkallad koppling gäller genast, och avslutat skydd tar bara bort registrets egna spärrar', async () => {
    const row = await activeBinding(pointNorth)
    expect(await target(revokeProtectedIdentityAction(form({ row_id: row, reason: '' })))).toContain('error=protected_identity_reason_required')
    expect(await target(revokeProtectedIdentityAction(form({ row_id: row, reason: 'Nätet bytte id' })))).toContain('ok=revoked')
    expect((await context(siteNorth, pointNorth)).customer).toMatchObject({ protected_identity: { grid_owner_customer_id: null } })
    expect(await target(revokeProtectedIdentityAction(form({ row_id: row, reason: 'igen' })))).toContain('error=protected_identity_not_found')
    const [{ id }] = await rows<{ id: string }>('select id from public.customer_protected_identities where grid_owner_id is null and revoked_at is null')
    expect(await target(revokeProtectedIdentityAction(form({ row_id: id, reason: 'Skyddet upphörde' })))).toContain('ok=revoked')
    expect(await rows('select id from public.customer_protected_identities where revoked_at is null')).toEqual([])
    expect(await flags()).toEqual({ [siteNorth]: false, [siteSouth]: false, [siteOpen]: true, [siteLater]: false })
    expect((await context(siteNorth, pointNorth)).customer).not.toHaveProperty('protected_identity')
    expect(renderToStaticMarkup(await ProtectedCustomersPage({ searchParams: Promise.resolve({}) }))).toContain('Skyddet upphörde')
  }, 30_000)

  it('kund-id finns varken i revisionslogg, serverlogg, felsvar eller någon annan tabell', async () => {
    const audit = JSON.stringify(await rows(`select * from public.audit_logs`))
    const own = JSON.stringify(await rows(`select * from public.audit_logs where entity_type='customer_protected_identity'`))
    expect(own).toContain('protected_identity.bound')
    for (const secret of [NORTH_ID, 'SYD+KUND', 'NORD-KUND-78']) expect(audit).not.toContain(secret)
    for (const secret of [person, 'K-1', ...PERSONAL]) expect(own).not.toContain(secret)
    for (const log of logs) expect(inspect(log.mock.calls, { depth: null, maxStringLength: null })).not.toMatch(/NORD-KUND|SYD\+KUND/)
    expect(io.calls.map(c => c.error).join()).not.toMatch(/NORD-KUND|SYD\+KUND/)
    const tables = await rows<{ t: string }>(`select c.oid::regclass::text t from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind='r' and n.nspname not in ('pg_catalog','information_schema')`)
    const hits: string[] = []
    for (const { t } of tables) if ((await rows(`select 1 from ${t} x where x::text like '%NORD-KUND-7%' limit 1`)).length) hits.push(t)
    expect(hits).toEqual(['customer_protected_identities'])
  }, 60_000)

  it('anonymisering av kunden tar bort registrets rader och värden', async () => {
    expect((await rows('select 1 from public.customer_protected_identities where customer_id=$1', [person])).length).toBeGreaterThan(0)
    await io.db.query('update public.customers set anonymized_at=now() where id=$1', [person])
    expect(await rows('select 1 from public.customer_protected_identities where customer_id=$1', [person])).toEqual([])
  }, 30_000)
})
