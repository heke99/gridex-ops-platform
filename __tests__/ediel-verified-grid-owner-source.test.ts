import { createHash } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyActorRegistryRecords, scopeActorRegistryImport } from '@/lib/actor-registry/importActorRegistry'
import { parseActorRegistryXml } from '@/lib/actor-registry/parseActorRegistryXml'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyPendingMigrations } from './helpers/pendingMigrations'
import { prepareServiceRole } from './helpers/pgliteServiceClient'

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const admin = uid(1), actor = uid(2), prodat = uid(3), utilts = uid(4)
const route = (family: string) => `<EDIFACTDetails Type="${family}">
  <EDICharset>UNOC</EDICharset><EDISyntax>3</EDISyntax>
  <PartyId IdCodeQualifier="Q1" IdCodeResponsible="R1">98001</PartyId>
  <InterchangePartyId IdCodeQualifier="Q2">98001</InterchangePartyId>
  ${family === 'PRODAT' ? '<SubAddress>ABC</SubAddress>' : ''}
  <CommunicationAddress Type="SMTP">inbox@nat.test</CommunicationAddress>
</EDIFACTDetails>`
const company = (routes: string) => `<Company><Name>Provelnät</Name><Key Type="EdielId">98001</Key>
  <Key Type="OrgNo">5555555555</Key><Role>DSO</Role>${routes}</Company>`
const xml = (routes: string) => `<CompanyListMessage><Market Code="EL" CountryCode="SE">${company(routes)}</Market></CompanyListMessage>`
const original = xml(route('PRODAT') + route('UTILTS'))
const digest = (text: string) => createHash('sha256').update(text).digest('hex')

// Bara transporten till PostgREST ersätts. Alla tre anropen körs i samma
// installerade databas, med tjänstens roll och helt påhittade uppgifter.
const rpc = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc } }))
let db: PGlite
async function serviceCall(sql: string, args: unknown[]) {
  await db.exec('set local role service_role')
  const result = await db.query<{ data: unknown }>(sql, args)
  await db.exec('reset role')
  return result.rows[0]
}

async function applyAdminXml(bytes: string) {
  rpc.mockImplementation(async (name: string, a: Record<string, unknown>) => {
    const source = [a.p_actor_user_id, a.p_source_base64, a.p_source_sha256, a.p_source_kind]
    if (name === 'ediel_read_actor_registry_batch_v1') return serviceCall('select public.ediel_read_actor_registry_batch_v1($1,$2,$3,$4) data', source)
    if (name === 'ediel_read_registry_preview_snapshot_v1') return serviceCall('select public.ediel_read_registry_preview_snapshot_v1($1,$2::text[]) data', [a.p_actor_user_id, a.p_ediel_ids])
    if (name === 'ediel_apply_actor_registry_v1') return serviceCall('select public.ediel_apply_actor_registry_v1($1,$2,$3,$4,$5,$6::jsonb) data',
      [...source, a.p_source_filename, JSON.stringify(a.p_records)])
    throw Error(name)
  })
  const { actors } = scopeActorRegistryImport(parseActorRegistryXml(bytes))
  return applyActorRegistryRecords({ actorUserId: admin, sourceBytes: bytes, sourceKind: 'companies_xml', sourceFilename: 'companies.xml', actors })
}

async function apply(bytes = original, userId = admin, kind = 'companies_xml', parsed = bytes) {
  const records = parseActorRegistryXml(parsed)
  const { data } = await serviceCall('select public.ediel_apply_actor_registry_v1($1,$2,$3,$4,$5,$6::jsonb) data',
    [userId, Buffer.from(bytes).toString('base64'), digest(bytes), kind, 'companies.xml', JSON.stringify(records)])
  return data
}

type StoredRoute = { id: string; registry_market: string | null; is_verified: boolean; auto_send_allowed: boolean }
const routes = async () => (await db.query<StoredRoute>(`select id, registry_market, status, is_verified, auto_send_allowed, requires_poa, metadata
  from public.platform_actor_routes order by id`)).rows
