// r4456: R19, F12, PV.14
// Registret skiljer på skyddad folkbokföring, sekretessmarkering och fingerade uppgifter. Läsning nekas och loggas lika
// för alla tre. Bara skyddad folkbokföring byter ut det ordinarie id:t mot nätföretagets kund-id.
// Verkligt: supabase/schema.sql plus radens migrering i PGlite, sidan, åtgärderna, exportunderlaget och id-valet.
// Utbytt gräns: inloggningen, Nexts omdirigering, kundens livshändelser och den vanliga kunduppgiftskällan.
import type { PGlite } from '@electric-sql/pglite'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const io = vi.hoisted(() => ({ db: null as unknown as PGlite, user: '', company: '', masterdata: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', async () => {
  const { committedServiceClient } = await import('./helpers/committedServiceBridge')
  return { supabaseService: committedServiceClient(() => io.db, []) }
})
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { url }) } }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: ({ title }: { title: string }) => title }))
vi.mock('@/lib/ediel/production/customerLifeEventExport', () => ({ readCustomerLifeEventExportProjection: async () => null }))
vi.mock('@/lib/ediel/production/customerMasterdataSource', async original => ({ ...await original<object>(), prepareCustomerMasterdataSource: io.masterdata }))
vi.mock('@/lib/admin/guards', () => {
  const access = async () => ({ userId: io.user, companyId: io.company, permissions: ['customers.protected_identity.manage'], isAdmin: true, isPlatformAdmin: false })
  return { requireAdminPageAccess: access, requireAdminActionAccess: access, requireCompanyOperationalActionAccess: access, isPlatformAdminContext: () => false }
})

import { registerProtectedIdentityAction, revokeProtectedIdentityAction } from '@/app/admin/customers/protected/actions'
import ProtectedCustomersPage from '@/app/admin/customers/protected/page'
import { buildCustomerIdentityPayload, buildSitePayload, getCustomerExportContext } from '@/lib/cis/db-shared'
import { bindProtectedIdentity, protectedCustomerAccess, protectedCustomerIds, readProtectedIdentityCases } from '@/lib/customers/protectedIdentity'
import { resolveSwedishProdatCustomerIdentity } from '@/lib/ediel/prodat/customerIdentity'
import { selectProtectedGridIdentity } from '@/lib/ediel/prodat/protectedGridIdentity'
import { supabaseService } from '@/lib/supabase/service'

