// Registerfilen gäller: dubbletter utan Ediel-id pensioneras och gamla kontaktuppgifter ersätts, hela vägen till kundintaget.
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { importPlatformActorsAction } from '@/app/admin/ediel/actors/actions'
import { gridOwnerNameKey } from '@/lib/actor-registry/gridOwnerReconciliation'
import { settleRegistryGridOwners } from '@/lib/actor-registry/settleRegistryGridOwners'
import { gridAreasWithoutOwner, settleRegistryGridAreas } from '@/lib/actor-registry/settleRegistryGridAreas'
import MissingGridAreasPanel from '@/app/admin/network-owners/MissingGridAreasPanel'
import { recheckRegistryGridOwners } from '@/lib/actor-registry/recheckRegistryGridOwners'
import { listIntakeGridOwners } from '@/lib/grid-owners/intakeGridOwners'
import { seed } from './helpers/newBusinessGateDatabase'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyPendingMigrations } from './helpers/pendingMigrations'
import { applyForwardMigration, isCaptured } from './helpers/forwardMigration'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'

const port = vi.hoisted(() => ({ client: null as ReturnType<typeof pgliteServiceClient> | null, guard: vi.fn(), lookup: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ get supabaseService() { return port.client } }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: port.guard,
  requireCompanyOperationalActionAccess: async (companyId: string) => ({ companyId, userId: admin }) }))
vi.mock('@/lib/audit/actionLogger', () => ({ logAdminActionAndUsage: vi.fn(), logUsageEvent: vi.fn() }))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
vi.mock('@/lib/ediel/security/expisoftCertificateDirectory', () => ({
  fetchReceiverCertificatesFromExpisoft: port.lookup,
}))

const MIGRATION = '20270120680670_settle_registry_grid_owners.sql', RECHECK = '20270120680671_recheck_registry_grid_owners.sql', COMPLETE = '20270120680672_complete_registry_grid_owners.sql',
  QUEUE = '20270120680682_registry_owner_queue_failures.sql'
const control = (file: string) => readFileSync(`quality/vaga-20270109-natagare/${file}`, 'utf8').split(';')[0]
let settled: Record<string, unknown>[] = []
let db: PGlite
const admin = randomUUID(), company = randomUUID(), other = randomUUID()
type Net = { id: string; name: string; org?: string; sub?: string; mail?: string; prodat?: boolean; cert?: boolean; role?: string }
const org = (n: Net) => n.org ?? '55555' + n.id
const one = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows[0]
const all = async (sql: string, args: unknown[] = []) => (await db.query<Record<string, unknown>>(sql, args)).rows