async function expectNoReuse() {
  const all = await routes()
  expect(all.find(r => r.id === prodat)).toMatchObject({ registry_market: null })
  expect(all.filter(r => r.registry_market !== null).every(r => !r.auto_send_allowed && !r.is_verified)).toBe(true)
  expect((await db.query('select * from gridex_registry_import.route_market_current where route_id=$1', [prodat])).rows).toEqual([])
}

const source = async (id: string) => (await db.query<{ proof: unknown }>(`select gridex_registry_import.require_el_route_v1($1) as proof`, [id])).rows[0].proof

describe('Nätägarens befintliga väg vid tillämpning av Companies.xml', () => {
  beforeAll(async () => {
    db = await createFullCanonicalDatabase()
    await prepareServiceRole(db)
    await applyPendingMigrations(db, '20270120679087')
  }, 180_000)
  afterAll(async () => { await db?.close() })
  beforeEach(async () => {
    await db.exec(`begin;
      insert into auth.users(id,email) values ('${admin}','admin@prov.test');
      insert into public.user_profiles(id,email,full_name,user_status) values ('${admin}','admin@prov.test','Prov','active');
      insert into public.admin_users(user_id,role,is_active) values ('${admin}','super_admin',true);
      insert into public.platform_market_actors(id,name,match_status,org_number) values ('${actor}','Provelnät','verified','5555555555');
      insert into public.platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified) values ('${actor}','EdielId','98001',true);
      insert into public.platform_actor_roles(actor_id,actor_role) values ('${actor}','grid_owner');
      insert into public.grid_owners(platform_market_actor_id,name,owner_code,ediel_id,org_number)
        values ('${actor}','Provelnät','PROV','98001','5555555555');
      insert into public.platform_actor_routes(id,actor_id,message_family,subaddress,communication_type,communication_address,party_id,
        party_id_qualifier,party_id_responsible,interchange_party_id,interchange_id_qualifier,edi_charset,edi_syntax,is_verified,auto_send_allowed,status,metadata)
      values ('${prodat}','${actor}','PRODAT','ABC','SMTP','inbox@nat.test','98001','Q1','R1','98001','Q2','UNOC','3',true,true,'active','{"review":"done"}'),
             ('${utilts}','${actor}','UTILTS',null,'SMTP','inbox@nat.test','98001','Q1','R1','98001','Q2','UNOC','3',true,false,'active','{}');`)
  })
  afterEach(async () => { await db.exec('rollback') })

  it('använder appens exakta stavning av det redan registrerade organisationsnumret', async () => {
    await db.exec("update platform_market_actors set org_number='555555-5555'")
    const formatted = original.replace('5555555555', '555555-5555')
    expect((await applyAdminXml(formatted)).routeIds).toEqual([prodat, utilts])
    expect(await source(prodat)).toMatchObject({ legalEdielId: '98001', sourceSha256: digest(formatted) })
    expect(await applyAdminXml(formatted)).toMatchObject({ reusedExistingRun: true })
    expect(await routes()).toHaveLength(2)
  })

  it('knyter ett entydigt original till samma två vägar, behåller spärrar och sparar historiken', async () => {
    const before = await routes()
    expect(before).toHaveLength(2)
    expect(await apply()).toMatchObject({ reusedExistingRun: false })
    expect(await routes()).toEqual(before.map(r => ({ ...r, registry_market: 'EL' })))
    for (const id of [prodat, utilts]) {
      expect(await source(id)).toMatchObject({ routeId: id, actorId: actor, market: 'EL', legalEdielId: '98001',
        sourceSha256: digest(original), status: 'source_qualified', roles: ['grid_owner'] })
    }
    expect(await apply()).toMatchObject({ reusedExistingRun: true })
    expect((await db.query(`select route_id, snapshot->>'registry_market' as old_market from gridex_registry_import.route_versions order by route_id`)).rows)
      .toEqual([prodat, utilts].map(route_id => ({ route_id, old_market: null })))
  })

  it.each([
    ['adress', 'inbox@nat.test', 'annan@nat.test'],
    ['transport', 'SMTP', 'AS2'],
    ['subadress', 'ABC', 'DEF'],
    ['referens', '<SubAddress>', '<ApplicationReference>AN</ApplicationReference><SubAddress>'],
    ['familj', 'PRODAT', 'UTILTS'],
    ['miljö', 'Type="PRODAT"', 'Type="PRODAT" environment="test"'],
    ['juridisk mottagare', '>98001</PartyId>', '>98002</PartyId>'],
    ['teknisk mottagare', '>98001</InterchangePartyId>', '>98002</InterchangePartyId>'],
    ['partsidentifierare', 'Q1', 'XX'],
    ['kodansvarig', 'R1', 'XX'],
    ['teknisk identifierare', 'Q2', 'XX'],
    ['teckenuppsättning', 'UNOC', 'UNOB'],
    ['syntax', '>3</EDISyntax>', '>2</EDISyntax>'],
    ['land', 'CountryCode="SE"', 'CountryCode="NO"'],
    ['organisationsnummer saknas', '<Key Type="OrgNo">5555555555</Key>', ''],
    ['roll', 'DSO', 'supplier'],
    ['gas', 'Code="EL"', 'Code="GAS"'],
  ])('låter inte ändring av %s ärva godkännande', async (_, from, to) => {
    const changed = xml(route('PRODAT')).replace(from, to)
    expect(changed).not.toBe(xml(route('PRODAT')))
    await apply(changed)
    await expectNoReuse()
    expect(await routes()).toHaveLength(3)
  })

  it('samma ombud i UNB ger ingen träff på en annan juridisk nätägare', async () => {
    const otherOwner = xml(route('PRODAT')).replace('>98001</Key>', '>98002</Key>')
      .replace('>98001</PartyId>', '>98002</PartyId>').replace('5555555555', '5555555556')
    await apply(otherOwner)
    await expectNoReuse()
    expect((await db.query("select party_id,interchange_party_id from platform_actor_routes where registry_market='EL'")).rows)
      .toEqual([{ party_id: '98002', interchange_party_id: '98001' }])
  })

  it('godtar inte ens en gammal ombudsväg med exakt samma avvikande UNB-id', async () => {
    await db.query("update platform_actor_routes set interchange_party_id='98002' where id=$1", [prodat])
    await apply(xml(route('PRODAT')).replace('>98001</InterchangePartyId>', '>98002</InterchangePartyId>'))
    await expectNoReuse()
  })

  it.each([
    ['annan adress', route('PRODAT').replace('inbox@', 'annan@')],
    ['ofullständig väg', '<EDIFACTDetails Type="PRODAT"><SubAddress>ABC</SubAddress></EDIFACTDetails>'],
  ])('avstår om källan även innehåller en %s för samma familj', async (_, extra) => {
    await apply(xml(route('PRODAT') + extra))
    await expectNoReuse()
  })

  it.each([
    ['ej verifierad väg', "update platform_actor_routes set is_verified=false"],
    ['spärrad väg', "update platform_actor_routes set status='blocked'"],
    ['utgången väg', 'update platform_actor_routes set valid_to=current_date-1'],
    ['annan marknad i metadata', `update platform_actor_routes set metadata='{"market":"GAS"}'`],
    ['tidigare gasväg', "update platform_actor_routes set registry_market='GAS'; update platform_actor_routes set registry_market=null"],
    ['spärrad aktör', "update platform_market_actors set status='blocked'"],
    ['ej verifierad aktör', "update platform_market_actors set match_status='needs_review'"],
    ['inaktiv roll', 'update platform_actor_roles set is_active=false'],
    ['ej verifierat id', 'update platform_actor_identifiers set is_verified=false'],
    ['utgånget id', 'update platform_actor_identifiers set valid_to=current_date-1'],
    ['avstängd nätägare', 'update grid_owners set is_active=false'],
    ['fel aktörskoppling', 'update grid_owners set platform_market_actor_id=null'],
    ['avvikande organisationsnummer hos nätägaren', "update grid_owners set org_number='5555555556'"],
    ['avvikande organisationsnummer i nätägarens andra fält', "update grid_owners set organization_number='5555555556'"],
    ['annan nätägare', "update grid_owners set ediel_id='98002'"],
    ['flera möjliga befintliga vägar', `insert into platform_actor_routes(actor_id,message_family,communication_address)
      values ('${actor}','PRODAT','annan@nat.test')`],
  ])('återanvänder inte väg vid %s', async (_, change) => {
    await db.exec(change)
    await apply(xml(route('PRODAT')))
    await expectNoReuse()
  })

  it('låter befintlig EL-väg behålla sitt företräde och sin spärr', async () => {
    await db.exec(`insert into platform_actor_routes(actor_id,message_family,registry_market,subaddress,communication_address)
      values ('${actor}','PRODAT','EL','ABC','inbox@nat.test')`)
    await apply(xml(route('PRODAT')))
    await expectNoReuse()
    expect(await routes()).toHaveLength(3)
  })

  it('använder aldrig källuppgifter som saknas i originalet', async () => {
    await apply('<CompanyListMessage/>', admin, 'companies_xml', xml(route('PRODAT')))
    await expectNoReuse()
  })

  it.each(['companies_txt', 'csv'])('ger ingen koppling vid %s även om posten ser ut som XML', async kind => {
    await apply(xml(route('PRODAT')), admin, kind)
    await expectNoReuse()
  })

  it('drar tillbaka tillstånd enligt ordinarie import när en tidigare knuten adress ändras', async () => {
    await apply(original)
    await apply(original.replace('inbox@', 'ny@'))
    expect(await routes()).toHaveLength(3)
    expect((await routes()).find(r => r.id === prodat)).toMatchObject({ is_verified: false, auto_send_allowed: false, status: 'needs_review' })
    expect((await db.query<{ proof: unknown }>('select gridex_registry_import.route_source_v1($1) as proof', [prodat])).rows[0].proof)
      .toMatchObject({ status: 'held' })
  })

  it('låter inte en blandad el- och gaspost för samma id överta en marknadslös väg', async () => {
    const mixed = xml(route('PRODAT')).replace('</CompanyListMessage>',
      `<Market Code="GAS" CountryCode="SE">${company(route('PRODAT'))}</Market></CompanyListMessage>`)
    await apply(mixed)
    await expectNoReuse()
    expect(await routes()).toHaveLength(4)
  })

  it('rullar tillbaka den första träffen om nästa familj inte kan sparas', async () => {
    await db.exec('savepoint prior')
    await expect(apply(xml(route('PRODAT') + route('UTILTS').repeat(2)))).rejects.toMatchObject({ code: '23505' })
    await db.exec('rollback to prior')
    await expectNoReuse()
    expect(await routes()).toHaveLength(2)
    expect((await db.query('select * from gridex_registry_import.route_versions')).rows).toEqual([])
  })

  it('avvisar motstridigt organisationsnummer utan att spara något', async () => {
    await db.exec('savepoint prior')
    await expect(apply(original.replace('5555555555', '5555555550'))).rejects.toThrow('ediel_registry_legal_org_conflict')
    await db.exec('rollback to prior')
    await expectNoReuse()
    expect(await routes()).toHaveLength(2)
  })

  it('kräver plattformsbehörighet även för en exakt träff och skyddar den interna hjälparen', async () => {
    const roles = await db.query(`select rolname from pg_roles where rolname in ('service_role','anon','authenticated')
      and has_function_privilege(oid,'gridex_registry_import.link_verified_grid_owner_sources_v1(jsonb,bytea)','execute')`)
    expect(roles.rows).toEqual([])
    await expect(apply(original, uid(7))).rejects.toThrow('ediel_registry_platform_actor_required')
  })
})
