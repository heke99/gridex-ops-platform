// Registerfilen gäller: dubbletter utan Ediel-id pensioneras och gamla kontaktuppgifter ersätts, hela vägen till kundintaget.
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { importPlatformActorsAction } from '@/app/admin/ediel/actors/actions'
import { gridOwnerNameKey } from '@/lib/actor-registry/gridOwnerReconciliation'
import { settleRegistryGridOwners } from '@/lib/actor-registry/settleRegistryGridOwners'
import { seed } from './helpers/newBusinessGateDatabase'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyPendingMigrations } from './helpers/pendingMigrations'
import { applyForwardMigration } from './helpers/forwardMigration'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'

const port = vi.hoisted(() => ({ client: null as ReturnType<typeof pgliteServiceClient> | null, guard: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ get supabaseService() { return port.client } }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: port.guard }))
vi.mock('@/lib/audit/actionLogger', () => ({ logAdminActionAndUsage: vi.fn(), logUsageEvent: vi.fn() }))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
vi.mock('@/lib/ediel/security/expisoftCertificateDirectory', () => ({
  fetchReceiverCertificatesFromExpisoft: () => { throw Error('Inga externa uppslag i provet') },
}))

const MIGRATION = '20270120680670_settle_registry_grid_owners.sql'
let db: PGlite
const admin = randomUUID(), company = randomUUID(), other = randomUUID()
type Net = { id: string; name: string; org?: string; sub?: string; mail?: string; prodat?: boolean; cert?: boolean }
const org = (n: Net) => n.org ?? '55555' + n.id
const one = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows[0]
const all = async (sql: string, args: unknown[] = []) => (await db.query<Record<string, unknown>>(sql, args)).rows

async function load(nets: Net[]) {
  const details = (type: string, n: Net) => `<EDIFACTDetails Type="${type}"><PartyId>${n.id}</PartyId><InterchangePartyId>${n.id}</InterchangePartyId>
    ${type === 'PRODAT' ? n.sub ? `<SubAddress>${n.sub}</SubAddress>` : '<SubAddress />' : ''}<CommunicationAddress Type="SMTP">${n.mail ?? `in${n.id}@nat.test`}</CommunicationAddress></EDIFACTDetails>`
  const xml = '<CompanyListMessage>' + nets.map(n => `<Market Code="EL" CountryCode="SE"><Company><Name>${n.name}</Name><Key Type="EdielId">${n.id}</Key>
    <Key Type="OrgNo">${org(n)}</Key><Role>Netowner</Role>${n.prodat === false ? '' : details('PRODAT', n)}${details('UTILTS', n)}</Company></Market>`).join('') + '</CompanyListMessage>'
  const form = new FormData()
  form.set('actorImportFile', new File([xml], 'companies.xml', { type: 'application/xml' }))
  form.set('importMode', 'apply')
  form.set('confirmApply', 'IMPORTERA')
  await importPlatformActorsAction(form)
  await db.query(`insert into platform_actor_certificates(actor_id,ediel_id,purpose,status,fingerprint_sha256,valid_from,valid_to,raw_certificate_pem)
    select actor_id,identifier_value,'encryption','valid',repeat('c',64),now()-interval '1 day',now()+interval '1 day','syntetiskt prov'
    from platform_actor_identifiers i where identifier_type='EdielId' and identifier_value=any($1::text[])
     and not exists(select from platform_actor_certificates c where c.actor_id=i.actor_id)`, [nets.filter(n => n.cert !== false).map(n => n.id)])
}
/** Den gamla seedade registerposten, som i driften från juni. */
async function registered(n: Net, old: { mail?: string; sub?: string | null; by?: string } = {}) {
  return (await one<{ id: string }>(`insert into grid_owners(name,owner_code,ediel_id,org_number,communication_email,default_prodat_subaddress,created_by,updated_by,
     platform_market_actor_id,actor_registry_status,manual_review_required,manual_review_reason,verification_status,verification_metadata)
    select $1,$2,$2,$3,$4,$5,$6,$6,i.actor_id,'under_review',true,'missing_prodat_route','needs_route',
     '{"o6_4_role_aware_readiness_at":"2026-12-31","manual_review_required":true,"manual_review_reason":"missing_prodat_route"}'
    from platform_actor_identifiers i where i.identifier_type='EdielId' and i.identifier_value=$2 returning id`,
  [n.name, n.id, org(n), old.mail ?? n.mail ?? `in${n.id}@nat.test`, old.sub === undefined ? n.sub ?? null : old.sub, old.by ?? null])).id
}
async function duplicate(name: string, extra: Record<string, unknown> = {}) {
  const row = { name, owner_code: 'PLATFORM-' + randomUUID(), source: 'platform_grid_owner_materialization', actor_registry_status: 'missing_ediel_id',
    manual_review_required: true, manual_review_reason: 'Canonical OPS mapping created from platform masterdata; market route/contact still requires verification.', ...extra }
  const keys = Object.keys(row)
  return (await one<{ id: string }>(`insert into grid_owners(${keys}) values (${keys.map((_, i) => '$' + (i + 1))}) returning id`, Object.values(row))).id
}
const owner = (id: string) => one('select * from grid_owners where id=$1', [id])
const intake = async (id: string, by = company) =>
  (await port.client!.rpc('ediel_verified_intake_grid_owners_v1', { p_company_id: by, p_grid_owner_id: id })).data