const KEY = 'customers.protected_identity.manage'
const uid = (n: number) => `7b000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const other = (id: string, kind: number) => `${id.slice(0, 6)}${String(kind).padStart(2, '0')}${id.slice(8)}`
const alfa = uid(0xa), beta = uid(0xb), handler = uid(0xa1), ordinary = uid(0xa2), foreignHandler = uid(0xb1), grid = uid(0xd1)
const [population, secret, fictitious, open, changing, mergedSecret, primary] = [1, 2, 3, 4, 5, 6, 7].map(uid)
const customers = [population, secret, fictitious, open, changing, mergedSecret, primary]
const site = (customer: string) => other(customer, 1), point = (customer: string) => other(customer, 2)
const digit = (customer: string) => customer.slice(-1)
const number = (customer: string) => `19900101${digit(customer)}230`
const secrets = (customer: string) => [`Hemlig Person ${digit(customer)}`, number(customer), `hemlig${digit(customer)}@example.test`, `Hemliga gatan ${digit(customer)}`]
const CLASSES = [
  { kind: 'population_registration', label: 'Skyddad folkbokföring', customer: population },
  { kind: 'secrecy_marking', label: 'Sekretessmarkering', customer: secret },
  { kind: 'fictitious_identity', label: 'Fingerade uppgifter', customer: fictitious },
] as const
const ORDINARY_ID = CLASSES.slice(1)

const rows = async <T>(sql: string, args: unknown[] = []) => (await io.db.query<T>(sql, args)).rows
async function target(action: Promise<unknown>): Promise<string> {
  try { await action } catch (error) {
    const url = (error as { url?: string }).url
    if (url) return url
    throw error
  }
  throw new Error('no redirect')
}
const form = (values: Record<string, string>) => {
  const data = new FormData()
  for (const [key, value] of Object.entries(values)) data.set(key, value)
  return data
}
const asUser = (user: string, company = alfa) => Object.assign(io, { user, company })
const register = (customer: string, kind: string) => target(registerProtectedIdentityAction(form({
  customer_ref: `K-${digit(customer)}`, protection_class: kind, evidence_reference: 'UNDERLAG-1', evidence_date: '2026-12-01' })))
const revoke = async (customer: string, kind: string) => target(revokeProtectedIdentityAction(form({ reason: 'Ny skyddstyp',
  row_id: (await rows<{ id: string }>('select id from public.customer_protected_identities where customer_id=$1 and protection_class=$2 and grid_owner_id is null and revoked_at is null', [customer, kind]))[0].id })))
const access = (customer: string, user = ordinary) => protectedCustomerAccess({ companyId: alfa, actorUserId: user, customerId: customer })
const flagged = async (customer: string) => (await rows<{ f: boolean | null }>('select protected_identity f from public.customer_sites where id=$1', [site(customer)]))[0].f === true
const context = (customer: string) => getCustomerExportContext({ customerId: customer, siteId: site(customer), meteringPointId: point(customer), requireCustomerMasterdata: true, companyId: alfa, actorUserId: handler } as never)
const identity = async (customer: string) => resolveSwedishProdatCustomerIdentity((await context(customer)).customer as never)
const page = async () => renderToStaticMarkup(await ProtectedCustomersPage({ searchParams: Promise.resolve({}) }))

beforeAll(async () => {
  io.db = await createFullCanonicalDatabase()
  const db = io.db
  await db.exec('alter role service_role with bypassrls; grant usage on schema extensions to service_role; grant execute on all functions in schema extensions to service_role')
  await db.exec(`insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid = t.tgrelid where t.tgname = 'e035_process_after_write' on conflict do nothing;
    insert into gridex_ediel_retention.process_class_catalog values ('correction_process_fact_body', 'facts', 'fixture') on conflict do nothing`)
  await db.exec('set session_replication_role = replica')
  const users = [handler, ordinary, foreignHandler]
  await db.query(`insert into auth.users(id,email_confirmed_at) select unnest($1::uuid[]),now()`, [users])
  await db.query(`insert into public.user_profiles(id,user_status) select unnest($1::uuid[]),'active'`, [users])
  await db.query(`insert into public.companies(id,name,status) values($1,'ALFA','active'),($2,'BETA','active')`, [alfa, beta])
  await db.query(`insert into public.company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at) values
    ($1,$2,'member','active',true,now()),($1,$3,'admin','active',true,now()),($4,$5,'member','active',true,now())`, [alfa, handler, ordinary, beta, foreignHandler])
  await db.exec(`insert into public.permissions(key,name) values('${KEY}','r'),('communication.write','c') on conflict do nothing`)
  await db.query(`insert into public.user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
    select m.u,m.c,p.id,p.key,'allow','active',true from (values($1::uuid,$2::uuid),($3,$4)) m(u,c) join public.permissions p on p.key in ('${KEY}','communication.write')`, [handler, alfa, foreignHandler, beta])
  await db.query(`insert into public.grid_owners(id,company_id,name,ediel_id,environment,owner_code) values($1,$2,'Nätbolag Nord','91100','production','91100')`, [grid, alfa])
  for (const customer of customers) {
    const [name, personal, email, street] = secrets(customer)
    await db.query(`insert into public.customers(id,company_id,customer_type,status,customer_number,full_name,personal_number,email) values($1,$2,'private','active',$3,$4,$5,$6)`, [customer, alfa, `K-${digit(customer)}`, name, personal, email])
    await db.query(`insert into public.customer_sites(id,company_id,customer_id,site_name,street,postal_code,city,grid_owner_id) values($1,$2,$3,$4,$4,'11122','Teststad',$5)`, [site(customer), alfa, customer, street, grid])
    await db.query(`insert into public.metering_points(id,company_id,customer_id,site_id,customer_site_id,grid_owner_id,metering_point_id,meter_point_id) values($1,$2,$3,$4,$4,$5,$6,$6)`,
      [point(customer), alfa, customer, site(customer), grid, `73599926073200${digit(customer)}000`])
    await db.query(`insert into public.customer_contacts(company_id,customer_id,type,name,email) values($1,$2,'primary',$3,$4)`, [alfa, customer, name, email])
  }
  await db.exec('set session_replication_role = origin')
  await applyForwardMigration(db, '20261226600000_protected_person_across_merged_cards')
}, 240_000)
afterAll(async () => { await io.db?.close() })
beforeEach(() => { asUser(handler); io.masterdata.mockReset().mockResolvedValue(undefined) })

describe('registrering av skyddstyp (F12)', () => {
  it('tar emot de tre typerna och inget annat, och bara från den behöriga i samma bolag', async () => {
    for (const kind of ['', 'annan_typ', 'Sekretessmarkering']) expect(await register(secret, kind)).toContain('error=protected_identity_class_required')
    for (const [user, company] of [[ordinary, alfa], [foreignHandler, alfa]]) {
      asUser(user, company)
      for (const { customer, kind } of CLASSES) expect(await register(customer, kind)).toContain('error=protected_identity_permission_required')
    }
    asUser(foreignHandler, beta)
    for (const { customer, kind } of CLASSES) expect(await register(customer, kind)).toContain('error=protected_identity_customer_not_found')
    expect(await rows('select 1 from public.customer_protected_identities')).toEqual([])
    // Databasen prövar samma sak när funktionen anropas direkt.
    for (const kind of [null, 'annan_typ']) {
      const { error } = await supabaseService.rpc('gridex_register_protected_identity_v1' as never, { p_company_id: alfa, p_actor_user_id: handler, p_customer_id: secret,
        p_evidence_reference: 'UNDERLAG-1', p_evidence_date: '2026-12-01', p_protection_class: kind } as never) as unknown as { error: { message: string } | null }
      expect(error?.message).toBe('protected_identity_class_required')
    }

    asUser(handler)
    for (const { customer, kind } of CLASSES) for (const attempt of [1, 2]) expect(await register(customer, kind), `${kind} ${attempt}`).toBe('/admin/customers/protected?ok=registered')
    expect(await rows('select customer_id,protection_class from public.customer_protected_identities order by customer_id'))
      .toEqual(CLASSES.map(({ customer, kind }) => ({ customer_id: customer, protection_class: kind })))
  }, 60_000)

  it('sidan visar typen per kund, och kund-id efterfrågas bara för skyddad folkbokföring', async () => {
    const cases = await readProtectedIdentityCases({ companyId: alfa, actorUserId: handler })
    expect(Object.fromEntries(cases.map(item => [item.customerId, [item.protectionClass, item.points.length]]))).toEqual({
      [population]: ['population_registration', 1], [secret]: ['secrecy_marking', 0], [fictitious]: ['fictitious_identity', 0] })
    const html = await page()
    for (const { label, kind } of CLASSES) expect(html).toContain(`<option value="${kind}">${label}</option>`)
    for (const { customer, label } of CLASSES) {
      const article = html.split('<article').find(part => part.includes(`Kund K-${digit(customer)}<`))!
      expect(article).toContain(`<p>${label}</p>`)
      expect(article.includes('Nätföretagets kund-id saknas för 1 av 1 anläggningar')).toBe(customer === population)
      expect(article.includes('Kundens ordinarie id används')).toBe(customer !== population)
      for (const value of secrets(customer)) expect(html).not.toContain(value)
    }
  }, 60_000)

  it.each(ORDINARY_ID)('$label tar inte emot något kund-id från nätföretaget', async ({ customer }) => {
    await expect(bindProtectedIdentity({ companyId: alfa, actorUserId: handler }, { customerId: customer, meteringPointId: point(customer), gridCustomerId: 'NORD-1', evidenceReference: 'UNDERLAG-1', evidenceDate: '2026-12-01' }))
      .rejects.toThrow('protected_identity_registration_required')
    await expect(rows(`insert into public.customer_protected_identities(company_id,customer_id,protection_class,grid_owner_id,metering_point_id,grid_owner_customer_id,evidence_reference,evidence_date,registered_by)
      values($1,$2,'secrecy_marking',$3,$4,'NORD-1','U','2026-12-01',$5)`, [alfa, customer, grid, point(customer), handler])).rejects.toMatchObject({ code: '23514' })
  }, 60_000)
})

describe.each(CLASSES)('läsning: $label', ({ customer }) => {
  it('nekas och loggas för den obehöriga, öppnas och loggas för den behöriga, utan uppgifter i loggen', async () => {
    const [{ id }] = await rows<{ id: string }>('select id from public.customer_protected_identities where customer_id=$1', [customer])
    const log = () => rows<{ action: string }>(`select action,actor_user_id from public.audit_logs where entity_id=$1 and action like '%.card_%' order by created_at`, [id])
    expect([await access(customer), await access(customer, handler), await access(customer, foreignHandler)]).toEqual(['denied', 'allowed', 'denied'])
    expect((await log()).map(row => row.action).sort()).toEqual(['protected_identity.card_denied', 'protected_identity.card_denied', 'protected_identity.card_viewed'])
    const everything = JSON.stringify(await rows(`select old_values,new_values,metadata from public.audit_logs where action like 'protected_identity.%'`))
    for (const value of secrets(customer)) expect(everything).not.toContain(value)
    expect((await protectedCustomerIds(alfa)).has(customer)).toBe(true)
    expect((await protectedCustomerIds(beta)).has(customer)).toBe(false)
  }, 60_000)

  it('lämnar inga personuppgifter i underlag till andra mottagare', async () => {
    const own = await context(customer)
    const payload = JSON.stringify({ ...buildCustomerIdentityPayload(own), ...buildSitePayload(own.site) })
    for (const value of secrets(customer)) expect(payload).not.toContain(value)
    expect(buildCustomerIdentityPayload(own)).toMatchObject({ customer: { id: customer, restricted: true }, primary_contact: null })
  }, 60_000)
})

describe('id i marknadens meddelanden (PV.14)', () => {
  it('skyddad folkbokföring: hålls utan nätföretagets kund-id, och får sedan bara det', async () => {
    await expect(identity(population)).rejects.toThrow('prodat_protected_identity_source_required')
    expect(io.masterdata).not.toHaveBeenCalled()
    await bindProtectedIdentity({ companyId: alfa, actorUserId: handler }, { customerId: population, meteringPointId: point(population), gridCustomerId: 'NORD-1', evidenceReference: 'UNDERLAG-1', evidenceDate: '2026-12-01' })
    expect(await identity(population)).toMatchObject({ id: 'NORD-1', agency: '89', qualifier: null })
    expect(await flagged(population)).toBe(true)
  }, 60_000)

  it.each(ORDINARY_ID)('$label: samma id och rutin som för en kund utan skydd', async ({ customer }) => {
    const usual = await identity(open)
    expect(usual).toMatchObject({ id: number(open), agency: '260', qualifier: 'SE2' })
    io.masterdata.mockClear()
    expect(await identity(customer)).toMatchObject({ id: number(customer), agency: usual.agency, qualifier: usual.qualifier })
    expect(io.masterdata).toHaveBeenCalledOnce()
    // Anläggningen spärras inte för sändningar med det ordinarie id:t.
    expect(await flagged(customer)).toBe(false)
  }, 60_000)

  it('en kund utan skydd är oförändrad', async () => {
    const own = await context(open)
    expect(await access(open)).toBe('none')
    expect(own.customer).not.toHaveProperty('protected_identity')
    expect(buildSitePayload(own.site)).toMatchObject({ site: { street: secrets(open)[3] } })
  }, 60_000)

  it('en rad vars typ saknas eller är okänd räknas som skyddad folkbokföring', () => {
    const at = { gridOwnerId: grid, meteringPointId: point(secret) }
    for (const kind of [undefined, null, '', 'annan_typ', 'population_registration']) {
      expect(selectProtectedGridIdentity([{ protection_class: 'secrecy_marking' }, { protection_class: kind }], at)).toMatchObject({ grid_owner_customer_id: null })
    }
    for (const { kind } of ORDINARY_ID) expect(selectProtectedGridIdentity([{ protection_class: kind }], at)).toBe(false)
    // Två sammanslagna kort får vara registrerade, men inte med olika uppgifter.
    expect(selectProtectedGridIdentity([{ birth_date: null }, {}], at)).toMatchObject({ birth_date: null })
    expect(() => selectProtectedGridIdentity([{ birth_date: '1990-01-01' }, { birth_date: '1991-01-01' }], at)).toThrow('customer_protected_identity_ambiguous')
  })
})

describe('byte av typ och sammanslagning', () => {
  it('typen byts utan att skyddet saknas någon gång, och spärren följer typen', async () => {
    expect(await register(changing, 'secrecy_marking')).toContain('ok=registered')
    expect(await flagged(changing)).toBe(false)
    expect(await register(changing, 'population_registration')).toContain('ok=registered')
    expect([await access(changing), await flagged(changing)]).toEqual(['denied', true])
    await expect(identity(changing)).rejects.toThrow('prodat_protected_identity_source_required')
    expect(await revoke(changing, 'secrecy_marking')).toContain('ok=revoked')
    expect([await access(changing), await flagged(changing)]).toEqual(['denied', true])
    expect(await register(changing, 'fictitious_identity')).toContain('ok=registered')
    expect(await revoke(changing, 'population_registration')).toContain('ok=revoked')
    expect([await access(changing), await flagged(changing)]).toEqual(['denied', false])
    expect(await identity(changing)).toMatchObject({ id: number(changing), agency: '260' })
    expect(await revoke(changing, 'fictitious_identity')).toContain('ok=revoked')
    expect(await access(changing)).toBe('none')
  }, 60_000)

  it('typen följer personen: det strängaste id-kravet gäller när korten har olika typ', async () => {
    expect(await register(mergedSecret, 'secrecy_marking')).toContain('ok=registered')
    await rows('select public.gridex_merge_customers_v1($1,$2,array[$3::uuid],$4,$5)', [alfa, primary, mergedSecret, handler, 'Samma person'])
    expect(await access(primary)).toBe('denied')
    expect(await identity(primary)).toMatchObject({ id: number(primary), agency: '260' })
    const own = await context(primary), payload = JSON.stringify({ ...buildCustomerIdentityPayload(own), ...buildSitePayload(own.site) })
    for (const value of secrets(primary)) expect(payload).not.toContain(value)
    expect(await flagged(primary)).toBe(false)
    // Det gamla kortet får också skyddad folkbokföring: då räcker inte sekretessmarkeringens rutin.
    expect(await register(mergedSecret, 'population_registration')).toContain('ok=registered')
    await expect(identity(primary)).rejects.toThrow('prodat_protected_identity_source_required')
    expect(await flagged(primary)).toBe(true)
  }, 60_000)
})