const latest = async () => (await one<{ source_sha256: string }>('select source_sha256 from gridex_registry_import.batches order by created_at desc limit 1')).source_sha256
let published = 0
/** Filen som den ser ut när den är publicerad. Varje ny publicering har en senare filtid. */
async function publish(sha?: string) {
  const plan = randomUUID(), decision = randomUUID(), file = sha ?? await latest(), age = `${1000 - ++published} minutes`
  await seed(db, `
    insert into gridex_registry_import.xml_file_decisions(id,preview_id,actor_user_id,source_sha256,snapshot_sha256,plan_sha256,generated_at)
     values ('${decision}',gen_random_uuid(),'${admin}','${file}',repeat('a',64),repeat('a',64),now()-interval '${age}');
    insert into gridex_registry_import.publication_plans(id,decision_id,publication,publication_sha256)
     values ('${plan}','${decision}','{"version":1}',encode(sha256(convert_to('{"version": 1}','UTF8')),'hex'));
    insert into gridex_registry_import.electricity_sources(plan_id,file_time,installed_by) values ('${plan}',now()-interval '${age}','${admin}');`)
  return plan
}
async function load(nets: Net[], open = true) {
  const details = (type: string, n: Net) => `<EDIFACTDetails Type="${type}"><PartyId>${n.id}</PartyId><InterchangePartyId>${n.id}</InterchangePartyId>
    ${type === 'PRODAT' ? n.sub ? `<SubAddress>${n.sub}</SubAddress>` : '<SubAddress />' : ''}<CommunicationAddress Type="SMTP">${n.mail ?? `in${n.id}@nat.test`}</CommunicationAddress></EDIFACTDetails>`
  const xml = '<CompanyListMessage>' + nets.map(n => `<Market Code="EL" CountryCode="SE"><Company><Name>${n.name}</Name><Key Type="EdielId">${n.id}</Key>
    <Key Type="OrgNo">${org(n)}</Key><Role>${n.role ?? 'Netowner'}</Role>${n.prodat === false ? '' : details('PRODAT', n)}${details('UTILTS', n)}</Company></Market>`).join('') + '</CompanyListMessage>'
  const form = new FormData()
  form.set('actorImportFile', new File([xml], 'companies.xml', { type: 'application/xml' }))
  form.set('importMode', 'apply')
  form.set('confirmApply', 'IMPORTERA')
  await importPlatformActorsAction(form)
  await db.query(`insert into platform_actor_certificates(actor_id,ediel_id,purpose,status,fingerprint_sha256,valid_from,valid_to,raw_certificate_pem)
    select actor_id,identifier_value,'encryption','valid',repeat('c',64),now()-interval '1 day',now()+interval '1 day','syntetiskt prov'
    from platform_actor_identifiers i where identifier_type='EdielId' and identifier_value=any($1::text[])
     and not exists(select from platform_actor_certificates c where c.actor_id=i.actor_id)`, [nets.filter(n => n.cert !== false).map(n => n.id)])
  return open && !await one('select 1 from gridex_registry_import.xml_file_decisions where source_sha256=$1', [await latest()]) ? publish() : null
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
  // 680672 byter två av funktionerna. Kontrollfrågan för 680670 gäller därför före den.
  settled = await all(control('KONTROLL.sql'))
  await applyForwardMigration(db, RECHECK)
  await applyForwardMigration(db, COMPLETE)
  await applyForwardMigration(db, QUEUE)
  await applyForwardMigration(db, '20270120680700_grid_area_documents.sql')
  // Schemaexporten har bara ett tomt skal för den här kontrollen. Provet kör den riktiga.
  const guard = readFileSync('supabase/migrations/20260825112000_ops_precision_resolution_authority.sql', 'utf8')
    .match(/create or replace function private\.gridex_guard_site_resolution_materialization_v1\(\)[\s\S]*?\n\$\$;/i)
  await db.exec(guard![0])
  port.client = pgliteServiceClient(() => db)
  await db.exec(`insert into auth.users(id,email) values ('${admin}','admin@prov.test');
    insert into public.user_profiles(id,email,full_name,user_status) values ('${admin}','admin@prov.test','Prov','active');
    insert into public.admin_users(user_id,role,is_active) values ('${admin}','super_admin',true);`)
  await seed(db, `insert into public.companies(id,name,status,is_active) values ('${company}','Provbolag','active',true),('${other}','Annat bolag','active',true);
    insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_proc p on p.oid=t.tgfoid
     where p.oid='gridex_correction_process.capture_v1()'::regprocedure on conflict do nothing;
    insert into gridex_ediel_retention.process_class_catalog values ('correction_process_fact_body','facts','fixture') on conflict do nothing;`)
}, 240_000)
beforeEach(async () => {
  port.lookup.mockReset().mockImplementation(() => { throw Error('Inga externa uppslag i provet') })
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
  expect(await events('registry_duplicate_grid_owner_retired', old)).toMatchObject([{ actor_user_id: admin, company_id: null, metadata: { automatic: true, moved: { 'platform_grid_areas.grid_owner_id': { gemensam: [expect.any(String)] } } } }])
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
  const firstPlan = await load([net])
  const id = await registered(net)
  const first = await latest()
  await load([{ ...net, mail: 'ny@nat.test' }], false)
  const second = await latest()
  // Den senast inlästa filen är inte den som är publicerad. Då är det oklart vad som gäller och inget skrivs.
  expect(await settleRegistryGridOwners()).toMatchObject({ stopped: 'no_file' })
  expect(await owner(id)).toMatchObject({ communication_email: 'in23001@nat.test' })
  await publish(second)
  // Publiceringen stänger de gamla vägarna. Här läggs samma spår in.
  await seed(db, `insert into gridex_registry_import.previous_electricity_stops(prior_plan,route_id,actor_id,previous_sha256,incoming_sha256,old_wire,old_address,reason)
    select '${firstPlan}',r.id,r.actor_id,'${first}','${second}',gridex_certificate_trust.ca_route_digest_v1(r.party_id,r),r.communication_address,'changed_wire'
    from platform_actor_routes r where r.party_id='${net.id}' and r.communication_address='in23001@nat.test'`)
  expect(await settleRegistryGridOwners()).toMatchObject({ contacts: 1, verified: 1 })
  expect(await owner(id)).toMatchObject({ communication_email: 'ny@nat.test', supplier_switch_ready: true })
  // En äldre fil som läses in senare är fortfarande inte den publicerade.
  await load([{ ...net, mail: 'aldre@nat.test' }], false)
  expect(await settleRegistryGridOwners()).toMatchObject({ stopped: 'no_file' })
  expect(await owner(id)).toMatchObject({ communication_email: 'ny@nat.test' })
  await load([{ ...net, prodat: false }])
  expect(await settleRegistryGridOwners()).toMatchObject({ contacts: 0, stopped: 'idle' })
  expect(await owner(id)).toMatchObject({ communication_email: 'ny@nat.test', default_prodat_subaddress: 'SCH' })
  await seed(db, 'delete from gridex_registry_import.previous_electricity_stops')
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

/** En kund med anläggning, mätpunkt, ett öppet ärende och ett avslutat hos nätägaren. Anläggningens nätägare är låst till ett beslut. */
async function customer(by: string, grid: string, area: string, n: number) {
  const id = Object.fromEntries(['person', 'site', 'point', 'decision', 'open', 'done', 'change', 'oldChange', 'sent', 'snapshot', 'task'].map(k => [k, randomUUID()]))
  const facility = '73599900000' + String(n).padStart(7, '0')
  await seed(db, `
    insert into public.customers(id,company_id,status) values ('${id.person}','${by}','active');
    insert into public.customer_site_resolution(id,company_id,customer_id,customer_site_id,grid_owner_id,grid_area_code,resolution_status,result_snapshot)
     values ('${id.decision}','${by}','${id.person}','${id.site}','${grid}','${area}','facility_data_requested','{"gridOwnerId":"${grid}"}');
    insert into public.customer_sites(id,company_id,customer_id,site_name,grid_owner_id,grid_area_code,resolution_id,resolution_status,address_hash,street,postal_code,city,country)
     values ('${id.site}','${by}','${id.person}','Hem','${grid}','${area}','${id.decision}','facility_data_requested','hash','Provgatan 1','11122','Provstad','SE');
    insert into public.metering_points(id,metering_point_id,company_id,customer_id,site_id,grid_owner_id,status) values ('${id.point}','P${n}','${by}','${id.person}','${id.site}','${grid}','pending_validation');
    insert into public.grid_owner_information_requests(id,company_id,customer_id,customer_site_id,grid_owner_id,grid_area_code,request_type,channel,status,idempotency_key) values
     ('${id.open}','${by}','${id.person}','${id.site}','${grid}','${area}','facility_lookup','manual_email','waiting_response','a${id.open}'),
     ('${id.done}','${by}','${id.person}','${id.site}','${grid}','${area}','facility_lookup','manual_email','completed','b${id.done}');
    insert into public.supplier_switch_requests(id,company_id,customer_id,site_id,metering_point_id,grid_owner_id,request_type,status,incoming_supplier_name) values
     ('${id.change}','${by}','${id.person}','${id.site}','${id.point}','${grid}','switch','draft','Prov'), ('${id.oldChange}','${by}','${id.person}','${id.site}','${id.point}','${grid}','switch','completed','Prov');
    insert into public.outbound_requests(id,company_id,customer_id,site_id,grid_owner_id,request_type,channel_type,status,payload) values
     ('${id.sent}','${by}','${id.person}','${id.site}','${grid}','customer_masterdata','unresolved','queued','{"gridOwnerId":"${grid}"}');
    insert into public.customer_operation_request_snapshots(id,company_id,customer_id,customer_site_id,operation_id,site_address_hash,request_kind,grid_owner_id,snapshot)
     values ('${id.snapshot}','${by}','${id.person}','${id.site}',gen_random_uuid(),'hash','customer_data_request','${grid}','{"grid_owner_id":"${grid}"}');
    insert into public.customer_operation_tasks(id,company_id,customer_id,task_type,status,title,metadata)
     values ('${id.task}','${by}','${id.person}','grid_termination_notice','open','Anmäl','{"gridOwnerId":"${grid}"}')`)
  return { ...id, facility } as Record<string, string>
}
const holder = async (table: string, id: string) => (await one<{ grid_owner_id: string }>(`select grid_owner_id from ${table} where id=$1`, [id])).grid_owner_id
async function mapped(name: string, area: string) {
  const map = (await one<{ id: string }>('insert into platform_grid_owners(name) values ($1) returning id', [name])).id
  const id = await duplicate(name, { platform_grid_owner_id: map })
  await db.query('update platform_grid_owners set ops_grid_owner_id=$1 where id=$2', [id, map])
  await db.query(`insert into platform_grid_areas(grid_area_code,grid_owner_id,price_area) values ($1,$2,'SE3')`, [area, map])
  return id
}
const answer = (by: string, c: Record<string, string>) => port.client!.rpc('gridex_complete_facility_response', {
  p_company_id: by, p_request_id: c.open, p_source: 'prov', p_facility_id: c.facility, p_price_area_code: 'SE3' })

it('flyttar öppna ärenden i alla bolag så att nätägarens svar kan tas emot, och sparar vad som flyttades', async () => {
  const net = { id: '27001', name: 'Öppna elnät' }
  await load([net])
  const id = await registered(net), old = await mapped('Öppna elnät', 'OPN')
  const a = await customer(company, old, 'OPN', 1), b = await customer(other, old, 'OPN', 2)
  expect(await settleRegistryGridOwners()).toMatchObject({ retired: 1, verified: 1, held: 0 })
  for (const c of [a, b]) {
    for (const [table, row] of [['customer_sites', c.site], ['metering_points', c.point], ['grid_owner_information_requests', c.open], ['supplier_switch_requests', c.change],
      ['outbound_requests', c.sent], ['customer_operation_request_snapshots', c.snapshot]]) expect([table, await holder(table, row)]).toEqual([table, id])
    // Det avslutade och det gamla beslutet är historik.
    for (const [table, row] of [['grid_owner_information_requests', c.done], ['supplier_switch_requests', c.oldChange], ['customer_site_resolution', c.decision]])
      expect([table, await holder(table, row)]).toEqual([table, old])
    expect(await one('select payload from outbound_requests where id=$1', [c.sent])).toEqual({ payload: { gridOwnerId: id } })
    expect(await one('select snapshot from customer_operation_request_snapshots where id=$1', [c.snapshot])).toEqual({ snapshot: { grid_owner_id: id } })
    expect(await one('select metadata from customer_operation_tasks where id=$1', [c.task])).toEqual({ metadata: { gridOwnerId: id } })
  }
  const [trace] = await events('registry_duplicate_grid_owner_retired', old)
  const moved = (trace.metadata as { moved: Record<string, Record<string, unknown>> }).moved
  expect(trace.company_id).toBeNull()
  expect(moved['customer_sites.resolution_id']).toEqual({
    [company]: { [a.site]: { from: a.decision, to: expect.any(String) } }, [other]: { [b.site]: { from: b.decision, to: expect.any(String) } } })
  for (const [key, field] of [['metering_points.grid_owner_id', 'point'], ['grid_owner_information_requests.grid_owner_id', 'open'], ['supplier_switch_requests.grid_owner_id', 'change'],
    ['outbound_requests.grid_owner_id', 'sent'], ['customer_operation_request_snapshots.grid_owner_id', 'snapshot'], ['customer_operation_tasks.metadata', 'task']])
    expect([key, moved[key]]).toEqual([key, { [company]: [a[field]], [other]: [b[field]] }])
  // Listan över bolagens rader ligger bara i den interna historiken, inte på den delade posten.
  expect(JSON.stringify((await owner(old)).verification_metadata)).not.toContain(a.site)
  for (const [by, c] of [[company, a], [other, b]] as const) {
    const result = await answer(by, c)
    expect(result.error).toBeNull()
    expect(result.data).toMatchObject({ ok: true })
  }
}, 60_000)

it('låter dubbletten vänta när ett öppet ärende är bundet till ett skickat mejl, och tar den när ärendet är klart', async () => {
  const net = { id: '28001', name: 'Bundna elnät' }
  await load([net])
  const id = await registered(net), old = await mapped('Bundna elnät', 'BND')
  const c = await customer(company, old, 'BND', 3)
  await seed(db, `insert into public.manual_email_outbox(company_id,request_id,to_email,subject,status,idempotency_key)
    values ('${company}','${c.open}','natagare@prov.test','Prov','sent','manual-facility-request:${company}:${c.site}:${old}:hash:facility_lookup:${c.open}')`)
  const before = await owner(old)
  expect(await settleRegistryGridOwners()).toMatchObject({ retired: 0, verified: 0, held: 1, stopped: 'done' })
  expect(await owner(old)).toEqual(before)
  expect([await holder('customer_sites', c.site), await holder('metering_points', c.point), await holder('supplier_switch_requests', c.change)]).toEqual([old, old, old])
  expect(await owner(id)).toMatchObject({ verification_metadata: { registry_settlement: { reason: 'open_case', waitingFor: 'open_case:manual_email_outbox', waiting: [old] } } })
  expect(await settleRegistryGridOwners()).toMatchObject({ held: 0, stopped: 'idle' })
  // Svaret kan fortfarande tas emot under tiden.
  expect((await answer(company, c)).data).toMatchObject({ ok: true })
  await db.query(`update grid_owners set verification_metadata=jsonb_set(verification_metadata,'{registry_settlement,retryAt}',to_jsonb(now()-interval '1 minute')) where id=$1`, [id])
  expect(await settleRegistryGridOwners()).toMatchObject({ retired: 1, verified: 1, held: 0 })
  expect(await holder('customer_sites', c.site)).toBe(id)
}, 60_000)

it('ändrar inget utan en publicerad fil', async () => {
  const net = { id: '29001', name: 'Opublicerat elnät' }
  await load([net], false)
  const id = await registered(net, { mail: 'gammal@tidigare.test' }), old = await duplicate('Opublicerat elnät')
  await db.exec('begin')
  try {
    await db.exec(`set local session_replication_role=replica; delete from gridex_registry_import.electricity_sources; set local session_replication_role=origin`)
    expect(await settleRegistryGridOwners()).toEqual({ retired: 0, contacts: 0, verified: 0, held: 0, stopped: 'no_file' })
  } finally { await db.exec('rollback') }
  // Inte heller när en annan fil är den publicerade.
  expect(await settleRegistryGridOwners()).toMatchObject({ stopped: 'no_file' })
  expect(await owner(id)).toMatchObject({ communication_email: 'gammal@tidigare.test' })
  expect(await owner(old)).toMatchObject({ is_active: true })
  await publish()
  expect(await settleRegistryGridOwners()).toMatchObject({ retired: 1, contacts: 1, verified: 1 })
}, 60_000)

it('tar två nätägare per anrop och räknar inte om listan förrän något har ändrats', async () => {
  const nets = ['30001', '30002', '30003'].map((id, i) => ({ id, name: `Turordning ${'ABC'[i]} nät` }))
  await load(nets)
  const ids: string[] = []
  for (const net of nets) ids.push(await registered(net, { mail: 'gammal@tidigare.test' }))
  const call = async () => (await port.client!.rpc('ediel_settle_registry_grid_owners_v1', { p_person: null })).data
  const check = () => one('select checked_at,look_again_at>now() as later from gridex_registry_import.owner_settlement_checks')
  expect(await call()).toMatchObject({ status: 'done', contacts: 2, more: true })
  expect(await call()).toMatchObject({ status: 'done', contacts: 1, more: false })
  expect(await call()).toEqual({ status: 'idle' })
  const first = await check()
  expect(first).toMatchObject({ later: true })
  expect(await call()).toEqual({ status: 'idle' })
  expect(await check()).toEqual(first)
  await db.query(`update grid_owners set communication_email='andrad@tidigare.test' where id=$1`, [ids[0]])
  expect(await call()).toMatchObject({ status: 'done', contacts: 1 })
  expect(await owner(ids[0])).toMatchObject({ communication_email: 'in30001@nat.test' })
}, 60_000)

it('kräver tjänsterollen och en aktiv plattformsadministratör', async () => {
  const may = await one(`select has_function_privilege('anon',f,'EXECUTE') a,has_function_privilege('authenticated',f,'EXECUTE') b,has_function_privilege('service_role',f,'EXECUTE') c
    from (values('public.ediel_settle_registry_grid_owners_v1(uuid)')) v(f)`)
  expect(may).toEqual({ a: false, b: false, c: true })
  expect(settled).toHaveLength(21)
  expect(settled.filter(row => row.resultat !== 'ok').map(row => row.villkor)).toEqual(isCaptured(COMPLETE)
    ? ['gridex_registry_import.registry_owner_inputs_v1()', 'gridex_registry_import.registry_owner_work_v1(text)',
      ...(isCaptured(QUEUE) ? ['public.ediel_settle_registry_grid_owners_v1(uuid)'] : [])] : [])
  const checks = await all(control('KONTROLL-680672.sql'))
  expect(checks).toHaveLength(34)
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

const receipt = (rows: Record<string, string>) => db.query(`insert into audit_logs(company_id,actor_user_id,entity_type,entity_id,action,metadata,created_at)
  select null,$1,'platform_actor_import_run',ui_run_id::text,'imported_grid_owners_verified',jsonb_build_object('sourceSha256',source_sha256,'decisions',$2::jsonb),clock_timestamp()
  from gridex_registry_import.batches order by created_at desc limit 1`, [admin, JSON.stringify(Object.entries(rows).map(([edielId, reason]) => ({ edielId, reason })))])
const actorOf = async (id: string) => (await one<{ actor_id: string }>(`select actor_id from platform_actor_identifiers where identifier_type='EdielId' and identifier_value=$1`, [id])).actor_id
const certificate = async (id: string, extra: { status?: string; to?: string; pem?: string | null; print?: string } = {}) => db.query(`insert into platform_actor_certificates(actor_id,ediel_id,purpose,status,fingerprint_sha256,valid_from,valid_to,raw_certificate_pem)
  values ($1,$2,'encryption',$3,$4,now()-interval '2 days',now()+$5::interval,$6)`,
[await actorOf(id), id, extra.status ?? 'valid', extra.print ?? 'd'.repeat(64), extra.to ?? '1 day', extra.pem === undefined ? 'syntetiskt prov' : extra.pem])
const shared = (id: string) => one<Record<string, unknown> & { id: string }>('select * from grid_owners where company_id is null and ediel_id=$1', [id])
/** De gamla granskningarna som de ser ut i driften. */
async function reviews(id: string, grid: string) {
  const actor = await actorOf(id)
  for (const type of ['missing_prodat_route', 'needs_route']) await db.query(`insert into grid_owner_verification_reviews(grid_owner_id,platform_market_actor_id,issue_type,severity,metadata,created_at)
    values ($1,$2,$3,'blocking','{"verification_reasons":["missing_prodat_route"]}',now()-interval '200 days')`, [grid, actor, type])
  await db.query(`insert into platform_actor_import_issues(actor_id,issue_type,severity,created_at) values ($1,'manual_route_review','blocking',now()-interval '200 days')`, [actor])
}
const open = async (id: string) => (await one<{ n: number }>(`select (select count(*) from grid_owner_verification_reviews where platform_market_actor_id=$1 and status='open')::int
  +(select count(*) from platform_actor_import_issues where actor_id=$1 and status='open')::int n`, [await actorOf(id)])).n
const NOTHING = { switching: 0, metering: 0, held: 0, stopped: 'idle' }

it('prövar en nätägare igen direkt när ett giltigt certifikat har kommit, även utan tidigare registerpost', async () => {
  const fresh = { id: '53101', name: 'Certifikat ett nät', sub: 'SCH', cert: false }, old = { id: '53201', name: 'Certifikat två nät', cert: false }, none = { id: '53301', name: 'Certifikat tre nät', cert: false }
  await load([fresh, old, none])
  const id = await registered(old)
  await receipt({ 53101: 'certificate', 53201: 'certificate', 53301: 'certificate' })
  expect(await recheckRegistryGridOwners()).toEqual(NOTHING)
  // Ett certifikat som saknar innehåll, är spärrat eller har gått ut räknas inte.
  await certificate('53301', { status: 'missing', pem: null })
  await certificate('53301', { status: 'invalid', print: '1'.repeat(64) })
  await certificate('53301', { to: '-1 hour', print: '2'.repeat(64) })
  expect(await recheckRegistryGridOwners()).toEqual(NOTHING)
  await certificate('53101')
  await certificate('53201')
  expect(await recheckRegistryGridOwners()).toEqual({ switching: 2, metering: 0, held: 0, stopped: 'done' })
  const made = await shared('53101')
  expect(made).toMatchObject({ supplier_switch_ready: true, utilts_ready_for_metering_flow: true, company_id: null })
  expect(await intake(made.id)).toHaveLength(1)
  expect(await intake(id)).toHaveLength(1)
  expect(await shared('53301')).toBeUndefined()
  expect(await events('registry_grid_owner_certificate_rechecked', made.id)).toMatchObject([{ company_id: null, actor_user_id: admin, metadata: { automatic: true, edielId: '53101', basis: 'd'.repeat(64) } }])
  expect(await all('select id from platform_actor_routes where auto_send_allowed')).toEqual([])
  expect(await recheckRegistryGridOwners()).toEqual(NOTHING)
}, 60_000)

it('försöker inte i onödan när annat än certifikatet hindrar, men direkt med ett nytt certifikat', async () => {
  const net = { id: '53401', name: 'Hindrat elnät' }
  await load([net])
  const id = await registered(net)
  await db.query(`insert into grid_owner_verification_reviews(grid_owner_id,issue_type,severity) values ($1,'manual_hold','blocking')`, [id])
  await receipt({ 53401: 'certificate' })
  expect(await recheckRegistryGridOwners()).toMatchObject({ switching: 0, held: 1 })
  expect(await recheckRegistryGridOwners()).toEqual(NOTHING)
  expect(await shared('53401')).toMatchObject({ supplier_switch_ready: false })
  await db.query(`update grid_owner_verification_reviews set status='resolved' where grid_owner_id=$1`, [id])
  await certificate('53401', { print: 'e'.repeat(64), to: '9 days' })
  expect(await recheckRegistryGridOwners()).toMatchObject({ switching: 1, held: 0 })
}, 60_000)

it('öppnar en nätägare med bara UTILTS för mätvärden, säger det i kundintaget och följer en senare PRODAT-väg', async () => {
  const net = { id: '44301', name: 'Industri elnät', prodat: false, cert: false }
  await load([net, { id: '44302', name: 'Vanligt elnät' }])
  const id = await registered(net), usual = await registered({ id: '44302', name: 'Vanligt elnät' })
  await db.query(`insert into platform_actor_roles(actor_id,actor_role,created_at,updated_at) values ($1,'other',now()-interval '1 day',now()-interval '1 day')`, [await actorOf('44301')])
  await reviews('44301', id)
  await receipt({ 44301: 'manual_review' })
  const rows = await all('select * from grid_owner_verification_reviews where grid_owner_id=$1', [id])
  expect(await intake(id)).toEqual([])
  expect(await recheckRegistryGridOwners()).toEqual({ switching: 0, metering: 1, held: 0, stopped: 'done' })
  expect(await shared('44301')).toMatchObject({ id, utilts_ready_for_metering_flow: true, supplier_switch_ready: false, prodat_ready_for_customer_flow: false, verified_for_customer_flow: false })
  const closed = await all('select status,resolved_at,metadata from grid_owner_verification_reviews where grid_owner_id=$1', [id])
  expect(closed).toHaveLength(2)
  for (const row of closed) expect(row).toMatchObject({ status: 'resolved', resolved_at: expect.anything(), metadata: { verification_reasons: ['missing_prodat_route'], resolved_by_registry: { source: await latest(), reason: 'utilts_only' } } })
  expect(await all('select status from platform_actor_import_issues where actor_id=$1', [await actorOf('44301')])).toEqual([{ status: 'resolved' }])
  const [trace] = await events('registry_grid_owner_opened_for_metering', id)
  expect(trace).toMatchObject({ company_id: null, old_values: { openImportIssues: [expect.any(String)] }, new_values: { supplierSwitch: false } })
  expect((trace.old_values as { openReviews: string[] }).openReviews.toSorted()).toEqual(rows.map(row => row.id).toSorted())
  expect(await recheckRegistryGridOwners()).toEqual(NOTHING)

  // Kundintaget säger det för båda bolagen. En nätägare som tar emot byten har bara sitt namn.
  expect((await port.client!.rpc('ediel_verify_registry_grid_owner_v1', { p_actor_user_id: admin, p_actor_id: await actorOf('44302') })).error).toBeNull()
  const text = 'Industri elnät – Nätägaren tar inte emot leverantörsbyten elektroniskt enligt registret.'
  for (const by of [company, other]) {
    const list = await listIntakeGridOwners(by, admin)
    expect(list.find(row => row.id === id)).toEqual({ id, name: text })
    expect(list.find(row => row.id === usual)).toEqual({ id: usual, name: 'Vanligt elnät' })
  }

  // En senare fil med PRODAT går den vanliga vägen: först certifikat, sedan öppet för byten.
  await load([{ ...net, prodat: true, sub: 'SCH' }])
  await receipt({ 44301: 'certificate' })
  expect(await recheckRegistryGridOwners()).toEqual(NOTHING)
  expect((await listIntakeGridOwners(company, admin)).find(row => row.id === id)).toBeUndefined()
  await certificate('44301')
  await settleRegistryGridOwners()
  await recheckRegistryGridOwners()
  expect(await shared('44301')).toMatchObject({ id, supplier_switch_ready: true })
  expect((await listIntakeGridOwners(company, admin)).find(row => row.id === id)).toEqual({ id, name: 'Industri elnät' })
}, 60_000)

it('lämnar andra granskningar, fler roller och filer utan väg eller med PRODAT orörda', async () => {
  const bare = ['16406', '10001', '44401', '44402', '44403'].map((id, i) => ({ id, name: `Orört ${'ABCDE'[i]} elnät`, prodat: false, cert: false })), full = { id: '44404', name: 'Orört F elnät' }
  await load([...bare, full])
  for (const n of [...bare, full]) await reviews(n.id, await registered(n))
  // 16406: ingen väg i filen. 10001: fler roller i filen. 44401: en människas spärr. 44402: nyare roll. 44403: granskning med annat skäl.
  const change = async (id: string, sql: string) => seed(db, `update gridex_registry_import.market_records set record=${sql},record_sha256=encode(sha256(convert_to((${sql})::text,'UTF8')),'hex') where actor_id='${await actorOf(id)}'`)
  await change('16406', `jsonb_set(record,'{routes}','[]')`)
  await change('10001', `jsonb_set(record,'{roles}','["grid_owner","electricity_supplier"]')`)
  await db.query(`insert into grid_owner_verification_reviews(platform_market_actor_id,issue_type,severity) values ($1,'manual_hold','blocking')`, [await actorOf('44401')])
  await db.query(`update grid_owner_verification_reviews set metadata='{"verification_reasons":["missing_prodat_route","identity"]}' where platform_market_actor_id=$1`, [await actorOf('44403')])
  await receipt(Object.fromEntries([...bare, full].map(n => [n.id, 'manual_review'])))
  await db.query(`insert into platform_actor_roles(actor_id,actor_role,created_at,updated_at) values ($1,'other',clock_timestamp()+interval '1 second',clock_timestamp()+interval '1 second')`, [await actorOf('44402')])
  const state = async () => [await all('select * from grid_owners order by id'), await all('select * from grid_owner_verification_reviews order by id'), await all('select * from platform_actor_import_issues order by id')]
  const before = await state()
  expect(await recheckRegistryGridOwners()).toEqual({ switching: 0, metering: 0, held: 2, stopped: 'done' })
  // De två som prövades stoppades av den andra granskningen. Även stängningen är återställd.
  expect(await state()).toEqual(before)
  expect(await all('select i.identifier_value id,k.reason from gridex_registry_import.owner_rechecks k join platform_actor_identifiers i on i.actor_id=k.actor_id where i.identifier_type=$1 and i.identifier_value=any($2) order by 1', ['EdielId', bare.map(n => n.id)]))
    .toEqual(['44401', '44403'].map(id => ({ id, reason: 'ediel_registry_grid_owner_manual_review' })))
  expect(await open('44401')).toBe(4)
  expect(await recheckRegistryGridOwners()).toEqual(NOTHING)
}, 60_000)

it('den nya prövningen kräver tjänsterollen, en aktiv administratör och den publicerade filen', async () => {
  expect(await one(`select has_function_privilege('anon',f,'EXECUTE') a,has_function_privilege('authenticated',f,'EXECUTE') b,has_function_privilege('service_role',f,'EXECUTE') c
    from (values('public.ediel_recheck_registry_grid_owners_v1(uuid)')) v(f)`)).toEqual({ a: false, b: false, c: true })
  const checks = await all(control('KONTROLL-680682.sql'))
  expect(checks).toHaveLength(14)
  expect(checks.filter(row => row.resultat !== 'ok')).toEqual([])
  await expect(recheckRegistryGridOwners(other)).rejects.toThrow()
  const net = { id: '53501', name: 'Väntande elnät' }
  await load([net], false)
  await receipt({ 53501: 'certificate' })
  expect(await recheckRegistryGridOwners()).toMatchObject({ stopped: 'no_file' })
  await publish()
  await db.query('update admin_users set is_active=false where user_id=$1', [admin])
  try { expect(await recheckRegistryGridOwners()).toMatchObject({ switching: 0, stopped: 'no_reviewer' }) }
  finally { await db.query('update admin_users set is_active=true where user_id=$1', [admin]) }
  expect(await recheckRegistryGridOwners()).toMatchObject({ switching: 1 })
}, 60_000)

/** Katalogens svar för en adress, som den vanliga sökningen lämnar det. */
const directory = (print = 'f'.repeat(64)) => async ({ smtpEmail }: { smtpEmail: string }) => ({
  lookupEmail: smtpEmail, ldapUrl: 'ldap://prov.test', fetchedFromLdap: true, throttled: false, diagnostics: {}, certificatesFound: 1,
  certificates: [{ certificateId: null, fingerprintSha256: print, pem: 'syntetiskt prov', subject: 'prov', issuer: 'prov', serialNumber: '1', status: 'valid',
    validFrom: new Date(Date.now() - 86_400_000).toISOString(), validTo: new Date(Date.now() + 300 * 86_400_000).toISOString() }],
})
const candidates = async () => ((await port.client!.rpc('ediel_registry_certificate_candidates_v1', {})).data as { ediel_id: string }[]).map(row => row.ediel_id)
const foundAt = (id: string, mail: string) => db.query(`update platform_actor_certificates set metadata=jsonb_build_object('lookupEmail',$2::text) where ediel_id=$1`, [id, mail])

it('söker certifikatet för nya nätägare på en adress där andra redan har ett giltigt, och verifierar dem i samma körning', async () => {
  const mail = 'gemensam@nat.test', rest = { mail, sub: 'SCH' }
  const nets = [{ id: '54101', name: 'Delad ett nät', ...rest }, { id: '54102', name: 'Delad två nät', ...rest },
    { id: '54103', name: 'Delad tre nät', ...rest, cert: false }, { id: '54104', name: 'Delad fyra nät', ...rest, cert: false }]
  await load(nets)
  await foundAt('54101', mail); await foundAt('54102', mail)
  await receipt({ 54103: 'certificate', 54104: 'certificate' })
  expect(await candidates()).toEqual(['54103', '54104'])
  port.lookup.mockImplementation(directory('c'.repeat(64)))
  // Den som publicerar väntar inte på katalogen.
  expect(await recheckRegistryGridOwners(admin)).toEqual(NOTHING)
  expect(port.lookup).not.toHaveBeenCalled()
  expect(await recheckRegistryGridOwners()).toEqual({ switching: 2, metering: 0, held: 0, stopped: 'done' })
  for (const id of ['54103', '54104']) {
    const made = await shared(id)
    expect(made).toMatchObject({ supplier_switch_ready: true, company_id: null })
    expect(await intake(made.id)).toHaveLength(1)
    expect(await all(`select status,triggered_by from ediel_certificate_refresh_jobs where platform_market_actor_id=$1`, [await actorOf(id)])).toEqual([{ status: 'completed', triggered_by: 'certificate_refresh' }])
  }
  // Ingen sändrätt och ingen bolagsväg.
  expect(await all('select id from platform_actor_routes where auto_send_allowed')).toEqual([])
  expect(await all('select id from ediel_route_profiles')).toEqual([])
  port.lookup.mockClear()
  expect(await recheckRegistryGridOwners()).toEqual(NOTHING)
  expect(port.lookup).not.toHaveBeenCalled()
}, 60_000)

it('söker inte vid flera giltiga, spärrat certifikat, fel adress eller en färsk sökning, men alltid när nätägaren är ensam om adressen', async () => {
  const mail = 'provad@nat.test', rest = { mail, sub: 'SCH' }
  await load([{ id: '54201', name: 'Prövad ett nät', ...rest }, { id: '54202', name: 'Prövad två nät', ...rest }, { id: '54203', name: 'Prövad tre nät', ...rest, cert: false },
    { id: '54204', name: 'Prövad fyra nät', mail, sub: 'ANNAN', cert: false }])
  // Ensam om adress och underadress: söks direkt. Den raden tas sedan bort ur provet med en färsk sökning.
  expect(await candidates()).toEqual(['54204'])
  await db.query(`insert into ediel_certificate_refresh_jobs(platform_market_actor_id,triggered_by,status) values ($1,'certificate_refresh','not_found')`, [await actorOf('54204')])
  // Utan uppgift om adressen, och med en annan adress, räknas certifikatet inte.
  expect(await candidates()).toEqual([])
  await foundAt('54201', 'annan@nat.test')
  expect(await candidates()).toEqual([])
  await foundAt('54201', mail)
  expect(await candidates()).toEqual(['54203'])
  await db.query(`update platform_actor_certificates set fingerprint_sha256=repeat('9',64) where ediel_id='54202'`)
  expect(await candidates()).toEqual([])
  await db.query(`update platform_actor_certificates set fingerprint_sha256=repeat('c',64) where ediel_id='54202'`)
  await seed(db, `insert into gridex_certificate_trust.recipient_revocations(company_id,fingerprint_sha256) values ('${company}',repeat('c',64))`)
  expect(await candidates()).toEqual([])
  await seed(db, 'delete from gridex_certificate_trust.recipient_revocations')
  await db.query(`update platform_actor_certificates set status='invalid' where ediel_id='54202'`)
  expect(await candidates()).toEqual([])
  await db.query(`update platform_actor_certificates set status='valid' where ediel_id='54202'`)
  expect(await candidates()).toEqual(['54203'])

  // Ett fel i katalogen stoppar inget annat och prövas igen efter en timme.
  await recheckRegistryGridOwners()
  expect(port.lookup).toHaveBeenCalled()
  expect(await candidates()).toEqual([])
  await db.query(`update ediel_certificate_refresh_jobs set created_at=now()-interval '61 minutes' where platform_market_actor_id=$1`, [await actorOf('54203')])
  expect(await candidates()).toEqual(['54203'])
  expect(await one(`select has_function_privilege('anon',f,'EXECUTE') a,has_function_privilege('authenticated',f,'EXECUTE') b from (values('public.ediel_registry_certificate_candidates_v1()')) v(f)`)).toEqual({ a: false, b: false })
}, 60_000)

it('känner igen dubbletten när bolagsform, och-tecken, förkortning eller radslut skiljer, men aldrig två möjliga', async () => {
  const nets = [{ id: '28101', name: 'Norra Kraft, ek för' }, { id: '28102', name: 'Södra Energi och Vatten AB' }, { id: '28103', name: 'Östra Sockens Förening, ÖSF' }, { id: '28104', name: 'Västra Elnät AB' },
    { id: '28105', name: 'Tvetydig Kraft AB' }, { id: '28106', name: 'Tvetydig Kraft ek för' }]
  await load(nets)
  for (const n of nets) await registered(n)
  const same = [await duplicate('Norra Kraft ekonomisk förening'), await duplicate('Södra Energi & Vatten'), await duplicate('Östra Sockens Förening'), await duplicate('Västra Elnät AB\r\n')]
  const kept = [await duplicate('Tvetydig Kraft'), await duplicate('Norra Kraftnät')]
  expect(await settleRegistryGridOwners()).toMatchObject({ retired: 4, stopped: 'done' })
  for (const [i, id] of same.entries()) expect(await owner(id)).toMatchObject({ is_active: false, verification_metadata: { replaced_by_registry: { edielId: nets[i].id } } })
  for (const id of kept) expect(await owner(id)).toMatchObject({ is_active: true, lifecycle_status: 'active' })
  // När ägaren har bekräftat vem raden är räcker registrets organisationsnummer.
  await db.query(`update grid_owners set org_number=$2 where id=$1`, [kept[1], org(nets[0])])
  expect(await settleRegistryGridOwners()).toMatchObject({ retired: 1 })
}, 60_000)

/** Ett nätområde och dess ägare på kartan, kopplade som i driften. */
async function area(code: string | string[], name: string, grid: string | null) {
  const map = (await one<{ id: string }>('insert into platform_grid_owners(name,ops_grid_owner_id) values ($1,$2) returning id', [name, grid])).id
  if (grid) await db.query('update grid_owners set platform_grid_owner_id=$1 where id=$2', [map, grid])
  for (const c of [code].flat()) await db.query(`insert into platform_grid_areas(grid_area_code,grid_owner_id) values ($1,$2)`, [c, map])
  return map
}
const leads = async (code: string) => (await one<{ ediel_id: string | null }>(`select g.ediel_id from platform_grid_areas a join platform_grid_owners p on p.id=a.grid_owner_id left join grid_owners g on g.id=p.ops_grid_owner_id where a.grid_area_code=$1`, [code])).ediel_id

it('flyttar nätområden enligt den granskade listan, pensionerar tomma och uppgångna ägare och behåller elhandlaren', async () => {
  await db.exec('delete from platform_grid_areas')
  const nets = [{ id: '20400', name: 'Gävle Energi Elnät AB' }, { id: '21700', name: 'Hjo Elnät AB' }, { id: '45500', name: 'Östra Kinds Elnät AB' }, { id: '36900', name: 'Varbergsortens Elnät AB' }]
  // Elhandlaren finns i filen men inte som nätägare. Almnäs fanns bara i en äldre fil.
  await load([...nets, { id: '16800', name: 'Almnäs Elnät AB' }, { id: '45510', name: 'Östra Kinds Elkraft' }])
  const old = { almnas: await registered({ id: '16800', name: 'Almnäs Elnät AB' }), seller: await registered({ id: '45510', name: 'Östra Kinds Elkraft' }) }
  await load([...nets, { id: '45510', name: 'Östra Kinds Elkraft', role: 'PowerSupplier', prodat: false }])
  const ids = Object.fromEntries(await Promise.all(nets.map(async n => [n.id, await registered(n)])))
  for (const n of nets) await area(n.id === '36900' ? 'VBS' : [], n.name, ids[n.id])
  const hofors = await duplicate('Hofors Elverk AB'), named = await duplicate('Varbergsortens Elkraft ek för'), renamed = await duplicate('Ett helt nytt namn'), waiting = await duplicate('Affärsverken Elnät AB')
  await area(['HOF', 'TOR'], 'Hofors Elverk AB', hofors)
  await area('VBN', 'Varbergsortens Elkraft ek för', named)
  await area('AMS', 'Almnäs Elnät AB', old.almnas)
  await area('DAP', 'Östra Kinds Elkraft', old.seller)
  await area('SOT', 'Ett helt nytt namn', renamed)   // fel namn mot listan
  await area('KKA', 'Affärsverken Elnät AB', waiting) // målet finns inte i filen
  await db.query(`insert into communication_routes(company_id,grid_owner_id,route_name,route_type,route_scope,target_system,is_active) values ($1,$2,'Gammal väg','ediel_partner','meter_values','production_ediel',true)`, [company, old.almnas])
  const seller = await owner(old.seller)
  expect((await gridAreasWithoutOwner())?.map(row => row.area)).toEqual(['AMS', 'DAP', 'HOF', 'KKA', 'SOT', 'TOR', 'VBN'])

  expect(await settleRegistryGridAreas()).toEqual({ status: 'done', moved: 5 })
  expect(await Promise.all(['HOF', 'TOR', 'VBN', 'VBS', 'AMS', 'DAP', 'SOT', 'KKA'].map(leads))).toEqual(['20400', '20400', '36900', '36900', '21700', '45500', null, null])
  const log = await all(`select old_values,metadata from audit_logs where action='registry_grid_area_moved' and metadata->>'areaCode' in ('HOF','AMS') order by metadata->>'areaCode'`)
  expect(log).toMatchObject([{ old_values: { edielId: '16800' }, metadata: { reason: expect.stringContaining('Hjo kommunfullmäktige'), automatic: true } }, { old_values: { mapOwnerName: 'Hofors Elverk AB' }, metadata: { reason: expect.stringContaining('gavleenergi.se/hofors') } }])
  expect(await settleRegistryGridAreas()).toEqual({ status: 'idle' })

  // Raderna utan kopplingar pensioneras. Almnäs väntar så länge ett bolag har en öppen väg dit.
  expect(await settleRegistryGridOwners()).toMatchObject({ retired: 2 })
  expect(await owner(hofors)).toMatchObject({ is_active: false, lifecycle_status: 'deprecated', verification_metadata: { replaced_by_registry: { edielId: '20400' } } })
  expect(await owner(named)).toMatchObject({ is_active: false, verification_metadata: { replaced_by_registry: { edielId: '36900' } } })
  expect(await owner(old.almnas)).toMatchObject({ is_active: true })
  expect(await owner(ids['21700'])).toMatchObject({ verification_metadata: { registry_settlement: { reason: 'open_case', waitingFor: 'open_case:communication_routes' } } })
  await db.query('update communication_routes set is_active=false where grid_owner_id=$1', [old.almnas])
  await db.query(`update grid_owners set verification_metadata=jsonb_set(verification_metadata,'{registry_settlement,retryAt}',to_jsonb(now()-interval '1 minute')) where id=$1`, [ids['21700']])
  expect(await settleRegistryGridOwners()).toMatchObject({ retired: 1, held: 0 })
  expect(await owner(old.almnas)).toMatchObject({ ediel_id: '16800', is_active: false, verification_metadata: { replaced_by_registry: { edielId: '21700' } } })
  expect(await owner(old.seller)).toEqual(seller)
  for (const id of [renamed, waiting]) expect(await owner(id)).toMatchObject({ is_active: true })
  expect(await settleRegistryGridOwners()).toMatchObject({ retired: 0, stopped: 'idle' })

  const html = renderToStaticMarkup(await MissingGridAreasPanel())
  for (const text of ['Nätområde utan nätägare', 'KKA', 'Affärsverken Elnät AB', 'SOT']) expect(html).toContain(text)
  expect(html).not.toContain('HOF')
  await db.exec(`delete from platform_grid_areas where grid_area_code in ('KKA','SOT')`)
  expect(renderToStaticMarkup(await MissingGridAreasPanel())).toContain('Alla nätområden har en nätägare')
  // En efterföljande områdesfil får varken rulla tillbaka HOF eller byta ägare utanför listan.
  await db.query(`insert into platform_grid_areas(grid_area_code,grid_owner_id)
    select 'XZ9',grid_owner_id from platform_grid_areas where grid_area_code='HOF'`)
  expect(await one("select 1 from gridex_registry_import.reviewed_grid_areas where area_code='XZ9'")).toBeUndefined()
  const rows = [
    { code: 'HOF', owner: 'Hofors Elverk AB', area: 'Hofors', zone: 'SE3' },
    { code: 'XZ9', owner: 'Hjo Elnät AB', area: 'Annat område', zone: 'SE4' },
    { code: 'TOR', owner: 'Okänd provägare', area: 'Torsåker', zone: 'SE2' },
    { code: 'AMS', owner: 'Hjo Elnät AB', area: 'Almnäs', zone: 'SE3' },
  ]
  const upload = () => db.transaction(async tx => {
    await tx.exec(`set local role service_role; set local request.jwt.claims='{"role":"service_role"}'`)
    return (await tx.query<{ receipt: unknown[] }>(`select public.gridex_import_grid_area_document_v1($1,'2025-11-02T00:00:00Z',$2) receipt`,
      [admin, JSON.stringify(rows)])).rows[0].receipt
  })
  const before = await all('select grid_area_code,grid_owner_id from platform_grid_areas order by grid_area_code')
  const result = await upload()
  expect(await all('select grid_area_code,grid_owner_id from platform_grid_areas order by grid_area_code')).toEqual(before)
  for (const [index, row] of rows.entries()) {
    const current = index === 3 ? 'Hjo Elnät AB' : 'Gävle Energi Elnät AB'
    expect(result[index]).toMatchObject({ ok: true, gridAreaCode: row.code, ownerMismatch: index !== 3, registryOwnerName: current })
    expect(await one('select grid_area_name,price_area,grid_owner_name from platform_grid_areas where grid_area_code=$1', [row.code]))
      .toEqual({ grid_area_name: row.area, price_area: row.zone, grid_owner_name: current })
  }
  expect(await one("select 1 from platform_grid_owners where name='Okänd provägare'")).toBeUndefined()
  expect(await upload()).toEqual(result)
  // Även den gemensamma radfunktionen bakom kartimporten ska behålla sitt ägar-id.
  await db.query("select public.gridex_import_grid_area_master_row('Hjo Elnät AB','Område X','XZ9','SE2','svk_arcgis')")
  expect(await leads('XZ9')).toBe('20400')
  expect(await one("select price_area from platform_grid_areas where grid_area_code='XZ9'")).toEqual({ price_area: 'SE2' })
  expect(await settleRegistryGridAreas()).toEqual({ status: 'idle' })
  expect(await Promise.all(['HOF', 'XZ9', 'TOR', 'AMS'].map(leads))).toEqual(['20400', '20400', '20400', '21700'])

}, 60_000)

it('flytten av nätområden kräver tjänsterollen, en aktiv administratör och den publicerade filen', async () => {
  await expect(settleRegistryGridAreas(other)).rejects.toThrow()
  for (const f of ['public.ediel_settle_registry_grid_areas_v1(uuid)', 'public.ediel_grid_areas_without_owner_v1()'])
    expect(await one(`select has_function_privilege('anon',$1,'EXECUTE') a,has_function_privilege('authenticated',$1,'EXECUTE') b,has_function_privilege('service_role',$1,'EXECUTE') c`, [f])).toEqual({ a: false, b: false, c: true })
  await db.exec('delete from platform_grid_areas')
  const net = { id: '33500', name: 'Sollentuna Elnät AB' }
  await load([net], false)
  const grid = await registered(net)
  await area([], net.name, grid)
  await area('SOT', 'Sollentuna Energi AB', await duplicate('Sollentuna Energi AB'))
  expect(await settleRegistryGridAreas()).toEqual({ status: 'idle' })
  expect(await gridAreasWithoutOwner()).toBeNull()
  await publish()
  await db.query('update admin_users set is_active=false where user_id=$1', [admin])
  try { expect(await settleRegistryGridAreas()).toEqual({ status: 'no_reviewer' }) }
  finally { await db.query('update admin_users set is_active=true where user_id=$1', [admin]) }
  expect(await leads('SOT')).toBeNull()
  // Det ordinarie jobbet flyttar området.
  await recheckRegistryGridOwners()
  expect(await leads('SOT')).toBe('33500')
}, 60_000)