const events = (action: string, id: string) => all('select old_values,new_values,metadata,actor_user_id,company_id,created_at from audit_logs where action=$1 and entity_id=$2', [action, id])

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await prepareServiceRole(db)
  await applyPendingMigrations(db, MIGRATION)
  await applyForwardMigration(db, MIGRATION)
  port.client = pgliteServiceClient(() => db)
  await db.exec(`insert into auth.users(id,email) values ('${admin}','admin@prov.test');
    insert into public.user_profiles(id,email,full_name,user_status) values ('${admin}','admin@prov.test','Prov','active');
    insert into public.admin_users(user_id,role,is_active) values ('${admin}','super_admin',true);`)
  await seed(db, `insert into public.companies(id,name,status,is_active) values ('${company}','Provbolag','active',true),('${other}','Annat bolag','active',true);`)
}, 240_000)
beforeEach(async () => {
  port.guard.mockResolvedValue({ userId: admin })
  // Varje prov får en egen fil. Tidigare provs rader ska inte finnas i den.
  await db.exec(`delete from grid_owners where company_id is not null; update grid_owners set is_active=false;`)
})
afterAll(async () => { await db?.close() })

it('löser Ellevio och Öresundskraft hela vägen till kundintaget, en gång', async () => {
  const ellevio = { id: '14900', name: 'Ellevio AB', sub: 'PRODAT' }, oresund = { id: '40400', name: 'Öresundskraft Elnät AB' }
  await load([ellevio, oresund])
  const e = await registered(ellevio), o = await registered(oresund, { mail: 'gammal@tidigare.test', sub: 'SCH' })
  const map = (await one<{ id: string }>(`insert into platform_grid_owners(name) values ('Ellevio AB') returning id`)).id
  const oldMap = (await one<{ id: string }>(`insert into platform_grid_owners(name) values ('Ellevio') returning id`)).id
  const old = await duplicate('Ellevio', { platform_grid_owner_id: oldMap })
  await db.query('update grid_owners set platform_grid_owner_id=$1 where id=$2', [map, e])
  await db.query('update platform_grid_owners set ops_grid_owner_id=case id when $1 then $2::uuid else $3::uuid end where id in ($1,$4)', [map, e, old, oldMap])
  await db.query(`insert into platform_grid_areas(grid_area_code,grid_owner_id) values ('PRV',$1)`, [oldMap])
  await db.query(`insert into grid_owner_verification_reviews(grid_owner_id,issue_type,severity) values ($1,'needs_ediel_id','blocking')`, [old])
  // Före: så stoppas båda i driften i dag.
  const actor = async (id: string) => (await one<{ actor_id: string }>(`select actor_id from platform_actor_identifiers where identifier_type='EdielId' and identifier_value=$1`, [id])).actor_id
  for (const [id, why] of [['14900', 'ambiguous'], ['40400', 'contact_conflict']])
    expect((await port.client!.rpc('ediel_verify_registry_grid_owner_v1', { p_actor_user_id: admin, p_actor_id: await actor(id) })).error).toMatchObject({ message: 'ediel_registry_grid_owner_' + why })
  expect([await intake(e), await intake(o)]).toEqual([[], []])

  expect(await settleRegistryGridOwners()).toEqual({ retired: 1, contacts: 1, verified: 2, held: 0, stopped: 'done' })

  expect(await intake(e)).toEqual([{ id: e, name: 'Ellevio AB', edielId: '14900' }])
  expect(await intake(o)).toEqual([{ id: o, name: 'Öresundskraft Elnät AB', edielId: '40400' }])
  expect(await owner(old)).toMatchObject({ name: 'Ellevio (ersatt av 14900)', is_active: false, lifecycle_status: 'deprecated', ediel_id: null,
    verified_for_customer_flow: false, verification_metadata: { replaced_by_registry: { gridOwnerId: e, edielId: '14900', name: 'Ellevio', mapOwnerId: oldMap } } })
  expect(gridOwnerNameKey('Ellevio (ersatt av 14900)')).not.toBe(gridOwnerNameKey('Ellevio AB'))
  expect(await one(`select grid_owner_id from platform_grid_areas where grid_area_code='PRV'`)).toEqual({ grid_owner_id: map })
  expect(await all('select status from grid_owner_verification_reviews where grid_owner_id=$1', [old])).toEqual([{ status: 'resolved' }])
  expect(await events('registry_duplicate_grid_owner_retired', old)).toMatchObject([{ actor_user_id: admin, company_id: null, metadata: { automatic: true, moved: { gridAreas: 1 } } }])
  expect(await owner(o)).toMatchObject({ communication_email: 'in40400@nat.test', default_prodat_subaddress: null, supplier_switch_ready: true })
  expect(await events('registry_grid_owner_contact_replaced', o)).toMatchObject([{ old_values: { communicationEmail: 'gammal@tidigare.test', prodatSubaddress: 'SCH' },
    new_values: { communicationEmail: 'in40400@nat.test', prodatSubaddress: null }, metadata: { sourceSha256: expect.stringMatching(/^[0-9a-f]{64}$/), changedAt: expect.any(String) } }])
  // Ingen sändrätt ges och ingen bolagsväg öppnas.
  expect(await all('select id from platform_actor_routes where auto_send_allowed')).toEqual([])
  expect(await all('select id from ediel_route_profiles')).toEqual([])

  const before = await all('select * from grid_owners order by id'), log = await all('select count(*) from audit_logs')
  expect(await settleRegistryGridOwners()).toEqual({ retired: 0, contacts: 0, verified: 0, held: 0, stopped: 'idle' })
  expect(await all('select * from grid_owners order by id')).toEqual(before)
  expect(await all('select count(*) from audit_logs')).toEqual(log)
}, 60_000)

