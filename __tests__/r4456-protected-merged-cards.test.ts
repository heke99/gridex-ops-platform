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

import { requestIdentityChangeAction } from '@/app/admin/customers/[id]/identity-actions'
import { findIntakeDuplicateMatches, INTAKE_FOR_AUTHORISED_HANDLER, mapUnknownErrorToIntakeState } from '@/app/admin/customers/actions.part-2'
import { previewCustomerImportAction } from '@/app/admin/customers/actions.part-4'
import { mergeCustomersAction } from '@/app/admin/customers/duplicates/actions'
import { personCustomerCards } from '@/lib/customers/mergedCustomerProtection'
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
const alfa = uid(0xa0), beta = uid(0xb0), handler = uid(0xa1), ordinary = uid(0xa2), foreignHandler = uid(0xb1), foreignOrdinary = uid(0xb2), grid = uid(0xd1)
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
// BETA: foreignOld → foreignMain är en person. foreignMain och foreignOther pekar båda felaktigt på ALFA:s oskyddade kort.
const [foreignOld, foreignMain, foreignOther] = [uid(14), uid(15), uid(16)]
const foreignCards = [foreignCard, foreignOld, foreignMain, foreignOther]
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
  const users = [handler, ordinary, foreignHandler, foreignOrdinary]
  await db.query(`insert into auth.users(id,email_confirmed_at) select unnest($1::uuid[]),now()`, [users])
  await db.query(`insert into public.user_profiles(id,user_status) select unnest($1::uuid[]),'active'`, [users])
  await db.query(`insert into public.companies(id,name,status) values($1,'ALFA','active'),($2,'BETA','active')`, [alfa, beta])
  await db.query(`insert into public.company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at) values
    ($1,$2,'member','active',true,now()),($1,$3,'admin','active',true,now()),($4,$5,'member','active',true,now()),($4,$6,'admin','active',true,now())`, [alfa, handler, ordinary, beta, foreignHandler, foreignOrdinary])
  await db.exec(`insert into public.permissions(key,name) values('${KEY}','r') on conflict do nothing`)
  await db.query(`insert into public.user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
    select m.u,m.c,p.id,p.key,'allow','active',true from (values($1::uuid,$2::uuid),($3,$4)) m(u,c) join public.permissions p on p.key='${KEY}'`, [handler, alfa, foreignHandler, beta])
  await db.query(`insert into public.grid_owners(id,company_id,name,ediel_id,environment,owner_code) values($1,$2,'Nätbolag Nord','91100','production','91100')`, [grid, alfa])
  for (const card of [...cards, ...foreignCards]) {
    const company = foreignCards.includes(card) ? beta : alfa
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
  for (const [from, into] of [[foreignOld, foreignMain], [foreignMain, open], [foreignOther, open]]) await link(from, into)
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

describe.each(ASKED)('$label', ({ card, person }) => {
  it('filen lämnas bara till den behöriga, och båda försöken loggas', async () => {
    const before = [await logged('document_denied', ordinary, person.registered), await logged('document_viewed', handler, person.registered)]
    expect(await customerFileAccess({ companyId: alfa, userId: ordinary }, message(card))).toBe('denied')
    expect(await customerFileAccess({ companyId: alfa, userId: handler }, message(card))).toBe('allowed')
    expect([await logged('document_denied', ordinary, person.registered), await logged('document_viewed', handler, person.registered)]).toEqual(before.map(count => count + 1))
    // Ett annat bolags handläggare når varken filen eller kunden med sin behörighet.
    expect(await customerFileAccess({ companyId: beta, userId: foreignHandler }, message(card))).toBe('none')
    expect(await customerFileAccess({ companyId: alfa, userId: foreignHandler }, message(card))).toBe('denied')
  }, 30_000)

  it('kortet öppnas med logg, och den behöriga ser då personens alla kort men ingen annans', async () => {
    const before = [await logged('card_denied', ordinary, person.registered), await logged('card_viewed', handler, person.registered)]
    const stranger = PEOPLE.find(each => each !== person)!.registered
    const names = (user: string) => withProtectedCustomerMask(async () => {
      const access = await protectedCustomerAccess({ companyId: alfa, actorUserId: user, customerId: card })
      const { data } = await supabaseService.from('customers').select('id,full_name,merged_into_customer_id').in('id', [...person.cards, stranger]).order('id')
      return [access, Object.fromEntries((data as { id: string; full_name: string }[]).map(row => [row.id, row.full_name]))]
    })()
    const own = (value: (id: string) => string) => Object.fromEntries(person.cards.map(id => [id, value(id)]))
    expect(await names(ordinary)).toEqual(['denied', { ...own(() => LABEL), [stranger]: LABEL }])
    expect(await names(handler)).toEqual(['allowed', { ...own(nameOf), [stranger]: LABEL }])
    expect([await logged('card_denied', ordinary, person.registered), await logged('card_viewed', handler, person.registered)]).toEqual(before.map(count => count + 1))
  }, 30_000)

  it('person- eller organisationsnumret ändras bara av den behöriga', async () => {
    const change = () => requestIdentityChangeAction({ status: 'idle' } as never, form({ customer_id: card, expected_company_id: alfa, field: 'personal_number', new_value: '19900101-0009', reason: 'Rättat nummer' }))
    expect(await change()).toMatchObject({ status: 'error', code: 'customer_restricted' })
    expect(io.changed).toEqual([])
    asUser(handler)
    expect(await change()).toMatchObject({ status: 'success' })
    expect(io.changed).toEqual([card])
  }, 30_000)

  it('kundintag och import stoppas neutralt när numret eller anläggningen hör till kortet', async () => {
    const before = await logged('intake_denied', ordinary, person.registered)
    const intake = (user: string, more: object) => findIntakeDuplicateMatches({ companyId: alfa, actorUserId: user, customerType: 'private', ...more } as never)
    for (const known of [{ personalNumber: personalNumber(card) }, { facilityId: facility(card) }]) {
      const state = mapUnknownErrorToIntakeState(await intake(ordinary, known).then(value => value, (reason: unknown) => reason))
      expect(state).toMatchObject({ status: 'error', message: INTAKE_FOR_AUTHORISED_HANDLER })
      expect(JSON.stringify(state)).not.toContain(`K-${digits(card)}`)
    }
    expect(await logged('intake_denied', ordinary, person.registered)).toBe(before + 2)
    // Ett namn eller en adress röjer inte att kunden finns.
    expect(await intake(ordinary, { email: mail(card) })).toEqual([])
    expect(await intake(handler, { personalNumber: personalNumber(card) })).toMatchObject([{ customerId: card }])

    const file = form({ bulkPayload: ['customer_type;first_name;last_name;personal_number;email', `private;Hemlig;Person;${personalNumber(card)};ny@example.test`].join('\n') })
    const { rows: preview, message: text } = await previewCustomerImportAction({ status: 'idle' } as never, file)
    expect(preview?.length, text ?? '').toBe(1)
    expect(preview![0]).toMatchObject({ status: 'requires_review', duplicateWarnings: [] })
    expect(preview![0].warnings).toContain(INTAKE_FOR_AUTHORISED_HANDLER)
  }, 30_000)

  it('ärendet och kunden nekas i personal-API:t', async () => {
    await expect(findStaffCase(alfa, publicReference('support_case', alfa, caseId(card))!)).rejects.toMatchObject({ code: 'customer_access_restricted', status: 403 })
    await expect(findStaffCustomer(alfa, publicReference('customer', alfa, card)!)).rejects.toMatchObject({ code: 'customer_access_restricted', status: 403 })
  }, 30_000)

  it('den egna sessionen ser eller ändrar inte kortet utan behörighet', async () => {
    const read = async (userId: string) => (await selectAs(io.db, { role: 'authenticated', userId }, 'select id from public.customers where id=$1', [card])).data
    expect([await read(ordinary), await read(handler), await read(foreignHandler)]).toEqual([[], [{ id: card }], []])
    // Att bryta länken mellan korten är inte heller en väg förbi skyddet.
    const cut = await selectAs(io.db, { role: 'authenticated', userId: ordinary }, 'update public.customers set merged_into_customer_id=null where id=$1 returning id', [card])
    expect(cut.data ?? []).toEqual([])
  }, 30_000)
})

describe('vanliga kunder och andra bolag', () => {
  it('ett vanligt kort med ett äldre sammanslaget kort öppnas som förut utan logg', async () => {
    const count = async () => (await rows(`select 1 from public.audit_logs where action like 'protected_identity.%'`)).length
    const before = await count()
    for (const card of [oldOpen, open]) {
      expect(await protectedCustomerAccess({ companyId: alfa, actorUserId: ordinary, customerId: card })).toBe('none')
      expect(await customerFileAccess({ companyId: alfa, userId: ordinary }, message(card))).toBe('none')
      expect(await findStaffCase(alfa, publicReference('support_case', alfa, caseId(card))!)).toMatchObject({ customer_id: card })
    }
    expect(await count()).toBe(before)
  }, 30_000)

  it('personen följs bara inom samma bolag, och varje bolag får bara sina egna kort', async () => {
    expect(await protectedCustomerAccess({ companyId: beta, actorUserId: foreignHandler, customerId: foreignCard })).toBe('none')
    expect(await protectedCustomerAccess({ companyId: beta, actorUserId: foreignHandler, customerId: PEOPLE[0].registered })).toBe('none')
    expect([...await protectedCustomerIds(beta)]).toEqual([])
    const everyone = PEOPLE.flatMap(person => person.cards).sort()
    expect([...await protectedCustomerIds(alfa)].sort()).toEqual(everyone)
    expect([...await protectedCustomerIds(null)].sort()).toEqual(everyone)
  }, 30_000)

  it('kan skyddet inte läsas lämnas inget ut', async () => {
    const card = PEOPLE[0].cards[1], ask = () => protectedCustomerAccess({ companyId: alfa, actorUserId: ordinary, customerId: card })
    io.broken = 'gridex_protected_customer_access_v1'
    await expect(ask()).rejects.toThrow('protected_identity_unavailable')
    for (const answer of [null, 'okänt', { access: 'allowed' }]) {
      io.answer = answer
      await expect(ask()).rejects.toThrow('protected_identity_unavailable')
    }
    Object.assign(io, { broken: 'gridex_protected_customer_ids_v1', answer: undefined })
    await expect(protectedCustomerIds(alfa)).rejects.toThrow()
    await expect(findStaffCase(alfa, publicReference('support_case', alfa, caseId(card))!)).rejects.not.toMatchObject({ code: 'support_case_not_found' })
    // Registret har rader, så ett tomt eller trasigt svar kan inte betyda att ingen är skyddad.
    for (const answer of [{ oväntat: true }, null, [], ['inte-ett-id'], [card, null]]) {
      io.answer = answer
      await expect(protectedCustomerIds(alfa), JSON.stringify(answer)).rejects.toThrow('protected_identity_unavailable')
    }
  }, 30_000)
})

describe('sammanslagning när någon part är skyddad', () => {
  it('nekas och loggas utan behörigheten, åt båda hållen, och inget flyttas', async () => {
    await register(source)
    await register(protectedPrimary)
    for (const [into, from, registered] of [[primary, source, source], [protectedPrimary, plainSource, protectedPrimary]]) {
      await expect(merge(into, [from])).rejects.toThrow('Kunden hanteras av behörig handläggare.')
      expect(await mergedInto(from)).toBeNull()
      expect(await rows('select customer_id c from public.customer_sites where id=$1', [site(from)])).toEqual([{ c: from }])
      expect(await logged('merge_denied', ordinary, registered)).toBe(1)
    }
    // Den som har behörigheten i ett annat bolag når inte fram.
    asUser(foreignHandler, beta)
    await expect(merge(primary, [source])).rejects.toThrow()
    expect(await mergedInto(source)).toBeNull()
  }, 60_000)

  it('nekas även när databasens funktion anropas direkt', async () => {
    const direct = (actor: string, into: string, from: string) => supabaseService.rpc('gridex_merge_customers_v1' as never,
      { p_company_id: alfa, p_primary_customer_id: into, p_source_customer_ids: [from], p_actor_user_id: actor, p_reason: 'direkt' } as never) as unknown as Promise<{ error: { code: string; message: string } | null }>
    for (const [into, from] of [[primary, source], [protectedPrimary, plainSource]]) for (const actor of [ordinary, foreignHandler]) {
      expect((await direct(actor, into, from)).error).toMatchObject({ code: '42501', message: 'protected_customer_handler_required' })
    }
    // En inloggad session kan inte köra funktionen alls.
    const own = await selectAs(io.db, { role: 'authenticated', userId: handler }, `select public.gridex_merge_customers_v1($1,$2,array[$3::uuid],$4,'direkt')`, [alfa, primary, source, handler])
    expect(own.error?.code).toBe('42501')
    expect(await mergedInto(source)).toBeNull()
  }, 60_000)

  it('görs av den behöriga: skyddet följer med, och historiken bär inga personuppgifter', async () => {
    asUser(handler)
    await merge(primary, [source])
    await merge(protectedPrimary, [plainSource])
    await merge(last, [primary]) // kedjan source → primary → last
    expect([await mergedInto(source), await mergedInto(primary), await mergedInto(plainSource)]).toEqual([primary, last, protectedPrimary])
    for (const [card, registered] of [[primary, source], [last, source], [source, source], [plainSource, protectedPrimary]]) {
      expect(await protectedCustomerAccess({ companyId: alfa, actorUserId: ordinary, customerId: card })).toBe('denied')
      expect(await protectedCustomerAccess({ companyId: alfa, actorUserId: handler, customerId: card })).toBe('allowed')
      expect(await logged('merged', handler, registered)).toBeGreaterThan(0)
    }
    const history = JSON.stringify([await rows('select source_snapshot,moved_counts,reason from public.customer_merge_events'),
      await rows(`select old_values,new_values,metadata from public.audit_logs where action='customers_merged' or action like 'protected_identity.%'`)])
    for (const card of [source, primary, plainSource, protectedPrimary, last]) for (const value of [nameOf(card), mail(card), personalNumber(card)]) expect(history).not.toContain(value)
    // Fullmaktens arkiv hittar det gamla kortet genom kortets id i händelsen.
    expect(await rows(`select source_snapshot->>'id' id from public.customer_merge_events where merged_customer_id=$1`, [source])).toEqual([{ id: source }])
  }, 60_000)

  it('nekas och loggas även när skyddet står på ett kort som redan är sammanslaget, och när bara en av flera källor är skyddad', async () => {
    // Skyddet står på source, längst in i kedjan source → primary → last.
    const count = () => logged('merge_denied', ordinary, source)
    for (const [into, from] of [[last, [openSource]], [openPrimary, [last]], [openPrimary, [openSource, last]]] as const) {
      asUser(ordinary)
      const before = await count()
      await expect(merge(into, [...from])).rejects.toThrow('Kunden hanteras av behörig handläggare.')
      expect(await count()).toBe(before + 1)
      const { error } = await supabaseService.rpc('gridex_merge_customers_v1' as never, { p_company_id: alfa, p_primary_customer_id: into,
        p_source_customer_ids: from, p_actor_user_id: ordinary, p_reason: 'direkt' } as never) as unknown as { error: { code: string; message: string } | null }
      expect(error).toMatchObject({ code: '42501', message: 'protected_customer_handler_required' })
      for (const card of [last, openSource, openPrimary]) expect(await mergedInto(card)).toBeNull()
    }
  }, 60_000)

  it('alla anläggningar hos personen spärras, även de som fanns på det andra kortet och nya', async () => {
    for (const card of [source, primary, last, plainSource, protectedPrimary]) expect(await flagged(site(card))).toBe(true)
    const later = other(last, 9)
    await rows(`insert into public.customer_sites(id,company_id,customer_id,site_name) values($1,$2,$3,'Ny')`, [later, alfa, last])
    expect(await flagged(later)).toBe(true)
    expect(await flagged(site(open))).not.toBe(true)
    // Personen som var sammanslagen redan före migreringen är också rättad.
    for (const card of PEOPLE[0].cards) expect(await flagged(site(card))).toBe(true)
  }, 60_000)

  it('vanliga kunder slås ihop som förut med samma historik', async () => {
    await merge(openPrimary, [openSource])
    expect(await mergedInto(openSource)).toBe(openPrimary)
    expect(await rows(`select source_snapshot->>'full_name' n from public.customer_merge_events where merged_customer_id=$1`, [openSource])).toEqual([{ n: nameOf(openSource) }])
    expect(await flagged(site(openSource))).not.toBe(true)
  }, 60_000)
})

describe('registret efter en sammanslagning', () => {
  const scope = { companyId: alfa, actorUserId: handler }
  const proof = { evidenceReference: 'UNDERLAG-2', evidenceDate: '2026-12-02' }

  it('ärendet visar personens alla anläggningar, och kund-id kan kopplas fast skyddet står på det gamla kortet', async () => {
    await expect(bindProtectedIdentity(scope, { customerId: source, meteringPointId: point(last), gridCustomerId: personalNumber(primary), ...proof })).rejects.toThrow('protected_identity_ordinary_number')
    await expect(bindProtectedIdentity(scope, { customerId: source, meteringPointId: point(open), gridCustomerId: 'NORD-77', ...proof })).rejects.toThrow('protected_identity_point_required')
    await bindProtectedIdentity(scope, { customerId: source, meteringPointId: point(last), gridCustomerId: 'NORD-77', ...proof })
    const item = (await readProtectedIdentityCases(scope)).find(each => each.customerId === source)!
    expect(item.points.map(each => [each.meteringPointId, each.binding !== null]).sort()).toEqual([[point(source), false], [point(primary), false], [point(last), true]].sort())
    expect(item.history.map(event => event.action)).toEqual(expect.arrayContaining(['protected_identity.registered', 'protected_identity.merged', 'protected_identity.bound']))
  }, 60_000)

  it('när uppgifterna lämnas till faktureringspartnern loggas det även för det kvarvarande kortet', async () => {
    const reference = uid(99), sent = async () => (await rows('select 1 from public.audit_logs where action=$1 and entity_id=$2', ['protected_identity.sent_to_billing_partner', await registration(source)])).length
    await rows(`select gridex_protected_customers.log_handover_v1($1,$2,array[$3::uuid],'export_run',$4)`, [alfa, handler, last, reference])
    expect(await sent()).toBe(1)
    await rows(`select gridex_protected_customers.log_handover_v1($1,$2,array[$3::uuid],'export_run',$4)`, [alfa, handler, open, reference])
    await rows(`select gridex_protected_customers.log_handover_v1($1,$2,array[$3::uuid],'export_run',$4)`, [beta, foreignHandler, last, reference])
    expect(await sent()).toBe(1)
  }, 60_000)

  it('när skyddet avslutas öppnas alla kort, och bara registrets egna spärrar tas bort', async () => {
    await revokeProtectedIdentity(scope, (await registration(source))!, 'Skyddet upphörde')
    for (const card of [source, primary, last]) {
      expect(await protectedCustomerAccess({ companyId: alfa, actorUserId: ordinary, customerId: card })).toBe('none')
      expect(await flagged(site(card))).toBe(false)
    }
    expect(await rows('select 1 from public.customer_protected_identities where metering_point_id=$1 and revoked_at is null', [point(last)])).toEqual([])
    expect(await protectedCustomerAccess({ companyId: alfa, actorUserId: ordinary, customerId: plainSource })).toBe('denied')
  }, 60_000)

  it('att det gamla kortet anonymiseras tar inte bort skyddet för personen, men det sista kortet gör det', async () => {
    const person = PEOPLE[2], anonymise = (card: string) => rows('update public.customers set anonymized_at=now() where id=$1', [card])
    await anonymise(person.cards[0])
    await anonymise(person.cards[1])
    expect(await protectedCustomerAccess({ companyId: alfa, actorUserId: ordinary, customerId: person.cards[2] })).toBe('denied')
    await anonymise(person.cards[2])
    expect(await rows('select 1 from public.customer_protected_identities where customer_id=any($1::uuid[])', [person.cards])).toEqual([])
  }, 60_000)
})

describe('en felaktig länk till ett annat bolags kort', () => {
  const scope = { companyId: beta, actorUserId: foreignHandler }
  const session = async (userId: string, id: string) => (await selectAs(io.db, { role: 'authenticated', userId }, 'select id from public.customers where id=$1', [id])).data

  it('skydd som BETA registrerar gäller BETA:s person men aldrig ALFA:s kort', async () => {
    expect([await session(ordinary, open), await session(foreignOrdinary, foreignMain)]).toEqual([[{ id: open }], [{ id: foreignMain }]])
    const before = [...await protectedCustomerIds(alfa)].sort()
    await registerProtectedIdentity(scope, { customerId: foreignMain, evidenceReference: 'UNDERLAG-3', evidenceDate: '2026-12-01' })

    // ALFA ser sina egna kort som förut, i appen och med den egna sessionen.
    expect([...await protectedCustomerIds(beta)].sort()).toEqual([foreignOld, foreignMain].sort())
    expect([...await protectedCustomerIds(alfa)].sort()).toEqual(before)
    expect([...await protectedCustomerIds(null)].sort()).toEqual([...before, foreignOld, foreignMain].sort())
    for (const card of [open, oldOpen]) {
      expect(await session(ordinary, card)).toEqual([{ id: card }])
      expect(await protectedCustomerAccess({ companyId: alfa, actorUserId: ordinary, customerId: card })).toBe('none')
      expect(await findStaffCase(alfa, publicReference('support_case', alfa, caseId(card))!)).toMatchObject({ customer_id: card })
    }

    // Skyddet gäller båda BETA:s kort, men inte det kort som bara delar den felaktiga länken.
    for (const card of [foreignOld, foreignMain]) {
      expect(await session(foreignOrdinary, card)).toEqual([])
      expect(await session(foreignHandler, card)).toEqual([{ id: card }])
      expect(await protectedCustomerAccess({ companyId: beta, actorUserId: foreignOrdinary, customerId: card })).toBe('denied')
      expect(await protectedCustomerAccess({ companyId: beta, actorUserId: foreignHandler, customerId: card })).toBe('allowed')
    }
    expect(await session(foreignOrdinary, foreignOther)).toEqual([{ id: foreignOther }])
    expect(await protectedCustomerAccess({ companyId: beta, actorUserId: foreignOrdinary, customerId: foreignOther })).toBe('none')
    expect([...await personCustomerCards(beta, foreignMain)].sort()).toEqual([foreignOld, foreignMain].sort())
    expect([...await personCustomerCards(beta, foreignOther)]).toEqual([foreignOther])
  }, 60_000)

  it('att BETA öppnar sitt kort öppnar inte ALFA:s skyddade kort i samma vy', async () => {
    const target = PEOPLE[0].registered
    await registerProtectedIdentity(scope, { customerId: foreignCard, evidenceReference: 'UNDERLAG-4', evidenceDate: '2026-12-01' })
    const names = await withProtectedCustomerMask(async () => {
      expect(await protectedCustomerAccess({ companyId: beta, actorUserId: foreignHandler, customerId: foreignCard })).toBe('allowed')
      const { data } = await supabaseService.from('customers').select('id,full_name').in('id', [foreignCard, target])
      return Object.fromEntries((data as { id: string; full_name: string }[]).map(row => [row.id, row.full_name]))
    })()
    expect(names).toEqual({ [foreignCard]: nameOf(foreignCard), [target]: LABEL })
  }, 60_000)
})