it('lämnar annat Ediel-id, annat organisationsnummer, egen verifiering, spärrad rad och två möjliga nätägare', async () => {
  const n = ['21001', '21002', '21003', '21004', '21005'].map((id, i) => ({ id, name: `Provnät ${'ABCDE'[i]} nät` }))
  const twin = [{ id: '21006', name: 'Tvilling nord', org: '5566778899' }, { id: '21007', name: 'Tvilling syd', org: '5566778899' }]
  await load([...n, ...twin])
  const ids: string[] = []
  for (const x of [...n, ...twin]) ids.push(await registered(x))
  const kept = [
    await duplicate(n[0].name, { ediel_id: '99887' }), await duplicate(n[1].name, { org_number: '556000-0001' }),
    await duplicate(n[2].name, { verified_for_customer_flow: true }), await duplicate(n[3].name, { actor_registry_status: 'blocked' }),
    await duplicate('Tvilling', { org_number: '556677-8899' }), await duplicate(n[4].name, { company_id: other }),
  ]
  const before = await Promise.all(kept.map(owner))
  expect(await settleRegistryGridOwners()).toMatchObject({ retired: 0, contacts: 0, stopped: 'idle' })
  expect(await Promise.all(kept.map(owner))).toEqual(before)
  for (const id of ids.slice(0, 4)) expect(await intake(id)).toEqual([])
  // Kontrollen räknar fortfarande varje annan rad.
  const actor = (await owner(ids[0])).platform_market_actor_id
  expect((await port.client!.rpc('ediel_verify_registry_grid_owner_v1', { p_actor_user_id: admin, p_actor_id: actor })).error).toMatchObject({ message: 'ediel_registry_grid_owner_ambiguous' })
}, 60_000)

it('ersätter även en handpålagd uppgift men rör aldrig ett bolags egen rad', async () => {
  const net = { id: '22001', name: 'Handlagd elnät', sub: 'SCH' }
  await load([net])
  const id = await registered(net, { mail: 'hand@tidigare.test', by: admin })
  const own = await duplicate('Handlagd elnät', { company_id: other, ediel_id: net.id, communication_email: 'eget@bolag.test', org_number: org(net) })
  const before = await owner(own)
  expect(await settleRegistryGridOwners(admin)).toMatchObject({ contacts: 1, verified: 1 })
  expect(await owner(id)).toMatchObject({ communication_email: 'in22001@nat.test', supplier_switch_ready: true })
  expect(await events('registry_grid_owner_contact_replaced', id)).toMatchObject([{ actor_user_id: admin, metadata: { automatic: false } }])
  expect(await owner(own)).toEqual(before)
  expect(await intake(id)).toHaveLength(1)
  // Bolaget med en egen avvikande rad får inte den delade i stället.
  expect(await intake(id, other)).toEqual([])
}, 60_000)

it('nästa fil ersätter, men en äldre publicerad fil och en fil utan uppgiften gör det aldrig', async () => {
  const net = { id: '23001', name: 'Nästa elnät', sub: 'SCH' }
  await load([net])
  const id = await registered(net)
  const latest = async () => (await one<{ source_sha256: string }>('select source_sha256 from gridex_registry_import.batches order by created_at desc limit 1')).source_sha256
  const publish = async (sha: string, age: string) => {
    const plan = randomUUID(), decision = randomUUID()
    await seed(db, `
      insert into gridex_registry_import.xml_file_decisions(id,preview_id,actor_user_id,source_sha256,snapshot_sha256,plan_sha256,generated_at)
       values ('${decision}',gen_random_uuid(),'${admin}','${sha}',repeat('a',64),repeat('a',64),now()-interval '${age}');
      insert into gridex_registry_import.publication_plans(id,decision_id,publication,publication_sha256)
       values ('${plan}','${decision}','{"version":1}',encode(sha256(convert_to('{"version": 1}','UTF8')),'hex'));
      insert into gridex_registry_import.electricity_sources(plan_id,file_time,installed_by) values ('${plan}',now()-interval '${age}','${admin}');`)
    return plan
  }
  const first = await latest(), firstPlan = await publish(first, '2 days')
  await load([{ ...net, mail: 'ny@nat.test' }])
  const second = await latest()
  // Den senast inlästa filen är inte den som är publicerad. Då är det oklart vad som gäller och inget skrivs.
  expect(await settleRegistryGridOwners()).toMatchObject({ stopped: 'no_file' })
  expect(await owner(id)).toMatchObject({ communication_email: 'in23001@nat.test' })
  await publish(second, '1 day')
  // Publiceringen stänger de gamla vägarna. Här läggs samma spår in.
  await seed(db, `insert into gridex_registry_import.previous_electricity_stops(prior_plan,route_id,actor_id,previous_sha256,incoming_sha256,old_wire,old_address,reason)
    select '${firstPlan}',r.id,r.actor_id,'${first}','${second}',gridex_certificate_trust.ca_route_digest_v1(r.party_id,r),r.communication_address,'changed_wire'
    from platform_actor_routes r where r.party_id='${net.id}' and r.communication_address='in23001@nat.test'`)
  expect(await settleRegistryGridOwners()).toMatchObject({ contacts: 1, verified: 1 })
  expect(await owner(id)).toMatchObject({ communication_email: 'ny@nat.test', supplier_switch_ready: true })
  // En äldre fil som läses in senare är fortfarande inte den publicerade.
  await load([{ ...net, mail: 'aldre@nat.test' }])
  expect(await settleRegistryGridOwners()).toMatchObject({ stopped: 'no_file' })
  expect(await owner(id)).toMatchObject({ communication_email: 'ny@nat.test' })
  await load([{ ...net, prodat: false }])
  await publish(await latest(), '1 hour')
  expect(await settleRegistryGridOwners()).toMatchObject({ contacts: 0, stopped: 'idle' })
  expect(await owner(id)).toMatchObject({ communication_email: 'ny@nat.test', default_prodat_subaddress: 'SCH' })
  await seed(db, `delete from gridex_registry_import.previous_electricity_stops; delete from gridex_registry_import.electricity_sources;
    delete from gridex_registry_import.publication_plans; delete from gridex_registry_import.xml_file_decisions;`)
}, 60_000)

it('rättar uppgiften men väntar på certifikatet och prövar igen efter ett dygn', async () => {
  const net = { id: '24001', name: 'Vänta elnät', cert: false }
  await load([net])
  const id = await registered(net, { mail: 'gammal@tidigare.test' })
  expect(await settleRegistryGridOwners()).toMatchObject({ contacts: 1, verified: 0, held: 1, stopped: 'done' })
  expect(await owner(id)).toMatchObject({ communication_email: 'in24001@nat.test', supplier_switch_ready: false })
  expect(await intake(id)).toEqual([])
  expect(await settleRegistryGridOwners()).toMatchObject({ stopped: 'idle' })
  await load([{ ...net, cert: true }])
  await db.query(`update grid_owners set verification_metadata=jsonb_set(verification_metadata,'{registry_settlement,retryAt}',to_jsonb(now()-interval '1 minute')) where id=$1`, [id])
  expect(await settleRegistryGridOwners()).toMatchObject({ verified: 1 })
  expect(await intake(id)).toHaveLength(1)
}, 60_000)

it('godtar en äldre roll bara när publiceringen redan har prövat den mot samma fil', async () => {
  const net = { id: '26001', name: 'Rollfull elnät' }
  await load([net])
  const id = await registered(net, { mail: 'gammal@tidigare.test' })
  await db.query(`insert into platform_actor_roles(actor_id,actor_role,created_at,updated_at)
    select platform_market_actor_id,'balance_responsible_party',now()-interval '1 day',now()-interval '1 day' from grid_owners where id=$1`, [id])
  const again = () => db.query(`update grid_owners set verification_metadata=jsonb_set(verification_metadata,'{registry_settlement,retryAt}',to_jsonb(now()-interval '1 minute')) where id=$1`, [id])
  const receipt = (reason: string) => db.query(`insert into audit_logs(company_id,actor_user_id,entity_type,entity_id,action,metadata)
    select null,$1,'platform_actor_import_run',ui_run_id::text,'imported_grid_owners_verified',jsonb_build_object('sourceSha256',source_sha256,
     'decisions',jsonb_build_array(jsonb_build_object('edielId',$2::text,'reason',$3::text))) from gridex_registry_import.batches order by created_at desc limit 1`, [admin, net.id, reason])
  expect(await settleRegistryGridOwners()).toMatchObject({ contacts: 1, verified: 0, held: 1 })
  expect(await owner(id)).toMatchObject({ verification_metadata: { registry_settlement: { reason: 'multiple_roles' } } })
  await again()
  await receipt('multiple_roles')
  expect(await settleRegistryGridOwners()).toMatchObject({ verified: 0, held: 1 })
  await again()
  await receipt('contact')
  expect(await settleRegistryGridOwners()).toMatchObject({ verified: 1, held: 0 })
  expect(await intake(id)).toHaveLength(1)
}, 60_000)

it('kräver tjänsterollen och en aktiv plattformsadministratör', async () => {
  const may = await one(`select has_function_privilege('anon',f,'EXECUTE') a,has_function_privilege('authenticated',f,'EXECUTE') b,has_function_privilege('service_role',f,'EXECUTE') c
    from (values('public.ediel_settle_registry_grid_owners_v1(uuid)')) v(f)`)
  expect(may).toEqual({ a: false, b: false, c: true })
  const checks = await all(readFileSync('quality/vaga-20270109-natagare/KONTROLL.sql', 'utf8').split(';')[0])
  expect(checks).toHaveLength(12)
  expect(checks.filter(row => row.resultat !== 'ok')).toEqual([])
  await expect(settleRegistryGridOwners(other)).rejects.toThrow()
  const net = { id: '25001', name: 'Ansvarig elnät' }
  await load([net])
  const id = await registered(net, { mail: 'gammal@tidigare.test' })
  await db.query('update admin_users set is_active=false where user_id=$1', [admin])
  try { expect(await settleRegistryGridOwners()).toMatchObject({ contacts: 0, stopped: 'no_reviewer' }) }
  finally { await db.query('update admin_users set is_active=true where user_id=$1', [admin]) }
  expect(await owner(id)).toMatchObject({ communication_email: 'gammal@tidigare.test' })
}, 60_000)
