// Syntetiska nätägare och uppdragsbolag på hela schemat. Bara katalogen och certifikatens
// kryptografiska kontroll är ersatta i transporten. Inga uppgifter går ut.
import { renderToStaticMarkup } from 'react-dom/server'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { AGENT_CLIENTS, BUILD, FINGERPRINT, PACK, createProductionActivationDatabase, prepareAgentClients } from './helpers/productionActivationDatabase'
import { APPROVER, GRIDEX, SHARED_ADDRESS, approveFully, seed, uid } from './helpers/newBusinessGateDatabase'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import { applyForwardMigration } from './helpers/forwardMigration'
import { applyActorTestMigrations } from './helpers/pendingMigrations'
import { differsFromFormer, installFormerVerifiedRoutes } from './helpers/beforeFastVerifiedRoutes'

const io = vi.hoisted(() => ({ db: null as unknown as PGlite, resolve: vi.fn(), lookup: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: () => ({ userId: APPROVER }) }))
vi.mock('@/lib/audit/actionLogger', () => ({ logAdminActionAndUsage: vi.fn(), logUsageEvent: vi.fn() }))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: pgliteServiceClient(() => ({ transaction: inOrder,
  query: (sql: string, args: unknown[]) => io.db.query(sql, args) }) as unknown as PGlite) }))
vi.mock('@/lib/ediel/ruleEditionReadiness', async original => ({ ...await original<object>(), readEdielRuleEditionReadiness: async () => ({ status: 'match', message: 'ok' }) }))
vi.mock('@/lib/ediel/security/outboundRecipientCertificate', async original => ({ ...await original<object>(), resolveOutboundRecipientCertificate: io.resolve }))
vi.mock('@/lib/ediel/security/expisoftCertificateDirectory', () => ({ fetchReceiverCertificatesFromExpisoft: io.lookup }))

let last: Promise<unknown> = Promise.resolve()
function inOrder(work: (tx: PGlite) => Promise<unknown>) {
  const run = last.then(async () => {
    await io.db.exec('savepoint step')
    try {
      const result = await work(io.db)
      await io.db.exec('reset role; set constraints all immediate; set constraints all deferred; release savepoint step')
      return result
    } catch (error) {
      await io.db.exec('rollback to savepoint step; release savepoint step')
      throw error
    }
  })
  last = run.catch(() => undefined)
  return run
}

const [A, B] = AGENT_CLIENTS
let db: PGlite
const rows = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows
const network = (n: number) => ({
  actor: uid(7000 + n), owner: uid(7100 + n), id: String(34000 + n), address: `nat${n}@motpart.example`,
  route: uid(7200 + n), certificate: uid(7300 + n), fingerprint: n.toString(16).padStart(64, '0'),
})

async function addNetwork(n: number, family: 'PRODAT' | 'UTILTS' = 'PRODAT', sub = family === 'PRODAT' ? 'PRODAT' : '', market = 'EL') {
  const x = network(n)
  await seed(db, `
    insert into platform_market_actors(id,name,status,match_status,visible_to_tenants) values ('${x.actor}','Nät ${n}','active','verified',true);
    insert into platform_actor_roles(actor_id,actor_role,is_active) values ('${x.actor}','grid_owner',true);
    insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified) values ('${x.actor}','EdielId','${x.id}',true);
    insert into grid_owners(id,name,owner_code,ediel_id,platform_market_actor_id,actor_registry_status,
      verified_for_customer_flow,supplier_switch_ready,prodat_ready_for_customer_flow,utilts_ready_for_metering_flow)
      values ('${x.owner}','Nät ${n}','${x.id}','${x.id}','${x.actor}','verified','${family}'='PRODAT','${family}'='PRODAT','${family}'='PRODAT','${family}'='UTILTS');
    insert into platform_actor_routes(id,actor_id,environment,message_family,status,is_verified,auto_send_allowed,communication_type,communication_address,party_id,interchange_party_id,registry_market,subaddress,metadata)
      values ('${x.route}','${x.actor}','production','${family}','active',true,true,'smtp','${x.address}','${x.id}','${x.id}','${market}',nullif('${sub}',''),'{"subaddress_status":"${sub ? 'known' : 'not_required_confirmed'}"}');
    insert into platform_actor_certificates(actor_id,ediel_id,status,fingerprint_sha256,valid_from,valid_to,raw_certificate_pem)
      values ('${x.actor}','${x.id}','valid','${x.fingerprint}',now()-interval '2 days',now()+interval '1 month','syntetiskt prov');
    insert into ediel_certificates(id,certificate_fingerprint,secret_reference,scope,environment,usage,purpose,owner_ediel_id,status,valid_from,valid_to,source)
      values ('${x.certificate}','${x.fingerprint}','','platform_shared','production','outbound_recipient','encryption','${x.id}','active',now()-interval '2 days',now()+interval '1 month','expisoft_ldap');
    with rec as (select jsonb_build_object('edielId','${x.id}','market','${market}','countryCode','SE','name','Nät ${n}','roles',jsonb_build_array('grid_owner')) as record),
      src as (select encode(sha256('prov${n}'::bytea),'hex') as sha, encode(sha256(convert_to(record::text,'UTF8')),'hex') as record_sha, record, jsonb_build_array(record) as records from rec),
      b as (insert into gridex_registry_import.batches(source_sha256,normalized_sha256,source_bytes,source_kind,actor_user_id,import_run_id,ui_run_id,result)
        select sha,encode(sha256(convert_to(records::text,'UTF8')),'hex'),'prov${n}'::bytea,'csv','${APPROVER}','${uid(7400+n)}','${uid(7500+n)}','{}' from src),
      z as (insert into gridex_registry_import.normalized_batches(source_sha256,records) select sha,records from src),
      m as (insert into gridex_registry_import.market_records(actor_id,market,source_sha256,record_sha256,record) select '${x.actor}','${market}',sha,record_sha,record from src),
      c as (insert into gridex_registry_import.market_current(actor_id,market,source_sha256) select '${x.actor}','${market}',sha from src),
      s as (insert into gridex_registry_import.route_market_sources(route_id,actor_id,market,source_sha256,record_sha256,wire_tuple)
        select r.id,r.actor_id,'${market}',sha,record_sha,gridex_registry_import.route_tuple_v1(r) from src,public.platform_actor_routes r where r.actor_id='${x.actor}' returning route_id,source_sha256)
    insert into gridex_registry_import.route_market_current(route_id,source_sha256) select route_id,source_sha256 from s;`)
  return x
}

async function newApproval(company: string = A.company, fresh = true, selection = ['supplier|PRODAT']) {
  await seed(db, `delete from ediel_agt_readiness where company_id='${company}';
    delete from ediel_route_profiles where environment='production' and company_id='${company}';
    update companies set ediel_primary_production_route_profile_id=null where id='${company}'`)
  await sign(company, fresh, selection)
}

async function sign(company: string, fresh: boolean, selection: string[]) {
  const { readProductionAttestation } = await import('@/lib/ediel/productionAttestation')
  const view = await readProductionAttestation(company, APPROVER)
  let digest = view.digest
  if (fresh) {
    const { ProductionAttestationPanel } = await import('@/components/admin/go-live/ProductionAttestationPanel')
    const html = renderToStaticMarkup(ProductionAttestationPanel({ companyId: company, view, options: null, gaps: [], live: false }))
    digest = html.match(/<input[^>]*name="digest"[^>]*value="([^"]+)"/)?.[1] ?? ''
    expect(digest).toBe(`v2:${view.digest}`)
  }
  await rows(`select public.ediel_attest_production_v1($1,$2,$3,$4,'{}','{}',null)`, [APPROVER, company, selection, digest])
}
const sync = async (input = {}) => (await import('@/lib/ediel/verifiedGridOwnerRoutes')).syncVerifiedGridOwnerRoutes(input)
const candidates = async (company: string, actor: string | null) => (await rows<{ batch: { targets: Record<string, unknown>[] } }>(
  'select public.ediel_verified_grid_owner_routes_v1($1,$2,$3,50) as batch', [company, actor, FINGERPRINT]))[0].batch.targets
const finish = async (companyId: string = A.company, selection = ['supplier|PRODAT']) => (await import('@/lib/ediel/productionAttestation')).finishProductionApproval({
  companyId, actorUserId: APPROVER, selection, heldDigest: null,
})
const business = () => rows(`select p.company_id, p.id, p.is_production_ready, p.production_mode,p.receiver_email,p.sender_ediel_id,p.receiver_ediel_id,p.receiver_certificate_id,
  p.message_family,p.is_enabled,p.route_version, cr.grid_owner_id,cr.target_email,m.active,m.platform_actor_route_id from ediel_route_profiles p
  join communication_routes cr on cr.id=p.communication_route_id and cr.company_id=p.company_id
  join company_market_party_routes m on m.route_profile_id=p.id and m.company_id=p.company_id and m.communication_route_id=cr.id
  where p.environment='production' order by p.company_id,p.receiver_ediel_id,p.message_family`)

beforeAll(async () => {
  for (const [k,v] of Object.entries({ ...BUILD, EDIEL_SMTP_FROM: SHARED_ADDRESS, EDIEL_SMTP_HOST: 'smtp.example.invalid',
    EDIEL_SMTP_PORT: '465', EDIEL_SMTP_USER: SHARED_ADDRESS, EDIEL_SMTP_PASS: 'prov' })) vi.stubEnv(k,v)
  db = io.db = await createProductionActivationDatabase()
  await prepareAgentClients(db)
  await addNetwork(1)
  await applyForwardMigration(db, '20270120679084_verified_grid_owner_routes')
  await applyForwardMigration(db, '20270120679085_optional_attested_system')
  await applyForwardMigration(db, '20270120679086_verified_grid_owner_source')
  await applyForwardMigration(db, '20270120679087_verified_grid_owner_link')
  await applyForwardMigration(db, '20270120679088_verified_grid_owner_switch')
  await applyForwardMigration(db, '20270120679089_verify_imported_grid_owners')
  await applyForwardMigration(db, '20270120679090_verified_intake_grid_owners')
  await applyForwardMigration(db, '20270120679094_grid_owner_transport')
  await applyForwardMigration(db, '20270120679095_utilts_release_tls')
  await applyForwardMigration(db, '20270120679096_utilts_e73_tls')
  await applyForwardMigration(db, '20270120679097_grid_owner_stage')
  await applyForwardMigration(db, '20270120679194_production_actor_profiles_by_role')
  await applyForwardMigration(db, '20270120679195_production_route_role_binding')
  await applyForwardMigration(db, '20270120679196_role_bound_verified_prodat_routes')
  await applyForwardMigration(db, '20270120679197_verified_permission_route_selection')
  await applyActorTestMigrations(db)
  await applyForwardMigration(db, '20270120680240_moved_grid_owner_route_opens')
  await applyForwardMigration(db, '20270120680243_approved_snapshot_reads_one_row')
  // I drift körs 680707 före 680703.
  await applyForwardMigration(db, '20270120680707_open_prepared_reply_routes')
  await applyForwardMigration(db, '20270120680703_fast_verified_grid_owner_routes')
  await installFormerVerifiedRoutes(db)
}, 300_000)
beforeEach(async () => {
  await db.exec('begin')
  io.lookup.mockReset().mockResolvedValue({ certificatesFound: 0 })
  io.resolve.mockReset().mockImplementation(async ({ receiverEdielId }: { receiverEdielId: string }) => {
    // En äldre mall kan sakna fast mottagare tills en konkret sändning väljs.
    if (!receiverEdielId) throw new Error('receiver_certificate_missing')
    const x = network(Number(receiverEdielId) - 34000)
    return { raw: { id: x.certificate, owner_ediel_id: x.id, environment: 'production', status: 'active' }, fingerprintSha256: x.fingerprint }
  })
})
afterEach(async () => {
  await last
  // Varje läge nedan ska ge samma vägar som före 20270120680703. Ett prov som väntar sig ett avbrott kan lämna en avbruten transaktion.
  try { expect(await differsFromFormer(db, [APPROVER], FINGERPRINT)).toEqual([])
    expect(await rows('select id from ediel_messages union all select id from ediel_outbox union all select id from outbound_requests')).toEqual([]) } finally { await db.exec('rollback') }
}, 60_000)
afterAll(async () => { vi.unstubAllEnvs(); await db?.close() })

it('starts with no business route on a fresh approval, then opens the checked destination only for that company', async () => {
  await seed(db,'update ediel_new_business_gate_settings set prodat_system_name=null,prodat_system_version=null')
  await newApproval()
  expect(await rows(`select id from ediel_route_profiles where company_id=$1 and environment='production'`, [A.company])).toEqual([])
  expect(await finish()).toMatchObject({ status: 'live' })
  const x = network(1)
  expect(await business()).toMatchObject([{ company_id: A.company, sender_ediel_id: A.ediel, receiver_ediel_id: x.id, receiver_email: x.address, target_email: x.address,
    grid_owner_id: x.owner, active: true, is_enabled: true, is_production_ready: true, production_mode: 'live', receiver_certificate_id: x.certificate, platform_actor_route_id: x.route }])
}, 30_000)

it('does not make a pending approval from an earlier form sufficient to go live', async () => {
  await newApproval(A.company, false)
  expect(await finish()).toMatchObject({ status: 'waiting' })
  expect(await business()).toEqual([])
}, 30_000)

it('adds a later verified owner to both active companies once, with separate senders and routes, and does not change approvals', async () => {
  for (const { company } of [A, B]) {
    await newApproval(company)
    expect(await finish(company)).toMatchObject({ status: 'live' })
  }
  const state = () => rows('select company_id, state, state_version, first_live_send_approved_at from ediel_production_state order by company_id')
  const before = await state()
  const x = await addNetwork(2, 'PRODAT', '')
  vi.stubEnv('CRON_SECRET', 'prov')
  const { GET } = await import('@/app/api/internal/tenant-provisioning/cron/route')
  const { NextRequest } = await import('next/server')
  expect((await GET(new NextRequest('https://x.invalid/api'))).status).toBe(401)
  expect(await business()).toHaveLength(2)
  const response = await GET(new NextRequest('https://x.invalid/api', { headers: { authorization: 'Bearer prov' } }))
  expect(await response.json()).toMatchObject({ ok: true, verifiedGridOwnerRoutes: { opened: 2, failed: 0, held: 0 } })
  const all = await business()
  expect(all).toHaveLength(4)
  expect(new Set(all.map(row => row.id)).size).toBe(4)
  expect(all.filter(row => row.receiver_ediel_id === x.id)).toMatchObject(
    [A, B].map(company => ({ company_id: company.company, sender_ediel_id: company.ediel, receiver_certificate_id: x.certificate, receiver_email: x.address,
      is_production_ready: true, is_enabled: true, production_mode: 'live' })))
  expect(await sync()).toMatchObject({ opened: 0, failed: 0, held: 0, remaining: 0 })
  expect(await business()).toEqual(all)
  expect(await state()).toEqual(before)
  for (const { company } of [A, B]) {
    expect(await rows("select receiver,state from gridex_ediel_technical_ack.reply_route_targets_v1($1) order by receiver", [company]))
      .toEqual([1, 2].map(n => ({ receiver: network(n).id, state: 'open' })))
  }
}, 60_000)

/** Som importen: den gamla raden väntar på prövning, och den nya adressen är en ny rad i en ny fil för samma aktör. */
async function moveNetwork(n: number, moved: string, address: string, from = network(n).route, set = '') {
  const [x] = await rows<{ actor: string }>('select actor_id actor from platform_actor_routes where id=$1', [from]), sha = `encode(sha256('${moved}'::bytea),'hex')`
  await db.exec(`update platform_actor_routes set is_verified=false,status='needs_review',auto_send_allowed=false where id='${from}'`)
  await seed(db, `insert into platform_actor_routes(id,actor_id,environment,message_family,status,is_verified,auto_send_allowed,communication_type,communication_address,party_id,interchange_party_id,registry_market,subaddress,metadata)
      select '${moved}',actor_id,environment,message_family,'active',true,true,communication_type,'${address}',party_id,interchange_party_id,registry_market,subaddress,metadata from platform_actor_routes where id='${from}';
    ${set}
    insert into gridex_registry_import.batches(source_sha256,normalized_sha256,source_bytes,source_kind,actor_user_id,import_run_id,ui_run_id,result,created_at)
      select ${sha},b.normalized_sha256,'${moved}'::bytea,b.source_kind,b.actor_user_id,gen_random_uuid(),gen_random_uuid(),b.result,b.created_at+interval '1 millisecond'
      from gridex_registry_import.batches b join gridex_registry_import.market_current m using(source_sha256) where m.actor_id='${x.actor}';
    insert into gridex_registry_import.normalized_batches(source_sha256,records) select ${sha},n.records
      from gridex_registry_import.normalized_batches n join gridex_registry_import.market_current m using(source_sha256) where m.actor_id='${x.actor}';
    insert into gridex_registry_import.market_records(actor_id,market,source_sha256,record_sha256,record) select r.actor_id,r.market,${sha},r.record_sha256,r.record
      from gridex_registry_import.market_records r join gridex_registry_import.market_current m using(actor_id,market,source_sha256) where r.actor_id='${x.actor}';
    insert into gridex_registry_import.route_market_sources(route_id,actor_id,market,source_sha256,record_sha256,wire_tuple)
      select r.id,m.actor_id,m.market,m.source_sha256,m.record_sha256,gridex_registry_import.route_tuple_v1(r) from platform_actor_routes r
      join gridex_registry_import.market_records m on m.actor_id='${x.actor}' and m.source_sha256=${sha} where r.id='${moved}';
    insert into gridex_registry_import.route_market_current(route_id,source_sha256) values ('${moved}',${sha});
    update gridex_registry_import.market_current set source_sha256=${sha} where actor_id='${x.actor}'`)
}
const companyStates = () => rows(`select s.company_id,s.state,s.state_version,s.blocked_reason,l.locked from ediel_production_state s
  join ediel_send_locks l on l.company_id=s.company_id and l.environment='production' order by 1`)
const routesTo = (n: number, company: string = A.company) => rows(`select p.message_family as family,p.metadata->>'platform_actor_route_id' as registry,p.receiver_email as address,
  p.is_enabled and r.is_active as open,p.production_mode as mode from ediel_route_profiles p join communication_routes r on r.id=p.communication_route_id
  where p.company_id=$1 and p.receiver_ediel_id=$2 order by 1,4,2`, [company, network(n).id])

it('öppnar den nya vägen utan handläggare när en nätägare byter adress, en och två gånger, och håller bolagen i drift', async () => {
  await addNetwork(2)
  for (const { company } of [A, B]) { await newApproval(company); expect(await finish(company)).toMatchObject({ status: 'live' }) }
  await sync()
  const before = await companyStates(), other = await routesTo(2), x = network(1), first = uid(7802), second = uid(7803)
  const attested = () => rows('select id,ended_at from gridex_ediel_readiness.production_attestations order by id')
  const signed = await attested()
  await moveNetwork(1, first, 'ny@motpart.example')
  expect(await sync()).toMatchObject({ opened: 2, held: 0, failed: 0, remaining: 0 })
  for (const { company } of [A, B]) expect(await routesTo(1, company)).toEqual(['EDIEL_ACK', 'PRODAT'].flatMap(family => [
    { family, registry: x.route, address: x.address, open: false, mode: 'disabled' }, { family, registry: first, address: 'ny@motpart.example', open: true, mode: 'live' }]))
  expect(await sync()).toMatchObject({ opened: 0, held: 0, failed: 0, remaining: 0 })
  await moveNetwork(1, second, 'nyast@motpart.example', first)
  expect(await sync()).toMatchObject({ opened: 2, held: 0, failed: 0 })
  expect((await routesTo(1)).filter(row => row.open)).toEqual(['EDIEL_ACK', 'PRODAT'].map(family => ({ family, registry: second, address: 'nyast@motpart.example', open: true, mode: 'live' })))
  expect(await rows('select platform_actor_route_id as r from company_market_party_routes where company_id=$1 and market_party_id=$2 and active', [A.company, x.actor])).toEqual([{ r: second }])
  expect(await companyStates()).toEqual(before); expect(await routesTo(2)).toEqual(other); expect(await attested()).toEqual(signed)
  // De gamla adresserna går inte att sända till.
  const source = (route: string) => rows<{ s: string }>(`select gridex_registry_import.route_source_v1($1)->>'status' as s`, [route])
  for (const route of [x.route, first]) expect(await source(route)).toEqual([{ s: 'held' }])
  for (const route of [second, network(2).route]) expect(await source(route)).toEqual([{ s: 'source_qualified' }])
}, 90_000)

it('flyttar inte vägen när någon har stängt kvittensvägen, säger varför och flyttar den när kvittensvägen är öppen igen', async () => {
  await newApproval(); expect(await finish()).toMatchObject({ status: 'live' })
  const before = await routesTo(1), next = uid(7802)
  // Bara vägens regel prövas här. Att bolaget stoppas av en stängning för hand provas i r4456-own-changes-block-production.
  const reply = (open: boolean) => seed(db, `update ediel_route_profiles set is_enabled=${open} where company_id='${A.company}' and message_family='EDIEL_ACK' and receiver_ediel_id='${network(1).id}'`)
  await reply(false)
  await moveNetwork(1, next, 'ny@motpart.example')
  expect(await sync()).toMatchObject({ opened: 0, failed: 0, held: 1, heldReasons: { reply_route_closed: 1 } })
  expect((await routesTo(1)).filter(row => row.registry === next)).toEqual([])
  const { readUnmovedGridOwnerRoutes } = await import('@/lib/ediel/verifiedGridOwnerRoutes')
  expect((await readUnmovedGridOwnerRoutes()).items).toEqual([{ receiver: network(1).id, family: 'PRODAT', reason: 'reply_route_closed', companies: 1 }])
  await reply(true)
  expect(await routesTo(1)).toEqual(before)
  expect(await sync()).toMatchObject({ opened: 1, failed: 0, held: 0 })
  expect((await routesTo(1)).filter(row => row.open).map(row => row.registry)).toEqual([next, next])
  expect((await readUnmovedGridOwnerRoutes()).items).toEqual([])
}, 90_000)

/** Som i produktion: en äldre registerrad utan marknad, med samma adress, och bolagets äldre väg till den.
 * PRODAT-vägen är öppen men aldrig aktiverad. Mätvärdesvägen spärrades av systemet för PRODAT:s referens. */
async function legacyRoutes(list: number[], company: string, sender: string, setting: string) {
  for (const [i, family] of (['PRODAT', 'UTILTS'] as const).entries()) {
    const id = (kind: number, n: number) => uid(20000 + 20000 * kind + 10000 * i + n)
    for (const n of list) {
      const x = network(n)
      await seed(db, `
        insert into platform_actor_routes(id,actor_id,environment,message_family,status,is_verified,auto_send_allowed,communication_type,communication_address,party_id,interchange_party_id,registry_market,subaddress,metadata)
          values ('${id(0, n)}','${x.actor}','production','${family}','needs_review',false,false,'SMTP','${x.address}','${x.id}','${x.id}',null,${family === 'PRODAT' ? "'PRODAT'" : 'null'},'{}');
        insert into communication_routes(id,company_id,route_name,is_active,route_scope,route_type,grid_owner_id,target_system,endpoint,target_email,auth_config,supported_payload_version,environment_type,market_party_role,counterparty_ediel_id,route_group,supported_message_families)
          values ('${id(1, n)}','${company}','Nät ${n} ${family}',true,'${family === 'PRODAT' ? 'supplier_switch' : 'meter_values'}','ediel_partner','${x.owner}','production_ediel','${x.address}','${x.address}','{"platform_actor_route_id":"${id(0, n)}"}','${family}','production','grid_owner','${x.id}','grid_owner','["${family}"]');
        insert into ediel_route_profiles(id,company_id,communication_route_id,environment,environment_type,route_name,sender_ediel_id,own_ediel_id,receiver_ediel_id,counterparty_ediel_id,message_family,application_reference,is_active,is_enabled,production_mode,is_production_ready,receiver_email,smtp_to,metadata)
          values ('${id(2, n)}','${company}','${id(1, n)}','production','production','Nät ${n} ${family}','${sender}','${sender}','${x.id}','${x.id}','${family}','23-DDQ-PRODAT',true,${family === 'PRODAT'},'disabled',false,'${x.address}','${x.address}',
            '{"platform_actor_route_id":"${id(0, n)}","sender_settings_id":"${setting}","materialized_from":"gridex_materialize_company_operational_routes"${family === 'UTILTS' ? ',"quarantineReason":"legacy_utilts_route_contains_prodat_application_reference"' : ''}}');
        insert into company_market_party_routes(company_id,market_party_id,message_family,environment,platform_actor_route_id,communication_route_id,route_profile_id,active,metadata)
          values ('${company}','${x.actor}','${family}','production','${id(0, n)}','${id(1, n)}','${id(2, n)}',true,'{}')`)
    }
  }
}
/** Nätägaren har även en ny mätvärdesrad i den aktuella filen. */
const meterRow = (n: number) => seed(db, `
  insert into platform_actor_routes(id,actor_id,environment,message_family,status,is_verified,auto_send_allowed,communication_type,communication_address,party_id,interchange_party_id,registry_market,metadata)
    select '${uid(90000 + n)}',actor_id,environment,'UTILTS','active',true,true,communication_type,communication_address,party_id,interchange_party_id,registry_market,'{"subaddress_status":"not_required_confirmed"}' from platform_actor_routes where id='${network(n).route}';
  insert into gridex_registry_import.route_market_sources(route_id,actor_id,market,source_sha256,record_sha256,wire_tuple)
    select r.id,s.actor_id,s.market,s.source_sha256,s.record_sha256,gridex_registry_import.route_tuple_v1(r) from platform_actor_routes r join gridex_registry_import.route_market_sources s on s.route_id='${network(n).route}' where r.id='${uid(90000 + n)}';
  insert into gridex_registry_import.route_market_current(route_id,source_sha256) select '${uid(90000 + n)}',source_sha256 from gridex_registry_import.route_market_current where route_id='${network(n).route}';
  update grid_owners set utilts_ready_for_metering_flow=true where id='${network(n).owner}'`)

// Varje öppning sparar en bild av hela bolagets inställningar. Tiden växer därför med antalet. NATAGARE=150 provar full storlek.
const LARGE = Number(process.env.NATAGARE ?? 20)

it('flyttar alla vägar från äldre registerrader med samma adress när de nya får sändas till, och lämnar resten stängda med skäl', async () => {
  const slot = (i: number) => i < 98 ? i + 2 : i + 902
  const all = Array.from({ length: LARGE }, (_, i) => slot(i)), renewed = all.slice(0, LARGE - LARGE / 5), missing = all.slice(LARGE - LARGE / 5)
  const later = `id in (${renewed.flatMap(n => [network(n).route, uid(90000 + n)]).map(id => `'${id}'`).join()})`
  for (const n of all) await addNetwork(n)
  for (const n of [1, ...renewed]) await meterRow(n)
  await seed(db, `update platform_actor_routes set auto_send_allowed=false where ${later};
    delete from gridex_registry_import.route_market_current where route_id in (${missing.map(n => `'${network(n).route}'`).join()});
    delete from platform_actor_routes where id in (${missing.map(n => `'${network(n).route}'`).join()})`)
  const setting = (await rows<{ id: string }>(`select id from ediel_actor_settings where company_id='${GRIDEX}' and environment='production' and is_active`))[0].id
  const sender = (await rows<{ id: string }>(`select production_ediel_id id from companies where id='${GRIDEX}'`))[0].id
  await approveFully(db, [GRIDEX], 'UTILTS')
  const selection = ['supplier|PRODAT', 'supplier|UTILTS']
  await newApproval(GRIDEX, true, selection)
  await legacyRoutes([1, ...all], GRIDEX, sender, setting)
  await newApproval(A.company); expect(await finish()).toMatchObject({ status: 'live' })
  expect(await finish(GRIDEX, selection)).toMatchObject({ status: 'live' })
  await sync()
  const open = () => rows<{ family: string; receiver: string; registry: string; n: number }>(`select p.message_family family,p.receiver_ediel_id receiver,min(p.metadata->>'platform_actor_route_id') registry,count(*)::int n
    from ediel_route_profiles p join communication_routes r on r.id=p.communication_route_id join platform_actor_routes g on g.id::text=p.metadata->>'platform_actor_route_id'
    where p.company_id='${GRIDEX}' and p.environment='production' and p.message_family in ('PRODAT','UTILTS') and p.is_enabled and p.is_active and r.is_active and g.is_verified group by 1,2 order by 2,1`)
  const states = await companyStates(), other = await rows(`select id,updated_at,is_enabled,production_mode from ediel_route_profiles where company_id<>'${GRIDEX}' order by id`)
  expect(await open()).toHaveLength(2)
  // Inget får sändas till de nya raderna ännu. Varje väg redovisas med skäl.
  expect(await sync()).toMatchObject({ opened: 0, failed: 0, held: 2 * LARGE, heldReasons: { new_address_missing: 2 * missing.length, new_address_not_approved_for_sending: 2 * renewed.length } })
  expect(await open()).toHaveLength(2)
  await seed(db, `update platform_actor_routes set auto_send_allowed=true where ${later}`)
  const { readUnmovedGridOwnerRoutes } = await import('@/lib/ediel/verifiedGridOwnerRoutes')
  expect((await readUnmovedGridOwnerRoutes()).opening).toBe(3 * renewed.length)
  const started = Date.now()
  // Som i drift: det som inte hinns med tas i nästa körning.
  let result = await sync({ timeMs: 20_000 }), total = result.opened
  for (; result.remaining > 0 && result.opened > 0; total += result.opened) result = await sync({ timeMs: 20_000 })
  console.info(`[prov] ${total} vägar på ${Date.now() - started} ms`)
  expect((await readUnmovedGridOwnerRoutes()).opening).toBe(0)
  // Två vägar per nätägare för det ena bolaget och en ny PRODAT-väg för det andra.
  expect(total).toBe(3 * renewed.length)
  expect(result).toMatchObject({ failed: 0, remaining: 0 })
  // Tar tiden slut precis efter den sista öppningen redovisas de kvarvarande vägarna först i nästa körning.
  expect(await sync()).toMatchObject({ opened: 0, failed: 0, remaining: 0, held: 2 * missing.length, heldReasons: { new_address_missing: 2 * missing.length } })
  const now = await open()
  expect(now).toHaveLength(2 * renewed.length + 2); expect(now.every(row => row.n === 1)).toBe(true)
  // Aldrig två öppna vägar till samma nätägare, och ingen öppen väg till en nätägare utan ny rad utöver den gamla som inte går att sända till.
  expect(await rows(`select receiver_ediel_id from ediel_route_profiles where company_id='${GRIDEX}' and environment='production' and message_family in ('PRODAT','UTILTS') and is_enabled group by receiver_ediel_id,message_family having count(*)>1`)).toEqual([])
  expect(await rows(`select count(*)::int n from ediel_route_profiles where company_id='${GRIDEX}' and receiver_ediel_id in (${missing.map(n => `'${network(n).id}'`).join()}) and (is_production_ready or production_mode='live')`)).toEqual([{ n: 0 }])
  expect(await companyStates()).toEqual(states)
  expect(await rows(`select id,updated_at,is_enabled,production_mode from ediel_route_profiles where company_id<>'${GRIDEX}' order by id`)).toEqual(expect.arrayContaining(other))
}, 3_600_000)

it('håller bolaget i drift när kvittensvägarna öppnas före den nya vägen', async () => {
  await newApproval(); expect(await finish()).toMatchObject({ status: 'live' })
  const before = await companyStates(), moved = uid(7802)
  await moveNetwork(1, moved, 'ny@motpart.example')
  const { openCompanyReplyRoutes } = await import('@/lib/ediel/replyRoutes')
  expect((await openCompanyReplyRoutes({ companyId: A.company, actorUserId: APPROVER, deadline: Date.now() + 60_000 })).opened).toHaveLength(1)
  expect(await companyStates()).toEqual(before)
  expect(await sync()).toMatchObject({ opened: 1, held: 0, failed: 0 })
  expect((await routesTo(1)).filter(row => row.open)).toMatchObject([{ family: 'EDIEL_ACK', registry: moved }, { family: 'PRODAT', registry: moved }])
  expect(await companyStates()).toEqual(before)
}, 60_000)

it.each([
  ['adressen inte är verifierad', `update platform_actor_routes set is_verified=false,status='needs_review' where id='${uid(7802)}';`, ''],
  ['adressen inte är tillåten för automatisk sändning', `update platform_actor_routes set auto_send_allowed=false where id='${uid(7802)}';`, ''],
  ['adressen tillhör en annan aktör', `update platform_actor_routes set actor_id='${network(2).actor}' where id='${uid(7802)}';`, ''],
  ['Ediel-id är ett annat', `update platform_actor_routes set party_id='34002',interchange_party_id='34002' where id='${uid(7802)}';`, ''],
  ['den gamla raden är stoppad för hand', `update platform_actor_routes set status='blocked' where id='${network(1).route}';`, ''],
  ['den gamla raden finns kvar i den aktuella filen', '', `update gridex_registry_import.route_market_current set source_sha256=(select source_sha256 from gridex_registry_import.route_market_current where route_id='${uid(7802)}') where route_id='${network(1).route}'`],
  ['bolagets väg är stängd för hand', '', `update ediel_route_profiles set is_enabled=false where message_family='PRODAT' and environment='production' and receiver_ediel_id='34001'`],
  ['bolagets kvittensväg är stängd för hand', '', `update ediel_route_profiles set is_enabled=false where message_family='EDIEL_ACK' and environment='production' and receiver_ediel_id='34001'`],
])('öppnar inte den nya vägen när %s, och rör inte den gamla', async (_, inside, after) => {
  await newApproval(); expect(await finish()).toMatchObject({ status: 'live' })
  await addNetwork(2)
  await seed(db, `update platform_actor_routes set auto_send_allowed=false where id='${network(2).route}'`)
  await moveNetwork(1, uid(7802), 'ny@motpart.example', network(1).route, inside)
  if (after) await seed(db, `${after.replace(/update gridex/, `insert into gridex_registry_import.route_market_sources(route_id,actor_id,market,source_sha256,record_sha256,wire_tuple)
    select '${network(1).route}',actor_id,market,source_sha256,record_sha256,wire_tuple from gridex_registry_import.route_market_sources where route_id='${uid(7802)}'; update gridex`)}`)
  const before = await routesTo(1), states = await companyStates()
  expect(await sync()).toMatchObject({ opened: 0, failed: 0 })
  expect(await routesTo(1)).toEqual(before); expect(await companyStates()).toEqual(states)
}, 60_000)

it('öppnar inte den nya vägen med ett certifikat som inte passar, och öppnar den när certifikatet är rätt', async () => {
  await newApproval(); expect(await finish()).toMatchObject({ status: 'live' })
  await moveNetwork(1, uid(7802), 'ny@motpart.example')
  const before = await routesTo(1), x = network(1)
  io.resolve.mockRejectedValueOnce(Error('recipient_certificate_missing'))
  expect(await sync()).toMatchObject({ opened: 0, held: 1, failed: 0 })
  io.resolve.mockResolvedValueOnce({ raw: { id: x.certificate, owner_ediel_id: network(2).id, environment: 'production' }, fingerprintSha256: x.fingerprint })
  expect(await sync()).toMatchObject({ opened: 0, held: 1, failed: 0 })
  await db.exec(`update ediel_certificates set status='revoked' where id='${x.certificate}'`)
  expect(await sync()).toMatchObject({ opened: 0, held: 1, failed: 0 })
  expect(await routesTo(1)).toEqual(before)
  await db.exec(`update ediel_certificates set status='active' where id='${x.certificate}'`)
  expect(await sync()).toMatchObject({ opened: 1, held: 0, failed: 0 })
}, 60_000)

it('keeps absent or changed sources, gas, test, stopped routes and another company’s owners out of a fresh approval', async () => {
  for (let n = 2; n <= 13; n++) await addNetwork(n, 'PRODAT', 'PRODAT', n === 5 ? 'GAS' : 'EL')
  await seed(db, `
    update platform_actor_routes set registry_market=null where id='${network(2).route}';
    delete from gridex_registry_import.route_market_current where route_id='${network(3).route}';
    update platform_actor_routes set communication_address='annan@nat.example' where id='${network(4).route}';
    update platform_actor_routes set environment='test' where id='${network(6).route}';
    update platform_actor_routes set auto_send_allowed=false where id='${network(7).route}';
    update platform_actor_routes set is_verified=false where id='${network(8).route}';
    update grid_owners set company_id='${B.company}' where id='${network(9).owner}';
    update platform_actor_routes set communication_address=' ' where id='${network(10).route}';
    update grid_owners set manual_review_required=true where id='${network(11).owner}';
    update grid_owners set excluded_from_electricity_scope=true where id='${network(12).owner}';
    insert into grid_owners(id,company_id,name,owner_code,ediel_id,platform_market_actor_id,manual_review_required)
       values ('${uid(7999)}','${A.company}','Egen','egen','${network(13).id}','${network(13).actor}',true)`)
  await newApproval()
  expect(await finish()).toMatchObject({ status: 'live' })
  expect(await business()).toMatchObject([{ company_id: A.company, receiver_ediel_id: network(1).id, production_mode: 'live' }])
  expect(io.resolve.mock.calls.every(([p]) => p.receiverEdielId === network(1).id)).toBe(true)
  expect(await rows('select auto_send_allowed from platform_actor_routes where id=$1', [network(7).route])).toEqual([{ auto_send_allowed: false }])
}, 60_000)

it('rejects a missing, wrongly scoped or revoked recipient certificate before creating any route', async () => {
  await newApproval()
  const call = () => sync({ companyId: A.company, actorUserId: APPROVER })
  io.resolve.mockRejectedValueOnce(Error('recipient_certificate_missing'))
  expect(await call()).toMatchObject({ held: 1, failed: 0 })
  const x = network(1)
  io.resolve.mockResolvedValueOnce({ raw: { id: x.certificate, owner_ediel_id: network(2).id, environment: 'production' }, fingerprintSha256: x.fingerprint })
  expect(await call()).toMatchObject({ held: 1, failed: 0 })
  await db.query("update ediel_certificates set status='revoked' where id=$1", [x.certificate])
  expect(await call()).toMatchObject({ held: 1, failed: 0 })
  expect(await business()).toEqual([])
  expect(await rows('select id from communication_routes where grid_owner_id=$1', [x.owner])).toEqual([])
}, 30_000)

it('checks the approval and actor again at commit and rejects a different company’s payload', async () => {
  await newApproval()
  const [candidate] = await candidates(A.company, APPROVER)
  expect(candidate).toMatchObject({ company: A.company, live: false })
  const x = network(1)
  const other = await addNetwork(2)
  await db.query('update grid_owners set company_id=$1 where id=$2', [B.company, other.owner])
  await db.query("update ediel_certificates set company_id=$1,scope='company_specific',owner_ediel_id=$2 where id=$3", [B.company, x.id, other.certificate])
  const write = async (company: string, target = candidate, cert = x) => rows(`select public.ediel_open_verified_grid_owner_route_v1(
    $1,$2,$3,$4,$5,$6,'{"scope":"supplier_switch","ack":"contrl_only","application":"23-DDQ-PRODAT"}') as outcome`,
    [company, APPROVER, FINGERPRINT, JSON.stringify(target), cert.certificate, cert.fingerprint])
  const held = [{ outcome: { status: 'held' } }]
  expect(await write(B.company)).toEqual(held)
  expect(await write(B.company, { ...candidate, company: B.company })).toEqual(held)
  expect(await write(A.company, candidate, other)).toEqual(held)
  for (const [field, value] of Object.entries({ sender: B.ediel, prepared: B.route, owner: other.owner, registry: other.route, setting: B.setting })) {
    expect(await write(A.company, { ...candidate, [field]: value }), field).toEqual(held)
  }
  await db.query("update platform_actor_routes set auto_send_allowed=false where id=$1", [x.route])
  expect(await write(A.company)).toEqual(held)
  expect(await business()).toEqual([])
}, 30_000)

it('stoppar fel SMTP-konto och kontoändring mellan förberedelse och aktivering av E73', async () => {
  await addNetwork(2, 'UTILTS')
  await approveFully(db, [GRIDEX], 'UTILTS')
  const selection = ['supplier|PRODAT', 'supplier|UTILTS']
  await newApproval(GRIDEX, true, selection)
  const target = { companyId: GRIDEX, actorUserId: APPROVER }
  try {
    vi.stubEnv('EDIEL_SMTP_USER', 'annan@example.invalid')
    expect((await sync(target)).held).toBeGreaterThan(0)
    expect((await business()).some(r => r.message_family === 'UTILTS')).toBe(false)
    vi.stubEnv('EDIEL_SMTP_USER', SHARED_ADDRESS)
    expect((await sync(target)).prepared).toBeGreaterThan(0)
    expect((await business()).some(r => r.message_family === 'UTILTS')).toBe(true)
    vi.stubEnv('EDIEL_SMTP_FROM', 'annan@example.invalid')
    expect(await finish(GRIDEX, selection)).toMatchObject({ status: 'waiting' })
    expect((await business()).some(r => r.is_production_ready)).toBe(false)
  } finally {
    vi.stubEnv('EDIEL_SMTP_USER', SHARED_ADDRESS)
    vi.stubEnv('EDIEL_SMTP_FROM', SHARED_ADDRESS)
  }
  expect(await finish(GRIDEX, selection)).toMatchObject({ status: 'live' })
}, 60_000)

it('supports verified incoming meter-data counterparties even without a switch route and preserves the UTILTS application choice', async () => {
  const x = await addNetwork(2, 'UTILTS')
  await approveFully(db, [GRIDEX], 'UTILTS')
  const selection = ['supplier|PRODAT', 'supplier|UTILTS']
  await newApproval(GRIDEX, true, selection)
  expect(await finish(GRIDEX, selection)).toMatchObject({ status: 'live' })
  expect(await business()).toMatchObject([
    { company_id: GRIDEX, message_family: 'PRODAT', receiver_ediel_id: network(1).id, is_production_ready: true },
    { company_id: GRIDEX, message_family: 'UTILTS', receiver_ediel_id: x.id, is_production_ready: true, receiver_certificate_id: null },
  ])
  expect(await rows("select application_reference,receiver_subaddress from ediel_route_profiles where company_id=$1 and message_family='UTILTS' and environment='production'", [GRIDEX]))
    .toEqual([{ application_reference: null, receiver_subaddress: null }])
}, 45_000)

it('does not open a manually disabled route, even when another route for its family stays active', async () => {
  await newApproval()
  expect(await finish()).toMatchObject({ status: 'live' })
  const x = await addNetwork(2)
  expect(await sync()).toMatchObject({ opened: 1 })
  await db.query("update ediel_route_profiles set is_enabled=false where company_id=$1 and receiver_ediel_id=$2 and message_family='PRODAT'", [A.company, x.id])
  const closed = await business()
  expect(closed[1].is_enabled).toBe(false)
  expect((await sync()).opened).toBe(0)
  expect(await business()).toEqual(closed)
  expect(await rows('select state from ediel_production_state where company_id=$1', [A.company])).toEqual([{ state: 'live' }])
}, 45_000)

it('keeps auto-provisioning away from paused companies, withdrawn mandates and absent or disabled sender settings', async () => {
  await newApproval()
  expect(await finish()).toMatchObject({ status: 'live' })
  await addNetwork(2)
  expect(await candidates(A.company, null)).toHaveLength(1)
  await db.exec('savepoint evidence')
  try {
    await expect(db.query("update tenant_counterparty_relations set mandate_roles='{}' where company_id=$1 and relation_type='ediel_transport_agent'", [A.company]))
      .rejects.toThrow('agent_active_evidence_required')
  } finally { await db.exec('rollback to savepoint evidence; release savepoint evidence') }
  for (const statement of [
    "update ediel_production_state set state='paused' where company_id=$1",
    'update companies set is_paused=true where id=$1',
    "update ediel_actor_settings set is_active=false where company_id=$1 and environment='production'",
    "update ediel_mailboxes set is_active=false where company_id=$1 or is_shared_platform_mailbox",
    "update ediel_send_locks set locked=true where company_id=$1 and environment='production'",
  ]) {
    await db.exec('savepoint control')
    try {
      await db.query(statement, [A.company])
      expect(await candidates(A.company, null), statement).toEqual([])
    } finally { await db.exec('rollback to savepoint control; release savepoint control') }
  }
}, 45_000)

it('does not allow a browser role or an unapproved company administrator to prepare any route', async () => {
  const functions = await rows(`select proname,has_function_privilege('anon', oid, 'execute') as anon,
    has_function_privilege('authenticated', oid, 'execute') as member,
    has_function_privilege('service_role',oid,'execute') as service
    from pg_proc where proname in ('ediel_verified_grid_owner_routes_v1','ediel_open_verified_grid_owner_route_v1','verified_grid_owner_targets_v1') order by proname`)
  expect(functions).toEqual([
    { proname: 'ediel_open_verified_grid_owner_route_v1', anon: false, member: false, service: true },
    { proname: 'ediel_verified_grid_owner_routes_v1', anon: false, member: false, service: true },
    { proname: 'verified_grid_owner_targets_v1', anon: false, member: false, service: false },
  ])
  await newApproval()
  await expect(sync({ companyId: A.company, actorUserId: A.handler })).rejects.toMatchObject({ code: '42501' })
  const { supabaseService } = await import('@/lib/supabase/service')
  const call = supabaseService.rpc.bind(supabaseService) as unknown as (name: string, args: Record<string, unknown>) => PromiseLike<{ error: unknown }>
  const { error } = await call('ediel_open_verified_grid_owner_route_v1', {
    p_company_id: A.company, p_actor_user_id: A.handler, p_capability_fingerprint: FINGERPRINT, p_candidate: { registry: 'invalid' },
    p_certificate_id: network(1).certificate, p_certificate_fingerprint: '', p_projection: {},
  })
  expect(error).toMatchObject({ code: '42501', message: 'verified_route_approval_forbidden' })
  expect(await business()).toEqual([])
}, 30_000)

async function withZ01(activate = true, fresh = true) {
  await newApproval(A.company, fresh)
  if (activate) expect(await finish()).toMatchObject({ status: 'live' })
  await seed(db, `
    insert into tenant_message_capabilities(company_id,environment,message_family,message_code,direction,is_enabled,valid_from)
    values ('${A.company}','production','PRODAT','Z01','outbound',true,'2026-01-01');
    insert into ediel_message_profiles(id,rule_pack_id,message_code,transaction_subtype,direction,business_process,profile_key,profile,is_enabled)
    select '${uid(7509)}','${PACK}','Z01',coalesce(k->>'subtype',''),'outbound','x','test-z01','{}',true
    from gridex_ediel_readiness.source_editions e cross join lateral jsonb_array_elements(e.catalog) k
    where k->>'family'='PRODAT' and k->>'code'='Z01' and k->>'direction' in ('both','outbound') and k->'senderRoles' ? 'supplier' limit 1`)
}

async function materialize(n: number) {
  const x = await addNetwork(n)
  const made = await rows("select result_status,reason_code,ediel_route_profile_id from public.gridex_materialize_company_operational_routes($1,'production','PRODAT',$2,$3,'Z01',false)", [A.company, x.owner, x.route])
  const existing = (await business()).find(row => row.receiver_ediel_id === x.id)
  expect(existing, JSON.stringify(made)).toMatchObject({ company_id: A.company, is_enabled: true, is_production_ready: false, production_mode: 'disabled' })
  return { ...x, existing }
}

it('rechecks an existing active Z01 profile created by the original SQL materializer, preserving ids and approval', async () => {
  await withZ01()
  const x = await materialize(2)
  const { existing } = x
  expect(await approvalRoutes()).toContainEqual(expect.objectContaining({ id: existing?.id }))
  expect(await candidates(A.company, null)).toMatchObject([{ code: 'Z01', prepared: existing?.id, materialized: true }])
  await db.exec('savepoint manual')
  try {
    await db.query('update ediel_route_profiles set is_enabled=false where company_id=$1 and id=$2', [A.company, existing?.id])
    expect(await candidates(A.company, null)).toEqual([])
    expect((await sync()).opened).toBe(0)
  } finally { await db.exec('rollback to savepoint manual; release savepoint manual') }
  expect(await sync()).toMatchObject({ opened: 1, failed: 0 })
  const routes = await business()
  expect(routes).toHaveLength(2)
  expect(routes[1]).toMatchObject({ id: existing?.id, production_mode: 'live', is_production_ready: true, receiver_certificate_id: x.certificate })
  expect(await rows('select state from ediel_production_state where company_id=$1', [A.company])).toEqual([{ state: 'live' }])
}, 45_000)

it('takes a newly verified network even if old profiles with revoked certificates outnumber the batch', async () => {
  await withZ01()
  for (const n of [2,3,4]) {
    const old = await materialize(n)
    await db.query("update ediel_certificates set status='revoked' where id=$1", [old.certificate])
  }
  const fresh = await addNetwork(5)
  expect(await candidates(A.company, null)).toHaveLength(4)
  expect(await sync({ limit: 2 })).toMatchObject({ opened: 1, failed: 0, held: 1, remaining: 2 })
  expect((await business()).filter(row => row.is_production_ready)).toMatchObject([
    { receiver_ediel_id: network(1).id }, { receiver_ediel_id: fresh.id },
  ])
}, 45_000)

it('adds the first route of a newly approved family to an already active company, never from an old approval', async () => {
  await approveFully(db, [GRIDEX], 'UTILTS')
  await newApproval(GRIDEX)
  expect(await finish(GRIDEX)).toMatchObject({ status: 'live' })
  const before = await business()
  const x = await addNetwork(2, 'UTILTS')
  expect(await candidates(GRIDEX, null)).toEqual([])
  const selection = ['supplier|UTILTS']
  await db.exec('savepoint oldform')
  try {
    await sign(GRIDEX, false, selection)
    expect(await candidates(GRIDEX, null)).toEqual([])
    expect((await sync()).opened).toBe(0)
    expect(await business()).toEqual(before)
  } finally { await db.exec('rollback to savepoint oldform; release savepoint oldform') }
  await sign(GRIDEX, true, selection)
  expect(await candidates(GRIDEX, null)).toMatchObject([{ company: GRIDEX, family: 'UTILTS', live: true }])
  await finish(GRIDEX, selection)
  expect(await business()).toMatchObject([...before, { company_id: GRIDEX, message_family: 'UTILTS', is_production_ready: true,
    production_mode: 'live', receiver_ediel_id: x.id, receiver_certificate_id: null }])
  expect(await rows('select state from ediel_production_state where company_id=$1', [GRIDEX])).toEqual([{ state: 'live' }])
}, 45_000)

it('keeps a prepared first route unsendable and unchanged until approval, including across a nightly check', async () => {
  await newApproval()
  expect(await sync({ companyId: A.company, actorUserId: APPROVER })).toMatchObject({ prepared: 1 })
  const before = await business()
  expect(before).toMatchObject([{ production_mode: 'shadow', is_production_ready: false, route_version: 1 }])
  const { evaluateRouteProfileProductionReadiness } = await import('@/lib/ediel/routeProfileProductionReadiness')
  const routeProfileId = String(before[0].id)
  for (const approveProduction of [false, true]) {
    expect(await evaluateRouteProfileProductionReadiness({ routeProfileId, applyFixes: true, approveProduction })).toMatchObject({ ready: false })
  }
  expect(await business()).toEqual(before)
  expect(await finish()).toMatchObject({ status: 'live' })
  expect(await business()).toMatchObject([{ id: routeProfileId, production_mode: 'live', is_production_ready: true }])
}, 45_000)

async function importOwnerAgain(n: number) {
  const x = network(n)
  const { applyActorRegistryRecords } = await import('@/lib/actor-registry/importActorRegistry')
  const { parseActorRegistryXml } = await import('@/lib/actor-registry/parseActorRegistryXml')
  const xml = `<CompanyListMessage><Market Code="EL" CountryCode="SE"><Company>
    <Name>Nät ${n}</Name><Key Type="EdielId">${x.id}</Key><Role>DSO</Role>
    <EDIFACTDetails Type="PRODAT"><PartyId>${x.id}</PartyId><InterchangePartyId>${x.id}</InterchangePartyId>
    <SubAddress>PRODAT</SubAddress><CommunicationAddress Type="smtp">${x.address}</CommunicationAddress>
    </EDIFACTDetails></Company></Market></CompanyListMessage>`
  return applyActorRegistryRecords({ actorUserId: APPROVER, sourceBytes: xml, sourceKind: 'companies_xml',
    sourceFilename: 'Companies.xml', actors: parseActorRegistryXml(xml) })
}

const preparedProofs = async () => rows(`select p.id, p.metadata->>'sourceSha256' as profile, c.auth_config->>'sourceSha256' as channel,
  m.metadata->>'sourceSha256' as mapping, p.production_mode, p.is_production_ready
  from ediel_route_profiles p join communication_routes c on c.id=p.communication_route_id and c.company_id=p.company_id
  join company_market_party_routes m on m.route_profile_id=p.id and m.company_id=p.company_id and m.communication_route_id=c.id
  where p.company_id=$1 and p.environment='production' and p.message_family='PRODAT'`, [A.company])

it('opens a prepared route after the same verified address is supplied in a new real XML import', async () => {
  await newApproval()
  expect(await sync({ companyId: A.company, actorUserId: APPROVER })).toMatchObject({ prepared: 1 })
  const x = network(1)
  const [before] = await preparedProofs()
  await importOwnerAgain(1)
  const [source] = await rows(`select c.source_sha256 as hash, a.wire_tuple=b.wire_tuple as unchanged, r.auto_send_allowed, r.is_verified, r.status
    from gridex_registry_import.route_market_current c join public.platform_actor_routes r on r.id=c.route_id
    join gridex_registry_import.route_market_sources a on a.route_id=c.route_id and a.source_sha256=c.source_sha256
    join gridex_registry_import.route_market_sources b on b.route_id=c.route_id and b.source_sha256=$2 where c.route_id=$1`, [x.route,before.profile])
  expect(source).toMatchObject({ unchanged: true, is_verified: true, auto_send_allowed: true, status: 'active' })
  expect(source.hash).not.toBe(before.profile)
  expect(await finish()).toMatchObject({ status: 'live' })
  expect(await preparedProofs()).toEqual([{ id: before.id, profile: source.hash, channel: source.hash, mapping: source.hash, production_mode: 'live', is_production_ready: true }])
  expect(await sync({ companyId: A.company })).toMatchObject({ opened: 0, held: 0, failed: 0, remaining: 0 })
}, 45_000)

const revokeAgentId = () => db.query("update platform_actor_identifiers set is_verified=false where actor_id=$1 and identifier_type='EdielId'", [uid(21)])

it('does not open a new route after the agent transport Ediel ID loses verification', async () => {
  await newApproval()
  expect(await finish()).toMatchObject({ status: 'live' })
  const before = await business()
  await addNetwork(2)
  expect(await candidates(A.company, null)).toHaveLength(1)
  await revokeAgentId()
  expect(await sync({ companyId: A.company })).toMatchObject({ opened: 0 })
  expect(await business()).toEqual(before)
}, 45_000)

it('requires a verified transport agent before preparing the first route', async () => {
  await newApproval()
  await revokeAgentId()
  expect((await sync({ companyId: A.company, actorUserId: APPROVER })).prepared).toBe(0)
  expect(await business()).toEqual([])
}, 30_000)

it('rechecks the agent when the certificate lookup finishes before saving a route', async () => {
  await newApproval()
  const resolve = io.resolve.getMockImplementation()!
  io.resolve.mockImplementationOnce(async params => {
    await revokeAgentId()
    return resolve(params)
  })
  expect(await sync({ companyId: A.company, actorUserId: APPROVER })).toMatchObject({ prepared: 0, held: 1, failed: 0 })
  expect(await business()).toEqual([])
}, 30_000)

it('cannot use a prepared route to activate a company after the agent loses verification', async () => {
  await newApproval()
  expect(await sync({ companyId: A.company, actorUserId: APPROVER })).toMatchObject({ prepared: 1 })
  await revokeAgentId()
  await expect(finish()).rejects.toMatchObject({ message: 'verified_route_preparation_changed' })
  expect(await rows('select state from ediel_production_state where company_id=$1',[A.company])).toEqual([{ state: 'blocked' }])
  expect(await business()).toMatchObject([{ is_production_ready: false, production_mode: 'shadow' }])
}, 45_000)

it('cannot use a prepared route when its original company mapping has been detached', async () => {
  await newApproval()
  expect(await sync({ companyId: A.company, actorUserId: APPROVER })).toMatchObject({ prepared: 1 })
  const [route] = await business()
  await db.query("update company_market_party_routes set active=false where company_id=$1 and route_profile_id=$2", [A.company, route.id])
  await expect(finish()).rejects.toMatchObject({ message: 'verified_route_preparation_changed' })
  expect(await rows('select state from ediel_production_state where company_id=$1',[A.company])).toEqual([{ state: 'blocked' }])
  expect(await business()).toMatchObject([{ is_production_ready: false, production_mode: 'shadow', active: false }])
}, 45_000)

it('checks the legal actor behind the company Ediel ID again when the certificate lookup finishes', async () => {
  await newApproval(GRIDEX)
  const resolve = io.resolve.getMockImplementation()!
  io.resolve.mockImplementationOnce(async params => {
    await db.query("update tenant_actor_identifiers set actor_id=$1 where company_id=$2 and environment='production' and identifier_type='EdielId'", [uid(901),GRIDEX])
    await db.query("update tenant_actor_roles set actor_id=$1 where company_id=$2 and environment='production' and actor_id=$3", [uid(901),GRIDEX,uid(21)])
    return resolve(params)
  })
  expect(await sync({ companyId: GRIDEX, actorUserId: APPROVER })).toMatchObject({ prepared: 0, held: 1, failed: 0 })
  expect(await business()).toEqual([])
}, 45_000)

it('cannot activate after the prepared communication route has changed its purpose', async () => {
  await newApproval()
  expect(await sync({ companyId: A.company, actorUserId: APPROVER })).toMatchObject({ prepared: 1 })
  await db.query("update communication_routes set route_scope='meter_values' where company_id=$1 and grid_owner_id=$2", [A.company, network(1).owner])
  await expect(finish()).rejects.toMatchObject({ message: 'verified_route_preparation_changed' })
  expect(await rows('select state from ediel_production_state where company_id=$1', [A.company])).toEqual([{ state: 'blocked' }])
  expect(await business()).toMatchObject([{ is_production_ready: false, production_mode: 'shadow' }])
}, 45_000)

// Den verkliga XML- och verifieringskedjan, med syntetiskt innehåll och
// endast det sista, redan beslutade sändtillståndet satt i testdatabasen.
async function verifiedOwner(n: number, family: 'PRODAT' | 'UTILTS' | 'both' = 'PRODAT') {
  const { importPlatformActorsAction, verifyPlatformActorForCustomerFlowAction } = await import('@/app/admin/ediel/actors/actions')
  const x = network(n)
  const path = (which: 'PRODAT' | 'UTILTS') => `<EDIFACTDetails Type="${which}"><PartyId>${x.id}</PartyId><InterchangePartyId>${x.id}</InterchangePartyId>
    ${which === 'PRODAT' ? '<SubAddress>ABC</SubAddress>' : ''}
    <CommunicationAddress Type="SMTP">${which === 'PRODAT' ? x.address : 'meter-' + x.address}</CommunicationAddress></EDIFACTDetails>`
  const xml = `<CompanyListMessage><Market Code="EL" CountryCode="SE"><Company><Name>Provnät ${x.id}</Name>
    <Key Type="EdielId">${x.id}</Key><Key Type="OrgNo">55555${x.id}</Key><Role>Netowner</Role>
    ${family === 'both' ? path('PRODAT') + path('UTILTS') : path(family)}</Company></Market></CompanyListMessage>`
  const form = new FormData()
  form.set('actorImportFile', new File([xml], 'companies.xml', { type: 'application/xml' }))
  form.set('importMode', 'apply')
  form.set('confirmApply', 'IMPORTERA')
  form.set('syncGridOwners', 'on')
  await importPlatformActorsAction(form)
  const [owner] = await rows<{ actor: string; route: string; owner: string }>(`select r.actor_id actor,r.id route,g.id owner from platform_actor_routes r
    join grid_owners g on g.ediel_id=r.party_id and g.company_id is null and g.environment='production' where r.party_id=$1 order by r.message_family`, [x.id])
  await db.query(`insert into platform_actor_certificates(actor_id,ediel_id,purpose,status,fingerprint_sha256,valid_from,valid_to,raw_certificate_pem)
    values ($1,$2,'encryption','valid',$3,now()-interval '2 days',now()+interval '1 month','syntetiskt prov')`, [owner.actor, x.id, x.fingerprint])
  await db.query(`insert into ediel_certificates(id,certificate_fingerprint,secret_reference,scope,environment,usage,purpose,owner_ediel_id,status,valid_from,valid_to,source)
    values ($1,$2,'','platform_shared','production','outbound_recipient','encryption',$3,'active',now()-interval '2 days',now()+interval '1 month','expisoft_ldap')`,
  [x.certificate, x.fingerprint, x.id])
  const verify = new FormData()
  verify.set('actorId', owner.actor)
  await verifyPlatformActorForCustomerFlowAction(verify)
  expect(await rows('select id from platform_actor_routes where actor_id=$1 and auto_send_allowed', [owner.actor])).toEqual([])
  await db.query('update platform_actor_routes set auto_send_allowed=true where actor_id=$1', [owner.actor])
  return { ...x, ...owner }
}

async function underChange(change: () => Promise<unknown>, check: () => Promise<void>) {
  await db.exec('savepoint change')
  try {
    await change()
    await check()
  } finally { await db.exec('rollback to savepoint change; release savepoint change') }
}

it('does not open a blocked legacy network or one held for blocking review', async () => {
  await newApproval()
  expect(await finish()).toMatchObject({ status: 'live' })
  const before = await business()
  const x = await addNetwork(2)
  await db.query("update grid_owners set actor_registry_status='blocked' where id=$1", [x.owner])
  expect.soft(await sync({ companyId: A.company })).toMatchObject({ opened: 0 })
  expect.soft(await business()).toEqual(before)
  const y = await addNetwork(3)
  await db.query("insert into grid_owner_verification_reviews(platform_market_actor_id,issue_type,severity) values ($1,'manual','blocking')", [y.actor])
  expect.soft(await sync({ companyId: A.company })).toMatchObject({ opened: 0 })
  expect(await business()).toEqual(before)
}, 60_000)

const ownerHolds = [
  "actor_registry_status='blocked'", "actor_registry_status='excluded_from_electricity_scope'",
  "communication_email='annan@annan.test'", "default_prodat_subaddress='DEF'", "manual_review_reason='Vänta på kontroll'",
  "not_seen_in_latest_import=true", "duplicate_count=1", "duplicate_count=2", "country='NO'", "organization_number='5555555554'", "org_number='5555555554'",
  `verification_metadata='{"verified_registry_routes":[]}'`,
  `verification_metadata='{"verified_registry_routes":["${uid(7689)}"]}'`,
]

it('applies all verification holds to the XML owner and to the company’s own row, without a fallback', async () => {
  await newApproval()
  expect(await finish()).toMatchObject({ status: 'live' })
  const x = await verifiedOwner(40)
  const verifyHolds = async (id: string) => {
    expect(await candidates(A.company, null)).toMatchObject([{ owner: id, registry: x.route }])
    for (const patch of ownerHolds) await underChange(() => db.query(`update grid_owners set ${patch} where id=$1`, [id]), async () => {
      expect.soft((await candidates(A.company, null)).length, patch).toBe(0)
    })
    await underChange(() => db.query("insert into grid_owner_verification_reviews(grid_owner_id,issue_type,severity,status) values ($1,'manual','blocking','acknowledged')", [id]),
      async () => { expect.soft(await candidates(A.company, null)).toEqual([]) })
  }
  await verifyHolds(x.owner)
  const own = uid(7950)
  await db.query(`insert into grid_owners(id,company_id,name,owner_code,ediel_id,platform_market_actor_id,org_number,actor_registry_status)
    values ($1,$2,'Egen','egen',$3,$4,$5,'verified')`, [own, A.company, x.id, x.actor, '55555' + x.id])
  await verifyHolds(own)
  for (const patch of ownerHolds) await underChange(() => db.query(`update grid_owners set ${patch} where id=$1`, [x.owner]), async () => {
    expect.soft((await candidates(A.company, null)).length, 'global + egen ' + patch).toBe(0)
  })
  await db.query("insert into grid_owner_verification_reviews(platform_market_actor_id,issue_type,severity) values ($1,'manual','blocking')", [x.actor])
  expect.soft(await sync({ companyId: A.company })).toMatchObject({ opened: 0 })
  await db.query("update grid_owner_verification_reviews set status='resolved' where platform_market_actor_id=$1", [x.actor])
  expect(await sync({ companyId: A.company })).toMatchObject({ opened: 1, failed: 0, held: 0 })
  expect(await business()).toContainEqual(expect.objectContaining({ grid_owner_id: own, receiver_ediel_id: x.id, is_production_ready: true }))
}, 90_000)

it('does not activate a new company using a blocked network as its only route', async () => {
  await newApproval()
  await db.query("update grid_owners set actor_registry_status='blocked' where id=$1", [network(1).owner])
  expect(await finish()).toMatchObject({ status: 'waiting' })
  expect(await business()).toEqual([])
  expect(await rows('select state from ediel_production_state where company_id=$1', [A.company])).toEqual([{ state: 'blocked' }])
}, 60_000)

it('rechecks the owner after certificate lookup and before approval with a prepared profile', async () => {
  await newApproval()
  const x = network(1)
  const resolve = io.resolve.getMockImplementation()!
  io.resolve.mockImplementationOnce(async params => {
    await db.query("update grid_owners set actor_registry_status='blocked' where id=$1", [x.owner])
    return resolve(params)
  })
  expect.soft(await sync({ companyId: A.company, actorUserId: APPROVER })).toMatchObject({ prepared: 0, held: 1 })
  await db.query("update grid_owners set actor_registry_status='verified' where id=$1", [x.owner])
  expect.soft(await sync({ companyId: A.company, actorUserId: APPROVER })).toMatchObject({ prepared: 1 })
  await db.query("insert into grid_owner_verification_reviews(grid_owner_id,issue_type,severity) values ($1,'manual','blocking')", [x.owner])
  await expect(finish()).rejects.toMatchObject({ message: 'verified_route_preparation_changed' })
  expect(await rows('select state from ediel_production_state where company_id=$1', [A.company])).toEqual([{ state: 'blocked' }])
  expect(await business()).toMatchObject([{ is_production_ready: false, production_mode: 'shadow' }])
}, 60_000)

it('checks current source, verified identifiers, certificate and live duplicate evidence for a new imported network', async () => {
  await newApproval()
  expect(await finish()).toMatchObject({ status: 'live' })
  const x = await verifiedOwner(41)
  const stops: [string, string][] = [
    ["update platform_market_actors set org_number='5555555554' where id=$1", x.actor],
    ["update platform_market_actors set not_seen_in_latest_import=true where id=$1", x.actor],
    ["update platform_market_actors set country_code='NO' where id=$1", x.actor],
    ["update platform_actor_routes set metadata=metadata||'{\"sourceTargetConflict\":true}' where id=$1", x.route],
    ["update platform_actor_routes set metadata=metadata||'{\"market\":\"GAS\"}' where id=$1", x.route],
    ["update platform_actor_routes set metadata=metadata||'{\"blank_subaddress_requires_review\":true}' where id=$1", x.route],
    ["update platform_actor_certificates set valid_from=now()+interval '1 hour' where actor_id=$1", x.actor],
    ["update platform_actor_certificates set raw_certificate_pem=' ' where actor_id=$1", x.actor],
    ["update platform_actor_certificates set valid_to=null where actor_id=$1", x.actor],
    ["update platform_actor_certificates set fingerprint_sha256=null where actor_id=$1", x.actor],
    ["update platform_actor_certificates set ediel_id='99988' where actor_id=$1", x.actor],
    ["insert into platform_actor_import_issues(actor_id,issue_type,severity,status) values($1,'manual','blocking','acknowledged')", x.actor],
    ["insert into actor_registry_conflicts(grid_owner_id,conflict_type,title,message) values ($1,'manual','Kontroll','Vänta')", x.owner],
    ["insert into grid_owners(name,owner_code,ediel_id) values ('Dubblett','annan',$1)", x.id],
    ["insert into grid_owners(name,owner_code,ediel_id) values ('Dubblett','annan',' '||$1||' ')", x.id],
  ]
  for (const [sql, value] of stops) await underChange(() => db.query(sql, [value]),
    async () => { expect.soft((await candidates(A.company, null)).length, sql).toBe(0) })
  // Den äldre omräkningen räknar också den egna raden i gruppen.
  await db.query(`update grid_owners set duplicate_count=1,duplicate_group_key='ediel:'||ediel_id,
    communication_email=' ',default_prodat_subaddress='',verification_metadata=verification_metadata-'verified_registry_routes' where id=$1`, [x.owner])
  await db.query("insert into grid_owners(company_id,name,owner_code,ediel_id,manual_review_required) values ($1,'Eget','eget',$2,true)", [B.company, x.id])
  expect(await candidates(A.company, null)).toMatchObject([{ registry: x.route }])
  expect(await sync({ companyId: A.company })).toMatchObject({ opened: 1 })
  expect(await business()).toContainEqual(expect.objectContaining({ grid_owner_id: x.owner, company_id: A.company, is_production_ready: true }))
}, 75_000)

it('lets a verified UTILTS-only owner receive a metering route, without using a PRODAT certificate or opening a switch', async () => {
  const x = await verifiedOwner(42, 'UTILTS')
  await approveFully(db, [GRIDEX], 'UTILTS')
  const selection = ['supplier|PRODAT', 'supplier|UTILTS']
  await newApproval(GRIDEX, true, selection)
  const paths = async () => (await candidates(GRIDEX, APPROVER)).filter(p => p.actor === x.actor).map(p => p.family)
  expect(await paths()).toEqual(['UTILTS'])
  for (const patch of ["default_utilts_subaddress='ABC'", "verification_metadata='{\"verified_registry_routes\":[]}'", "utilts_ready_for_metering_flow=false"]) {
    await underChange(() => db.query(`update grid_owners set ${patch} where id=$1`, [x.owner]),
      async () => { expect.soft(await paths(), patch).toEqual([]) })
  }
  for (const patch of ["status='expired'", "valid_from=now()+interval '1 day'", "raw_certificate_pem=' '", "ediel_id='99988'"]) {
    await underChange(() => db.query(`update platform_actor_certificates set ${patch} where actor_id=$1`, [x.actor]),
      async () => { expect.soft(await paths(), patch).toEqual(['UTILTS']) })
  }
  expect(await finish(GRIDEX, selection)).toMatchObject({ status: 'live' })
  expect(await business()).toContainEqual(expect.objectContaining({ grid_owner_id: x.owner, receiver_ediel_id: x.id, message_family: 'UTILTS', is_production_ready: true }))
}, 75_000)

it('does not let a blocked materialized profile serve as the only first route on approval', async () => {
  await withZ01(false)
  const x = await materialize(2)
  await db.query("update grid_owners set actor_registry_status='blocked' where id in ($1,$2)", [x.owner, network(1).owner])
  const outcome = await finish()
  expect.soft(outcome.status).not.toBe('live')
  expect.soft(await business()).toMatchObject([{ id: x.existing?.id, is_production_ready: false, production_mode: 'disabled' }])
  expect(await rows('select state from ediel_production_state where company_id=$1', [A.company])).toEqual([{ state: 'blocked' }])
}, 60_000)

it('opens an unblocked materialized first route only after checking the registry again', async () => {
  await withZ01(false)
  const x = await materialize(2)
  await db.query("update grid_owners set actor_registry_status='blocked' where id=$1", [network(1).owner])
  expect(await sync({ companyId: A.company, actorUserId: APPROVER })).toMatchObject({ prepared: 1 })
  expect(await finish()).toMatchObject({ status: 'live' })
  expect(await business()).toMatchObject([{ id: x.existing?.id, is_production_ready: true, production_mode: 'live' }])
}, 60_000)

it('rechecks recipient restrictions changed under the same certificate id and fingerprint', async () => {
  await newApproval()
  const x = network(1)
  const resolve = io.resolve.getMockImplementation()!
  io.resolve.mockImplementationOnce(async params => {
    await db.query("update ediel_certificates set owner_subaddress='FEL' where id=$1", [x.certificate])
    return resolve(params)
  })
  expect.soft(await sync({ companyId: A.company, actorUserId: APPROVER })).toMatchObject({ prepared: 0, held: 1 })
  await db.query("update ediel_certificates set owner_subaddress=null where id=$1", [x.certificate])
  expect.soft(await sync({ companyId: A.company, actorUserId: APPROVER })).toMatchObject({ prepared: 1 })
  for (const [field, value] of [['business_code','Z99'], ['message_type','Z99'], ['message_family','UTILTS']]) {
    await underChange(() => db.query("update ediel_certificates set metadata=coalesce(metadata,'{}')||jsonb_build_object($2::text,$3::text) where id=$1", [x.certificate,field,value]),
      async () => { await expect(finish()).rejects.toMatchObject({ message: 'verified_route_preparation_changed' }) })
  }
  await db.query("update ediel_certificates set message_family='UTILTS' where id=$1", [x.certificate])
  await expect(finish()).rejects.toMatchObject({ message: 'verified_route_preparation_changed' })
  expect(await rows('select state from ediel_production_state where company_id=$1', [A.company])).toEqual([{ state: 'blocked' }])
}, 60_000)

it('recognizes the legacy aggregate after adding private rows but still holds a real duplicate', async () => {
  await newApproval()
  expect(await finish()).toMatchObject({ status: 'live' })
  const x = await addNetwork(2)
  await db.query("insert into grid_owners(company_id,name,owner_code,ediel_id,manual_review_required) values ($1,'Eget','eget',$2,true)", [B.company, x.id])
  await db.query(`update grid_owners g set (duplicate_group_key, duplicate_count) = (d.duplicate_key, d.duplicate_count)
    from gridex_grid_owner_duplicate_v d where g.id=d.grid_owner_id and g.id=$1`, [x.owner])
  expect(await rows("select duplicate_count from grid_owners where id=$1", [x.owner])).toEqual([{ duplicate_count: 2 }])
  expect(await candidates(A.company, null)).toMatchObject([{ owner: x.owner }])
  for (const patch of ["duplicate_count=3", "duplicate_group_key='ediel:99999'", 'duplicate_group_key=null']) {
    await underChange(() => db.query(`update grid_owners set ${patch} where id=$1`, [x.owner]),
      async () => { expect(await candidates(A.company, null), patch).toEqual([]) })
  }
  await underChange(() => db.query('update grid_owners set company_id=null where company_id=$1 and ediel_id=$2', [B.company, x.id]),
    async () => { expect(await candidates(A.company, null)).toEqual([]) })
  expect(await sync({ companyId: A.company })).toMatchObject({ opened: 1, failed: 0 })
  expect(await business()).toContainEqual(expect.objectContaining({ company_id: A.company, grid_owner_id: x.owner }))
}, 60_000)

it('chooses a checked first profile in the presence of a blocked materialized route', async () => {
  await withZ01(false)
  const blocked = await materialize(2)
  await db.query("update grid_owners set actor_registry_status='blocked' where id=$1", [blocked.owner])
  expect(await sync({ companyId: A.company, actorUserId: APPROVER })).toMatchObject({ prepared: 1 })
  await db.query('update ediel_route_profiles set updated_at=clock_timestamp() where id=$1', [blocked.existing?.id])
  await underChange(() => db.query('update companies set ediel_primary_production_route_profile_id=$2 where id=$1', [A.company, blocked.existing?.id]),
    async () => { expect(await finish()).toMatchObject({ status: 'waiting' }) })
  expect(await finish()).toMatchObject({ status: 'live' })
  expect(await business()).toMatchObject([
    { receiver_ediel_id: network(1).id, is_production_ready: true, production_mode: 'live' },
    { id: blocked.existing?.id, is_production_ready: false, production_mode: 'disabled', route_version: blocked.existing?.route_version },
  ])
}, 60_000)

const approvalRoutes = async () => {
  const view = await (await import('@/lib/ediel/productionActivation')).readProductionActivationOptions(A.company, APPROVER)
  return view.capabilities.find(c => c.messageFamily === 'PRODAT' && c.actorRole === 'supplier')?.routes
}

it('does not trust an approval marker on an unrelated blocked profile without a preparation receipt', async () => {
  await withZ01(false)
  const blocked = await materialize(2)
  await db.query("update grid_owners set actor_registry_status='blocked' where id=$1", [blocked.owner])
  expect(await sync({ companyId: A.company, actorUserId: APPROVER })).toMatchObject({ prepared: 1 })
  const [good] = await business()
  await db.query(`update ediel_route_profiles set production_mode='shadow',metadata=metadata||'{"preparedForApproval":true}',
    updated_at=clock_timestamp() where company_id=$1 and id=$2`, [A.company, blocked.existing?.id])
  expect(await approvalRoutes()).toMatchObject([{ id: good.id }])
  expect(await finish()).toMatchObject({ status: 'live' })
  expect(await business()).toMatchObject([{ id: good.id, is_production_ready: true }, { id: blocked.existing?.id, is_production_ready: false }])
}, 60_000)

it('keeps the existing activation selection with an older form', async () => {
  await withZ01(false, false)
  const old = await materialize(2)
  expect(await approvalRoutes()).toMatchObject([{ id: old.existing?.id }])
  expect(await sync({ companyId: A.company, actorUserId: APPROVER })).toMatchObject({ prepared: 0 })
  expect(await business()).toMatchObject([{ id: old.existing?.id, is_production_ready: false, production_mode: 'disabled' }])
}, 60_000)

const stopRegistryCheck = () => db.exec("revoke execute on function public.ediel_verified_grid_owner_routes_v1(uuid,uuid,text,integer) from service_role")

it('waits without touching a blocked materialized profile if the owner check is unavailable on a fresh approval', async () => {
  await withZ01(false)
  const x = await materialize(2)
  await db.query("update grid_owners set actor_registry_status='blocked' where id=$1", [x.owner])
  const before = await business()
  await stopRegistryCheck()
  await expect(sync({ companyId: A.company, actorUserId: APPROVER })).rejects.toMatchObject({ code: '42501' })
  expect(await finish()).toMatchObject({ status: 'waiting' })
  expect(await business()).toEqual(before)
  expect(await rows('select state from ediel_production_state where company_id=$1', [A.company])).toEqual([{ state: 'blocked' }])
}, 60_000)

it('keeps the existing approval path for an earlier valid attestation without the new registry RPC', async () => {
  await seed(db, `delete from ediel_agt_readiness where company_id='${A.company}'`)
  await sign(A.company, false, ['supplier|PRODAT'])
  await stopRegistryCheck()
  expect(await finish()).toMatchObject({ status: 'live' })
  expect(await business()).toEqual([])
}, 60_000)

const currentReceipts = (profile: unknown) => rows(`select a.ended_at is null as current, x.metadata->>'preparedVersion' as version
  from audit_logs x join gridex_ediel_readiness.production_attestations a
    on a.company_id=x.company_id and 'intyg:'||a.id::text=x.metadata#>>'{preparation,attestation}'
  where x.company_id=$1 and x.entity_id=$2 and x.entity_type='ediel_route_profile' and x.action='verified_grid_owner_route_prepared'
  order by (x.metadata->>'preparedVersion')::int`, [A.company, profile])

it('rechecks the same materialized profile when the superadmin replaces a pending approval', async () => {
  await withZ01(false)
  const x = await materialize(2)
  await db.query("update grid_owners set actor_registry_status='blocked' where id=$1", [network(1).owner])
  expect(await sync({ companyId: A.company, actorUserId: APPROVER })).toMatchObject({ prepared: 1 })
  const [before] = await business()
  expect(before).toMatchObject({ id: x.existing?.id, production_mode: 'shadow', is_production_ready: false })
  await sign(A.company, true, ['supplier|PRODAT'])
  expect(await currentReceipts(before.id)).toEqual([{ current: false, version: String(before.route_version) }])
  expect(await approvalRoutes()).toEqual([])
  expect(await finish()).toMatchObject({ status: 'live' })
  expect(await business()).toMatchObject([{ id: before.id, production_mode: 'live', is_production_ready: true }])
  expect(await currentReceipts(before.id)).toEqual([
    { current: false, version: String(before.route_version) }, { current: true, version: String(Number(before.route_version) + 1) },
  ])
}, 60_000)

it('rechecks the prepared profile first when another owner appeared during replacement', async () => {
  await newApproval()
  expect(await sync({ companyId: A.company, actorUserId: APPROVER })).toMatchObject({ prepared: 1 })
  const [first] = await business()
  await sign(A.company, true, ['supplier|PRODAT'])
  const second = await addNetwork(2)
  expect(await finish()).toMatchObject({ status: 'live' })
  const paths = await business()
  expect(paths).toMatchObject([
    { id: first.id, production_mode: 'live', is_production_ready: true },
    { receiver_ediel_id: second.id, production_mode: 'live', is_production_ready: true },
  ])
  expect(await currentReceipts(first.id)).toMatchObject([{ current: false }, { current: true }])
  expect(await currentReceipts(paths[1].id)).toEqual([])
  expect(await sync({ companyId: A.company })).toMatchObject({ opened: 0, held: 0, failed: 0 })
}, 60_000)

it('holds a changed or manually closed profile on a replacement and can approve an independent verified owner', async () => {
  await newApproval()
  expect(await sync({ companyId: A.company, actorUserId: APPROVER })).toMatchObject({ prepared: 1 })
  const [first] = await business()
  await sign(A.company, true, ['supplier|PRODAT'])
  const x = network(1)
  for (const [statement, id] of [
    ["update grid_owners set actor_registry_status='blocked' where id=$1", x.owner],
    ["update communication_routes set route_scope='meter_values' where grid_owner_id=$1", x.owner],
    ["update ediel_route_profiles set is_enabled=false where id=$1", first.id],
    ["update ediel_certificates set status='revoked' where id=$1", x.certificate],
    ["update company_market_party_routes set active=false where route_profile_id=$1", first.id],
    ["update platform_actor_identifiers set is_verified=false where actor_id=$1", uid(21)],
  ] as const) {
    await underChange(() => db.query(statement, [id]), async () => {
      expect(await finish(), statement).toMatchObject({ status: 'waiting' })
      expect(await business()).toMatchObject([{ id: first.id, is_production_ready: false, production_mode: 'shadow' }])
      expect(await currentReceipts(first.id)).toMatchObject([{ current: false }])
    })
  }
  await db.query("update grid_owners set actor_registry_status='blocked' where id=$1", [x.owner])
  const next = await addNetwork(2)
  expect(await finish()).toMatchObject({ status: 'live' })
  expect(await business()).toMatchObject([first, { receiver_ediel_id: next.id, production_mode: 'live', is_production_ready: true }])
  expect(await currentReceipts(first.id)).toMatchObject([{ current: false }])
}, 90_000)

it('hides a blocked materialized route from a second superadmin on a fresh approval', async () => {
  const { REGISTRAR } = await import('./helpers/newBusinessGateDatabase')
  const { readProductionActivationOptions } = await import('@/lib/ediel/productionActivation')
  await withZ01(false)
  const blocked = await materialize(2)
  await db.query("update grid_owners set actor_registry_status='blocked' where id in ($1,$2)", [blocked.owner, network(1).owner])
  await db.query(`update ediel_route_profiles p set actor_setting_id=$5,receiver_source='fixed_counterparty',mailbox_id=m.id,mailbox=m.email_address,
    receiver_certificate_id=$2,certificate_required=true,security_policy_status='approved',transport_security_mode='required_encrypted',
    receiver_email=$3,smtp_to=$3,is_production_route=true,is_test_route=false from ediel_mailboxes m
    where p.id=$1 and m.environment='production' and m.is_active and m.is_shared_platform_mailbox and m.email_address=$4`,
  [blocked.existing?.id, blocked.certificate, blocked.address, SHARED_ADDRESS, A.setting])
  const guards = await import('@/lib/admin/guards')
  const { approveCompanyProductionAction } = await import('@/app/admin/platform/go-live/approval-actions')
  const form = new FormData()
  form.set('company_id', A.company)
  form.set('capability', 'supplier|PRODAT|Z01')
  form.set('route_profile_id', String(blocked.existing?.id))
  for (const userId of [APPROVER, REGISTRAR]) {
    const guard = vi.spyOn(guards, 'requirePlatformAdminActionAccess').mockResolvedValue({
      userId, email: null, permissions: [], roles: [], isAdmin: true, isPlatformAdmin: true, companyId: null,
    })
    try {
      await expect(approveCompanyProductionAction(form)).rejects.toMatchObject({ digest: expect.stringContaining('status=blocked') })
    } finally { guard.mockRestore() }
    expect(await rows('select state from ediel_production_state where company_id=$1', [A.company])).toEqual([{ state: 'blocked' }])
    expect(await rows('select id from ediel_production_send_approvals where company_id=$1', [A.company])).toEqual([])
  }
  const routes = async () => (await readProductionActivationOptions(A.company, REGISTRAR)).capabilities
    .find(c => c.messageFamily === 'PRODAT' && c.actorRole === 'supplier')
  expect(await approvalRoutes()).toEqual([])
  expect(await routes()).toMatchObject({ ready: false, routes: [] })
  expect(await sync({ companyId: A.company, actorUserId: REGISTRAR })).toMatchObject({ prepared: 0 })
  await db.query("update grid_owners set actor_registry_status='verified' where id=$1", [network(1).owner])
  expect(await sync({ companyId: A.company, actorUserId: APPROVER })).toMatchObject({ prepared: 1 })
  expect(await routes()).toMatchObject({ ready: false, routes: [] })
  expect(await finish()).toMatchObject({ status: 'live' })
}, 60_000)

it('a prepared profile cannot be reused when the replacement was made with an older form', async () => {
  await newApproval()
  expect(await sync({ companyId: A.company, actorUserId: APPROVER })).toMatchObject({ prepared: 1 })
  await sign(A.company, false, ['supplier|PRODAT'])
  expect(await approvalRoutes()).toEqual([])
  expect(await finish()).toMatchObject({ status: 'waiting' })
  expect(await business()).toMatchObject([{ is_production_ready: false, production_mode: 'shadow' }])
}, 60_000)

it('limits local actor conflicts to their own company and still respects global conflicts for both families', async () => {
  const utilts = await addNetwork(2, 'UTILTS')
  const selected = ['supplier|PRODAT', 'supplier|UTILTS']
  for (const { company } of [A, B]) {
    await db.query(`insert into tenant_message_capabilities(company_id,environment,message_family,message_code,direction,is_enabled,valid_from)
      values ($1,'production','UTILTS','E73','outbound',true,'2026-01-01')`, [company])
    await newApproval(company, true, selected)
    expect(await candidates(company, APPROVER)).toHaveLength(2)
  }
  const conflict = (actor: string, company: string | null, status: string) => db.query(`insert into
    actor_registry_conflicts(company_id,actor_id,conflict_type,severity,status,title,message) values ($1,$2,'test','blocking',$3,'Prov','Prov')`,
  [company, actor, status])
  for (const { actor } of [network(1), utilts]) await conflict(actor, B.company, 'open')
  expect(await candidates(A.company, APPROVER)).toHaveLength(2)
  expect(await candidates(B.company, APPROVER)).toEqual([])
  await underChange(() => db.query("update platform_actor_certificates set status='expired' where actor_id in ($1,$2)", [network(1).actor, utilts.actor]),
    async () => {
      expect(await candidates(A.company, APPROVER)).toMatchObject([{ actor: utilts.actor, family: 'UTILTS', receiverScopes: {} }])
      expect(await rows(`select v.ediel_id, v.open_blocking_conflicts, gridex_ediel_readiness.verified_grid_owner_family_v1(v,$1,
        case when v.ediel_id=$2 then 'PRODAT' else 'UTILTS' end) as allowed
        from public.actor_readiness_status v where v.ediel_id in ($2,$3) order by v.ediel_id`, [A.company, network(1).id, utilts.id]))
        .toEqual([network(1), utilts].map(x => ({ ediel_id: x.id, open_blocking_conflicts: 1, allowed: x === utilts })))
    })
  for (const company of [A.company, null]) for (const status of ['open', 'acknowledged']) {
    await underChange(async () => {
      for (const { actor } of [network(1), utilts]) await conflict(actor, company, status)
    }, async () => {
      expect(await candidates(A.company, APPROVER)).toEqual([])
      expect(await candidates(B.company, APPROVER)).toEqual([])
    })
  }
  expect(await finish(A.company, selected)).toMatchObject({ status: 'live' })
  expect(await finish(B.company, selected)).toMatchObject({ status: 'waiting' })
  expect(await business()).toMatchObject([
    { company_id: A.company, message_family: 'PRODAT', is_production_ready: true },
    { company_id: A.company, message_family: 'UTILTS', is_production_ready: true },
  ])
}, 75_000)

it.each([
  ['supplier', 'Z03', '23-DDQ-PRODAT', '23-DGI-PRODAT'],
  ['esco', 'Z13', '23-DGI-PRODAT', '23-DDQ-PRODAT'],
])('binds the outgoing %s route to the catalogue role and code on both read and write', async (role, code, application, other) => {
  if (role === 'esco') {
    await seed(db, `update tenant_actor_roles set role_code='energy_service_company' where company_id='${A.company}';
      update tenant_message_capabilities set message_code='Z13' where company_id='${A.company}' and message_family='PRODAT';
      update tenant_counterparty_relations set mandate_roles=array['energy_service_company'] where id='${A.relation}';
      update ediel_actor_settings set actor_role='energy_service_company',role='energy_service_company' where company_id='${A.company}';
      update canonical_ediel_profile_identities set actor_role='energy_service_company' where company_id='${A.company}'`)
  }
  const selection = [role + '|PRODAT']
  await newApproval(A.company, true, selection)
  const x = network(1)
  const [candidate] = await candidates(A.company, APPROVER)
  expect(candidate).toMatchObject({ role, family: 'PRODAT', codes: [code], code: null })
  for (const invalid of [other, '27-DDQ-PRODAT', '23-DDQ-PRODAT-EXTRA', '23-DDQ-E66-S']) {
    const projection = { application: invalid, ack: 'contrl_only', scope: role === 'supplier' ? 'supplier_switch' : 'metering_access' }
    expect(await rows('select public.ediel_open_verified_grid_owner_route_v1($1,$2,$3,$4,$5,$6,$7) as outcome',
      [A.company, APPROVER, FINGERPRINT, JSON.stringify(candidate), x.certificate, x.fingerprint, JSON.stringify(projection)]))
      .toEqual([{ outcome: { status: 'held' } }])
  }
  expect(await business()).toEqual([])
  expect(await sync({ companyId: A.company, actorUserId: APPROVER })).toMatchObject({ prepared: 1 })
  const finished = await finish(A.company, selection)
  expect(finished, JSON.stringify(finished)).toMatchObject({ status: 'live' })
  expect(await rows("select application_reference from ediel_route_profiles where company_id=$1 and environment='production' and message_family='PRODAT'", [A.company]))
    .toEqual([{ application_reference: application }])
}, 60_000)

it('selects only the exact application references for the authorised outbound code, role and family', async () => {
  const refs = async (role: string, family: string, code: string) => (await rows<{ refs: string[] | null }>(
    'select gridex_ediel_readiness.verified_grid_owner_applications_v1($1,$2)->$3::text as refs', [role, family, code]))[0].refs
  expect(await refs('supplier', 'PRODAT', 'Z03')).toEqual(['23-DDQ-PRODAT'])
  expect(await refs('esco', 'PRODAT', 'Z13')).toEqual(['23-DGI-PRODAT'])
  expect(await refs('supplier', 'PRODAT', 'Z13')).toBeNull()
  expect(await refs('esco', 'PRODAT', 'Z03')).toBeNull()
  expect(await refs('supplier', 'PRODAT', 'Z04')).toBeNull()
  expect(await refs('supplier', 'PRODAT', 'E73')).toBeNull()
  expect(await refs('grid_owner', 'PRODAT', 'Z03')).toBeNull()
  expect(await refs('supplier', 'UTILTS', 'E73')).toEqual(['23-DDQ-E66-S', '23-DDQ-E66-T', '23-DDQ-S02-S'])
  expect(await refs('esco', 'UTILTS', 'E73')).toEqual(['23-DGI-E66-S', '23-DGI-E66-T'])
  expect(await refs('supplier', 'UTILTS', 'Z03')).toBeNull()
  expect(await refs('esco', 'UTILTS', 'E66')).toBeNull()
})

const switchRoute = async (companyId: string, gridOwnerId: string, messageCode = 'Z03', environment = 'production') =>
  (await import('@/lib/ediel/companyRouteReadiness')).getCompanyGridOwnerRouteReadiness({
    companyId, gridOwnerId, messageFamily: 'PRODAT', messageCode, environment, normalSwitch: true,
  })
const switchAuthority = async (companyId: string, gridOwnerId: string) =>
  (await import('@/lib/grid-owners/verification')).getGridOwnerVerification(gridOwnerId, companyId, { environment: 'production', normalSwitch: true })
const switchProof = async (companyId: string, gridOwnerId: string) =>
  (await rows<{ proof: Record<string, unknown> | null }>('select public.ediel_verified_grid_owner_switch_v1($1,$2) proof',
    [companyId, gridOwnerId]))[0].proof

it('reuses an approved generic EL profile for a switch with both Z01 and Z03 enabled, never an explicit Z01 profile', async () => {
  await withZ01(false)
  const x = await verifiedOwner(44, 'both')
  const explicit = await materialize(2)
  await db.query("update grid_owners set actor_registry_status='blocked' where id=$1", [network(1).owner])
  await db.query('select gridex_registry_import.refresh_grid_owners_v1($1)', [explicit.actor])
  expect(await finish()).toMatchObject({ status: 'live' })
  const paths = await rows(`select p.id,p.message_code,p.ack_mode,cr.route_scope,cr.grid_owner_id
    from ediel_route_profiles p join communication_routes cr on cr.id=p.communication_route_id and cr.company_id=p.company_id
    where p.company_id=$1 and p.environment='production' and p.message_family='PRODAT' and p.is_production_ready`, [A.company])
  const profile = paths.find(p => p.grid_owner_id === x.owner)
  const { projectCanonicalAckMode } = await import('@/lib/ediel/ack/routeAckModeProjection')
  for (const [owner, messageCode, scope, code] of [[x.owner, 'Z03', 'supplier_switch', 'Z03'], [explicit.owner, 'Z01', 'customer_masterdata', 'Z01']] as const) {
    expect.soft(paths.find(p => p.grid_owner_id === owner)).toMatchObject({
      message_code: messageCode, route_scope: scope, ack_mode: projectCanonicalAckMode({ messageFamily: 'PRODAT', messageCode: code }),
    })
  }
  expect.soft(await switchRoute(A.company, x.owner)).toMatchObject({ company_id: A.company, message_code: 'Z03', send_ready: true,
    ediel_route_profile_id: profile?.id, platform_actor_route_id: x.route })
  const { evaluateCustomerProcessRouteReadiness } = await import('@/lib/customer-operations/customerProcessRouteReadiness')
  const operational = (owner: string) => evaluateCustomerProcessRouteReadiness({
    companyId: A.company, gridOwnerId: owner, environment: 'production', process: 'supplier_switch', emitEvents: false, normalSwitch: true,
  })
  expect(await operational(x.owner)).toMatchObject({ ready: true, blockers: [], routeProfileId: profile?.id, code: 'Z03' })
  expect(await operational(explicit.owner)).toMatchObject({ ready: false })
  expect((await switchRoute(A.company, x.owner, 'Z01'))?.send_ready).not.toBe(true)
  expect(await switchRoute(A.company, explicit.owner, 'Z01')).toMatchObject({ ediel_route_profile_id: explicit.existing?.id })
  expect(await switchRoute(A.company, explicit.owner)).toBeNull()
  expect(await switchRoute(B.company, x.owner)).toBeNull()
  expect(await switchRoute(A.company, x.owner, 'Z03', 'test')).toBeNull()
  expect(await switchRoute(A.company, x.owner, 'Z08')).toBeNull()
  expect(await rows('select technical_owner_only from grid_owners where id=$1', [x.owner])).toEqual([{ technical_owner_only: true }])
  expect(await switchProof(A.company, x.owner)).toMatchObject({ companyId: A.company, gridOwnerId: x.owner, routeProfileId: profile?.id,
    registryRouteId: x.route, capabilityFingerprint: FINGERPRINT, sourceSha256: expect.stringMatching(/^[0-9a-f]{64}$/) })
  expect(await switchProof(A.company, explicit.owner)).toBeNull()
  expect(await switchProof(B.company, x.owner)).toBeNull()
}, 90_000)

it('applies local and global switch holds after activation with distinct senders and the same grid owner', async () => {
  const x = await verifiedOwner(44, 'both')
  for (const { company } of [A, B]) {
    await newApproval(company)
    expect(await finish(company)).toMatchObject({ status: 'live' })
    expect(await switchAuthority(company, x.owner)).toMatchObject({ canStartSupplierSwitch: true })
  }
  const check = async (company: string, allowed: boolean) => {
    const verification = await switchAuthority(company, x.owner)
    expect.soft(verification?.canStartSupplierSwitch).toBe(allowed)
    if (!allowed) expect.soft(verification?.verificationStatus === 'verified' && verification.verifiedForCustomerFlow).toBe(false)
    expect.soft(Boolean((await switchRoute(company, x.owner))?.send_ready)).toBe(allowed)
  }
  for (const field of ['actor_id', 'grid_owner_id']) for (const state of ['open', 'acknowledged']) {
    await underChange(() => db.query(`insert into actor_registry_conflicts(company_id,${field},status,conflict_type,severity,title,message)
      values ($1,$2,$3,'manual','blocking','Prov','Prov')`, [B.company, field === 'actor_id' ? x.actor : x.owner, state]), async () => {
      await check(A.company, true)
      await check(B.company, false)
      await db.query('update actor_registry_conflicts set company_id=null where company_id=$1', [B.company])
      await check(A.company, false)
      await check(B.company, false)
    })
  }
  await db.query(`insert into grid_owners(company_id,platform_market_actor_id,name,owner_code,ediel_id,manual_review_required,manual_review_reason)
    values ($1,$2,'Lokalt',$3,$3,true,'Manuellt spärrad')`, [B.company, x.actor, x.id])
  await check(A.company, true)
  await check(B.company, false)
}, 120_000)

it('rechecks the code, receipt, application, tenant, certificate and source when preparing a switch', async () => {
  await newApproval()
  const x = network(1)
  await db.query(`update platform_actor_routes set metadata=metadata||'{"message_code":""}' where id=$1`, [x.route])
  const [candidate] = await candidates(A.company, APPROVER)
  expect(candidate).toMatchObject({ company: A.company, codes: ['Z03'], code: null })
  const other = await addNetwork(2)
  const projection = { application: '23-DDQ-PRODAT', scope: 'supplier_switch', ack: 'contrl_and_aperak' }
  const write = async (target = candidate, change = {}, cert = x, company = A.company) => rows(
    'select public.ediel_open_verified_grid_owner_route_v1($1,$2,$3,$4,$5,$6,$7) as outcome',
    [company, APPROVER, FINGERPRINT, JSON.stringify(target), cert.certificate, cert.fingerprint, JSON.stringify({ ...projection, ...change })])
  const held = [{ outcome: { status: 'held' } }]
  expect(await write(candidate, {}, x, B.company)).toEqual(held)
  expect(await write(candidate, {}, other)).toEqual(held)
  for (const change of [{ ack: 'contrl_only' }, { ack: 'none' }, { application: '23-DGI-PRODAT' }, { scope: 'customer_masterdata' }]) {
    expect(await write(candidate, change)).toEqual(held)
  }
  for (const [field, value] of Object.entries({ sender: B.ediel, prepared: B.route, owner: other.owner, registry: other.route, setting: B.setting })) {
    expect(await write({ ...candidate, [field]: value }), field).toEqual(held)
  }
  await underChange(() => db.query(`update platform_actor_routes set metadata=metadata||'{"message_code":"Z01"}' where id=$1`, [x.route]),
    async () => { expect(await write()).toEqual(held) })
  expect(await business()).toEqual([])
  expect(await write()).toMatchObject([{ outcome: { status: 'prepared' } }])
  expect(await finish()).toMatchObject({ status: 'live' })
}, 90_000)

it('withdraws switch proof immediately on a blocked identity, address, code, certificate, sender or profile', async () => {
  const x = await verifiedOwner(44, 'both')
  await newApproval()
  expect(await finish()).toMatchObject({ status: 'live' })
  const proof = await switchProof(A.company, x.owner)
  expect(proof).toMatchObject({ registryRouteId: x.route })
  const holds: [string, unknown][] = [
    ...ownerHolds.map(patch => [`update grid_owners set ${patch} where id=$1`, x.owner] as [string, string]),
    ["update grid_owners set manual_review_required=true,manual_review_reason='Paus' where id=$1", x.owner],
    ["update platform_market_actors set match_status='needs_review' where id=$1", x.actor],
    ["update platform_actor_certificates set fingerprint_sha256='' where actor_id=$1", x.actor],
    ["update ediel_certificates set certificate_fingerprint='' where id=$1", x.certificate],
    ["update ediel_certificates set message_type='Z01' where id=$1", x.certificate],
    ["update ediel_certificates set owner_subaddress='DEF' where id=$1", x.certificate],
    ['update platform_actor_routes set auto_send_allowed=false where id=$1', x.route],
    [`update platform_actor_routes set metadata=metadata||'{"message_code":"Z01"}' where id=$1`, x.route],
    ["update platform_actor_identifiers set is_verified=false where actor_id=$1 and identifier_type='EdielId'", x.actor],
    ["update platform_actor_identifiers set is_verified=false where actor_id=$1 and identifier_type='EdielId'", uid(21)],
    ["update ediel_route_profiles set message_code='Z01' where id=$1", proof?.routeProfileId],
    ["update ediel_route_profiles set ack_mode='contrl_only' where id=$1", proof?.routeProfileId],
    ["update ediel_route_profiles set is_enabled=false where id=$1", proof?.routeProfileId],
    ["update communication_routes set target_email='annan@annan.test' where id=$1", proof?.communicationRouteId],
  ]
  for (const [statement, id] of holds) await underChange(async () => {
    const result = await db.query(statement, [id])
    expect(result.affectedRows, statement).toBe(1)
  }, async () => {
    expect.soft(await switchProof(A.company, x.owner), statement).toBeNull()
    expect.soft((await switchAuthority(A.company, x.owner))?.canStartSupplierSwitch, statement).toBe(false)
    expect.soft((await switchRoute(A.company, x.owner))?.send_ready, statement).not.toBe(true)
  })
  expect(await switchProof(A.company, x.owner)).toEqual(proof)
}, 150_000)

it('qualifies only the actual shared or local owner of a switch and refuses a changed Ediel id', async () => {
  const x = await verifiedOwner(44)
  const own = uid(7950)
  await db.query(`insert into grid_owners(id,company_id,name,owner_code,ediel_id,platform_market_actor_id,org_number,actor_registry_status,
    verification_status,verified_for_customer_flow,prodat_ready_for_customer_flow,supplier_switch_ready)
    values ($1,$2,'Egen','egen',$3,$4,$5,'verified','verified',true,true,true)`, [own, B.company, x.id, x.actor, '55555' + x.id])
  await db.query(`update platform_actor_routes set metadata=metadata||'{"message_code":"Z03"}' where id=$1`, [x.route])
  for (const { company } of [A, B]) {
    await newApproval(company)
    expect(await finish(company)).toMatchObject({ status: 'live' })
  }
  const check = async (company: string, owner: string, allowed: boolean) => {
    expect.soft(Boolean(await switchProof(company, owner)), owner).toBe(allowed)
    expect.soft(Boolean((await switchRoute(company, owner))?.send_ready), owner).toBe(allowed)
  }
  await check(A.company, own, false)
  await check(B.company, x.owner, false)
  await check(A.company, x.owner, true)
  await check(B.company, own, true)
  await db.query("update grid_owners set ediel_id='35222' where id=$1", [own])
  await check(A.company, x.owner, true)
  await check(B.company, own, false)
  await check(B.company, x.owner, false)
}, 90_000)

it('holds a previous EL declaration after a later GAS record, including pending approval and nightly checks', async () => {
  const x = await verifiedOwner(44, 'both')
  await db.query("update grid_owners set actor_registry_status='blocked' where id=$1", [network(1).owner])
  await newApproval(A.company)
  expect(await finish(A.company)).toMatchObject({ status: 'live' })
  const before = await switchProof(A.company, x.owner)
  expect(before).toMatchObject({ registryRouteId: x.route })
  await newApproval(B.company)
  expect(await sync({ companyId: B.company, actorUserId: APPROVER })).toMatchObject({ prepared: 1 })
  const initial = await business()
  const { importPlatformActorsAction } = await import('@/app/admin/ediel/actors/actions')
  const later = async (market: string, role: string, id = x.id, org = '55555' + x.id, name = 'Provnät ' + x.id) => {
    const xml = `<CompanyListMessage><Market Code="${market}" CountryCode="SE"><Company>
      <Name>${name}</Name><Key Type="EdielId">${id}</Key><Key Type="OrgNo">${org}</Key><Role>${role}</Role>
      <EDIFACTDetails Type="PRODAT"><PartyId>${id}</PartyId><InterchangePartyId>${id}</InterchangePartyId>
      <SubAddress>ABC</SubAddress><CommunicationAddress Type="SMTP">${x.address}</CommunicationAddress>
      </EDIFACTDetails></Company></Market></CompanyListMessage>`
    const form = new FormData()
    form.set('actorImportFile', new File([xml], 'companies.xml', { type: 'application/xml' }))
    form.set('importMode', 'apply')
    form.set('confirmApply', 'IMPORTERA')
    if (id === x.id && org === '55555' + x.id && name === 'Provnät ' + x.id) {
      await importPlatformActorsAction(form)
    } else {
      // Avgränsa varje söknyckel i historiken. Gränssnittet kan redan
      // före import stoppa en motstridig organisationsuppgift.
      const { parseActorRegistryXml } = await import('@/lib/actor-registry/parseActorRegistryXml')
      const { scopeActorRegistryImport } = await import('@/lib/actor-registry/importActorRegistry')
      const actors = scopeActorRegistryImport(parseActorRegistryXml(xml)).actors
      await db.query(`with src as (select convert_to($1,'UTF8') bytes,$2::jsonb records),
        run as (insert into actor_registry_import_runs(source,source_hash) select 'companies_xml',encode(sha256(bytes),'hex') from src returning id),
        ui as (insert into platform_actor_import_runs(source) values ('companies_xml') returning id),
        stored as (insert into gridex_registry_import.batches(source_sha256,normalized_sha256,source_bytes,source_kind,actor_user_id,import_run_id,ui_run_id,result)
          select encode(sha256(bytes),'hex'),encode(sha256(convert_to(records::text,'UTF8')),'hex'),bytes,'companies_xml',$3,run.id,ui.id,'{}'
          from src,run,ui returning source_sha256)
        insert into gridex_registry_import.normalized_batches select stored.source_sha256,src.records from src,stored`,
      [xml, JSON.stringify(actors), APPROVER])
    }
    expect(await rows(`select d->>'market' market from gridex_registry_import.normalized_batches n
      cross join lateral jsonb_array_elements(n.records) d where d->>'edielId'=$1 and d->>'market'=$2 and n.source_sha256<>$3`,
      [id, market, before?.sourceSha256])).toEqual([{ market }])
  }
  const bound = async () => (await rows(`select r.message_family family,gridex_ediel_readiness.verified_grid_owner_binding_v1($1,r.id,$2) ok
    from platform_actor_routes r where actor_id=$3 and registry_market='EL' order by 1`, [A.company, x.owner, x.actor]))
  const active = [{ family: 'PRODAT', ok: true }, { family: 'UTILTS', ok: true }]
  const held = active.map(row => ({ ...row, ok: false }))
  expect(await bound()).toEqual(active)
  await underChange(() => later('GAS', 'Netowner', '34045', '5555534045', 'Andra nät'), async () => {
    expect(await bound()).toEqual(active)
    expect(await switchProof(A.company, x.owner)).toEqual(before)
  })
  for (const [market, role, id, org, name] of [
    ['GAS', 'Netowner', x.id, '5555534045', 'Andra nät'],
    ['GAS', 'Netowner', '34045', '55555' + x.id, 'Andra nät'],
    ['GAS', 'Netowner', '34045', '5555534045', 'Provnät ' + x.id],
    ['EL', 'supplier', x.id, '55555' + x.id, 'Provnät ' + x.id],
  ]) await underChange(() => later(market, role, id, org, name), async () => {
    expect.soft(await bound(), market + ' ' + id + ' ' + org + ' ' + name).toEqual(held)
    expect.soft(await switchProof(A.company, x.owner)).toBeNull()
  })
  await later('GAS', 'Netowner')
  const check = async () => {
    expect.soft(await bound()).toEqual(held)
    expect.soft(await switchProof(A.company, x.owner)).toBeNull()
    expect.soft((await switchAuthority(A.company, x.owner))?.canStartSupplierSwitch).toBe(false)
    expect.soft((await switchRoute(A.company, x.owner))?.send_ready).not.toBe(true)
    expect.soft((await candidates(B.company, APPROVER)).some(row => row.owner === x.owner)).toBe(false)
  }
  await check()
  await db.query('select gridex_recalculate_actor_readiness($1)', [x.actor])
  await db.exec(`select gridex_complete_grid_owner_readiness('manual');
    select gridex_confirm_safe_blank_route_subaddresses('nightly_backfill',null,false);
    select gridex_actor_readiness_backfill('nightly_backfill');
    select gridex_apply_actor_auto_send_readiness();`)
  await check()
  expect(await rows(`select count(*)::int n from gridex_registry_import.route_market_sources
    where route_id=$1 and source_sha256=$2 and market='EL'`, [x.route,before?.sourceSha256])).toEqual([{ n: 1 }])
  const outcome = await finish(B.company).catch(error => ({ status: String(error.message) }))
  expect(['waiting', 'verified_route_preparation_changed']).toContain(outcome.status)
  expect(await business()).toEqual(initial)
}, 120_000)

it('refuses a positive legacy Z03 view for a technical owner outside a normal production switch and after a local hold', async () => {
  const x = await verifiedOwner(44, 'both')
  await db.query(`update platform_actor_routes set metadata=metadata||'{"message_code":"Z03"}' where id=$1`, [x.route])
  await newApproval(A.company)
  expect(await finish(A.company)).toMatchObject({ status: 'live' })
  const { getGridOwnerVerification, assertGridOwnerVerifiedForSwitch } = await import('@/lib/grid-owners/verification')
  const { evaluateGridOwnerBusinessApproval } = await import('@/lib/ediel/gridOwnerBusinessApproval')
  const input = { companyId: A.company, gridOwnerId: x.owner, process: 'supplier_switch', environment: 'production' } as const
  const verify = async (active: boolean) => {
    expect(await rows(`select send_ready from gridex_company_route_readiness_v
      where company_id=$1 and grid_owner_id=$2 and environment='production' and message_code='Z03' and send_ready`,
    [A.company, x.owner])).toEqual([{ send_ready: true }])
    expect(await rows('select technical_owner_only from grid_owners where id=$1', [x.owner])).toEqual([{ technical_owner_only: true }])
    expect.soft(await getGridOwnerVerification(x.owner, A.company)).toMatchObject({ canStartSupplierSwitch: false, verifiedForCustomerFlow: false })
    expect.soft((await evaluateGridOwnerBusinessApproval(input)).businessProductionApproved).toBe(false)
    for (const normalSwitch of [true, false]) {
      const expected = active && normalSwitch
      const scope = { normalSwitch, environment: input.environment }
      const verification = await getGridOwnerVerification(x.owner, A.company, scope)
      expect.soft(verification?.canStartSupplierSwitch).toBe(expected)
      if (!expected) expect.soft(verification?.verifiedForCustomerFlow).toBe(false)
      expect.soft((await evaluateGridOwnerBusinessApproval({ ...input, normalSwitch })).businessProductionApproved).toBe(expected)
      if (!expected) await expect.soft(assertGridOwnerVerifiedForSwitch(x.owner, A.company, scope)).rejects.toThrow('grid_owner_not_verified')
    }
  }
  expect(await switchProof(A.company, x.owner)).toMatchObject({ registryRouteId: x.route })
  await verify(true)
  const { evaluateCustomerProcessRouteReadiness } = await import('@/lib/customer-operations/customerProcessRouteReadiness')
  for (const name of ['Prov Gas', 'Prov Industri']) await underChange(
    () => db.query('update grid_owners set name=$2 where id=$1', [x.owner, name]), async () => {
      expect(await evaluateGridOwnerBusinessApproval({ ...input, normalSwitch: true })).toMatchObject({
        businessProductionApproved: false, processRelevant: false,
      })
      expect(await evaluateCustomerProcessRouteReadiness({ ...input, normalSwitch: true, emitEvents: false })).toMatchObject({
        ready: false, blockers: [{ code: 'actor_scope_not_production_customer_flow' }],
      })
    })
  await db.query(`insert into actor_registry_conflicts(company_id,grid_owner_id,status,conflict_type,severity,title,message)
    values ($1,$2,'acknowledged','manual','blocking','Prov','Prov')`, [A.company,x.owner])
  expect(await switchProof(A.company, x.owner)).toBeNull()
  await verify(false)
}, 90_000)

it('uses the governing SQL mandate, including a contract bound only by customer_site_id, without reviving an older mandate', async () => {
  const { resolveAuthorizationForOperation } = await import('@/lib/customer-operations/customerSiteProcessContext')
  // Samma registrering som vid installation av processjournalen. Enbart schemat har inga sådana rader.
  await db.exec(`insert into gridex_correction_process.epochs(table_name)
    select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid
    where t.tgname='e035_process_after_write' on conflict do nothing`)
  const customer = uid(7801), contract = uid(7802), site = uid(7803), poa = uid(7804), document = uid(7805)
  await seed(db, `
    insert into customer_contracts(id,company_id,customer_id,customer_site_id,site_id,status,signed_at)
      values ('${contract}','${A.company}','${customer}','${site}',null,'signed',now()-interval '2 days');
    insert into powers_of_attorney(id,company_id,customer_id,site_id,contract_id,scope,signed_scope_snapshot,status,accepted_at,signed_at,created_at)
      values ('${poa}','${A.company}','${customer}','${site}','${contract}','supplier_switch','["supplier_switch"]','signed',now()-interval '1 day',now()-interval '1 day',now()-interval '1 day');
    insert into customer_authorization_documents(id,company_id,customer_id,site_id,power_of_attorney_id,customer_contract_id,status,file_path)
      values ('${document}','${A.company}','${customer}','${site}','${poa}','${contract}','active','syntetiskt');
    insert into authorization_scopes(company_id,customer_id,authorization_document_id,status,covers_current_supplier_contract)
      values ('${A.company}','${customer}','${document}','active',true)`)
  const { signedSwitchStart } = await import('@/lib/operations/switchStartIntent')
  const { normalSupplierSwitch } = await import('@/lib/grid-owners/verifiedSupplierSwitch')
  const { supabaseService } = await import('@/lib/supabase/service')
  for (const process of ['supplier_switch','move_in','move_out','takeover']) {
    await seed(db,`update customer_contracts set requested_start_mode='specific_date', requested_start_date='2027-01-21',
      metadata=jsonb_build_object('process_type','${process}') where id='${contract}'`)
    const selected = await signedSwitchStart(supabaseService, { companyId:A.company,customerId:customer,siteId:site,pointId:uid(7806) })
    expect(selected?.contract).toMatchObject({ id:contract, metadata:{ process_type:process } })
    expect(normalSupplierSwitch({ request_type:'switch' },{},selected?.contract)).toBe(process==='supplier_switch')
  }
  const authorize = () => resolveAuthorizationForOperation({
    companyId: A.company, customerId: customer, contractId: contract, siteId: site, requiredScope: 'supplier_switch',
    technicalSwitch: { pointId: null, contractPointId: null },
  })
  const grant = async () => (await rows('select gridex_supplier_switch_power_of_attorney_v1($1,$2) grant_id', [A.company, contract]))[0].grant_id
  expect(await grant()).toBe(poa)
  const positive = await authorize()
  expect(positive, JSON.stringify(positive)).toMatchObject({ allowed: true, powerOfAttorneyId: poa, authorizationId: document })
  for (const patch of [`signed_scope_snapshot='["meter_data"]'`, "accepted_at=now()+interval '1 hour'", 'contract_id=null',
    `site_id='${uid(7899)}',customer_site_id='${site}'`, `contract_id='${uid(7899)}',customer_contract_id='${contract}'`,
    `metering_point_id='${uid(7899)}'`]) {
    await underChange(() => seed(db, `update powers_of_attorney set ${patch} where id='${poa}'`), async () => {
      expect(await grant(), patch).toBeNull()
      expect(await authorize(), patch).toMatchObject({ allowed: false })
    })
  }
  await seed(db, `insert into powers_of_attorney(company_id,customer_id,customer_site_id,customer_contract_id,scope,signed_scope_snapshot,status,revoked_at)
    values ('${A.company}','${customer}','${site}','${contract}','supplier_switch','[]','revoked',now())`)
  expect(await grant()).toBeNull()
  expect(await authorize()).toMatchObject({ allowed: false })
}, 30_000)

it.each([true, false])('preserves actual EL evidence for an individually approved, manually materialized Z03 with technical flag=%s', async technical => {
  await newApproval()
  expect(await finish()).toMatchObject({ status: 'live' })
  const x = await verifiedOwner(44, 'both')
  await db.query(`update platform_actor_routes set metadata=metadata||'{"message_code":"Z03"}' where id=$1`, [x.route])
  await db.query('update grid_owners set technical_owner_only=$2 where id=$1', [x.owner, technical])
  const { materializeCompanyGridOwnerRoute } = await import('@/lib/ediel/routeMaterializer')
  const { approveRouteProfileForProduction } = await import('@/lib/ediel/routeProfileProductionReadiness')
  const materialize = () => materializeCompanyGridOwnerRoute({ companyId: A.company, gridOwnerId: x.owner, platformActorRouteId: x.route,
    messageFamily: 'PRODAT', messageCode: 'Z03', environment: 'production', actorUserId: APPROVER })
  const written = await materialize()
  expect(written, JSON.stringify(written)).toMatchObject({ status: 'materialized' })
  const id = written.edielRouteProfileId!
  const evidence = async () => (await rows(`select p.environment_type,p.is_test_route,p.mailbox,p.receiver_source,p.transport_security_mode,
      p.is_production_ready,p.is_enabled,p.production_mode,p.route_version,p.security_policy_status,
      c.auth_config->>'sender_settings_id' sender,m.metadata->>'platform_market_actor_id' actor,
      p.metadata->>'sourceSha256'=s.source_sha256 and c.auth_config->>'sourceSha256'=s.source_sha256 and m.metadata->>'sourceSha256'=s.source_sha256 as source
    from ediel_route_profiles p join communication_routes c on c.id=p.communication_route_id and c.company_id=p.company_id
    join company_market_party_routes m on m.route_profile_id=p.id and m.company_id=p.company_id and m.communication_route_id=c.id
    join gridex_registry_import.route_market_current s on s.route_id=m.platform_actor_route_id where p.company_id=$1 and p.id=$2`, [A.company,id]))[0]
  expect.soft(await evidence()).toMatchObject({ environment_type:'production',is_test_route:false,mailbox:SHARED_ADDRESS,
    receiver_source:'fixed_counterparty',transport_security_mode:'required_encrypted',is_production_ready:false,
    sender:A.setting,actor:x.actor,source:true })
  expect(await switchProof(A.company, x.owner)).toBeNull()
  await underChange(() => seed(db,`update ediel_actor_settings set production_send_lock_enabled=true, first_production_send_approved=false
    where company_id='${A.company}' and id='${A.setting}'`), async () => {
    expect((await approveRouteProfileForProduction({ routeProfileId:id, actorUserId:APPROVER })).blockers)
      .toContainEqual(expect.objectContaining({ code: 'production_send_locked' }))
    expect(await switchProof(A.company, x.owner)).toBeNull()
  })
  const check = await approveRouteProfileForProduction({ routeProfileId:id, actorUserId:APPROVER })
  expect(check.blockers).toEqual([])
  expect(await switchProof(A.company, x.owner), JSON.stringify(await evidence())).toMatchObject({ registryRouteId:x.route, routeProfileId:id })
  expect(await switchProof(B.company, x.owner)).toBeNull()
  const opened = await evidence()
  expect(await materialize()).toMatchObject({ status: 'materialized', edielRouteProfileId:id })
  expect(await evidence()).toEqual(opened)
  for (const change of [
    `update ediel_route_profiles set is_enabled=false where company_id='${A.company}' and id='${id}'`,
    `update communication_routes set is_active=false where company_id='${A.company}' and id='${written.communicationRouteId}'`,
    `update company_market_party_routes set active=false where company_id='${A.company}' and id='${written.companyMarketPartyRouteId}'`,
    `update ediel_route_profiles set metadata=metadata-'sourceSha256' where company_id='${A.company}' and id='${id}'`,
  ]) {
    await underChange(() => seed(db,change), async () => {
      const held = await evidence()
      expect(await materialize(), change).toMatchObject({ status: 'blocked' })
      expect(await evidence()).toEqual(held)
      expect(await switchProof(A.company, x.owner)).toBeNull()
    })
  }
}, 90_000)

it.each([false, true])('requires current proof for an imported nontechnical owner with explicit Z03=%s', async explicit => {
  const x = await verifiedOwner(44, 'both')
  await db.query('update grid_owners set technical_owner_only=false where id=$1', [x.owner])
  if (explicit) await db.query(`update platform_actor_routes set metadata=metadata||'{"message_code":"Z03"}' where id=$1`, [x.route])
  await newApproval()
  expect(await finish()).toMatchObject({ status: 'live' })
  const { getGridOwnerVerification } = await import('@/lib/grid-owners/verification')
  const { evaluateGridOwnerBusinessApproval } = await import('@/lib/ediel/gridOwnerBusinessApproval')
  const { evaluateCustomerProcessRouteReadiness } = await import('@/lib/customer-operations/customerProcessRouteReadiness')
  const input = { companyId: A.company, gridOwnerId: x.owner, process: 'supplier_switch', environment: 'production', emitEvents: false } as const
  const verify = async (allowed: boolean) => {
    expect(Boolean(await switchProof(A.company, x.owner))).toBe(allowed)
    for (const normalSwitch of [true,false]) {
      const expected = allowed && normalSwitch
      const result = await getGridOwnerVerification(x.owner, A.company, { normalSwitch, environment: input.environment })
      expect.soft(result?.canStartSupplierSwitch).toBe(expected)
      if (!expected) expect.soft(result?.verifiedForCustomerFlow).toBe(false)
      expect.soft((await evaluateGridOwnerBusinessApproval({ ...input, normalSwitch })).businessProductionApproved).toBe(expected)
      expect.soft((await evaluateCustomerProcessRouteReadiness({ ...input, normalSwitch })).ready).toBe(expected)
    }
  }
  await verify(true)
  await underChange(() => db.query(`insert into actor_registry_conflicts(company_id,grid_owner_id,status,conflict_type,severity,title,message)
    values ($1,$2,'acknowledged','manual','blocking','Prov','Prov')`, [A.company, x.owner]), () => verify(false))
  await underChange(() => db.query(`insert into grid_owners(company_id,platform_market_actor_id,name,owner_code,ediel_id,manual_review_required,manual_review_reason)
    values ($1,$2,'Lokalt',$3,$3,true,'Manuellt spärrad')`, [A.company,x.actor,x.id]), () => verify(false))
}, 90_000)

it.each([true, false])('keeps an older unidentified local hold on its own company, before opening=%s', async before => {
  const { evaluateGridOwnerBusinessApproval } = await import('@/lib/ediel/gridOwnerBusinessApproval')
  const { getGridOwnerVerification } = await import('@/lib/grid-owners/verification')
  const { intakeGridOwnerEdielId } = await import('@/lib/grid-owners/platformGridOwnerResolver')
  const x = await verifiedOwner(47,'both')
  const hold = async () => db.query(`insert into grid_owners(company_id,name,org_number,owner_code,manual_review_required,manual_review_reason)
    values ($1,$2,$3,'older-local-owner',true,'Lokal spärr')`, [A.company,'PROVNÄT '+x.id+' AB','555553-4047'])
  if (before) await hold()
  for (const { company } of [A,B]) {
    await newApproval(company)
    expect(await finish(company)).toMatchObject({ status: 'live' })
  }
  const routeOwners = async () => (await business()).filter(row => row.receiver_ediel_id===x.id && row.is_production_ready)
    .map(row => row.company_id).sort()
  const verify = async (companyId: string, approved: boolean) => {
    const input = { companyId,gridOwnerId:x.owner,process:'supplier_switch',environment:'production',normalSwitch:true } as const
    expect.soft(await intakeGridOwnerEdielId(companyId,x.owner)).toBe(approved ? x.id : null)
    expect.soft(Boolean(await switchProof(companyId,x.owner))).toBe(approved)
    expect.soft((await evaluateGridOwnerBusinessApproval(input)).businessProductionApproved).toBe(approved)
    expect.soft((await getGridOwnerVerification(x.owner,companyId,input))?.canStartSupplierSwitch).toBe(approved)
  }
  expect.soft(await routeOwners()).toEqual(before ? [B.company] : [A.company,B.company].sort())
  if (!before) {
    await verify(A.company,true)
    await hold()
  }
  await verify(A.company,false)
  await verify(B.company,true)
  const checkA = async (approval: boolean) => {
    expect.soft(await intakeGridOwnerEdielId(A.company,x.owner)).toBe(approval ? x.id : null)
    expect.soft(Boolean(await switchProof(A.company,x.owner))).toBe(approval)
  }
  if (before) {
    expect(await sync({ companyId:A.company })).toMatchObject({ opened:0 })
    expect(await routeOwners()).toEqual([B.company])
  } else {
    for (const patch of [
      "org_number=null",
      "name='Annat namn'",
      "name='Annat namn',organization_number=org_number,org_number=null",
      "name='Annat namn',ediel_id='34123'",
      "name='Annat namn',ediel_id='34123',platform_market_actor_id='"+network(1).actor+"'",
    ]) {
      await underChange(() => db.query(`update grid_owners set ${patch} where company_id=$1 and owner_code='older-local-owner'`, [A.company]),
        () => checkA(false))
    }
    await underChange(() => db.query("update grid_owners set environment='test' where company_id=$1 and owner_code='older-local-owner'", [A.company]),
      () => checkA(true))
  }
}, 120_000)

it('distinguishes two source-verified Ediel identities with different names and the same organisation number', async () => {
  const { applyActorRegistryRecords } = await import('@/lib/actor-registry/importActorRegistry')
  const { parseActorRegistryXml } = await import('@/lib/actor-registry/parseActorRegistryXml')
  const { intakeGridOwnerEdielId } = await import('@/lib/grid-owners/platformGridOwnerResolver')
  const twins = [48,49]
  const org = '5555534048'
  for (const n of twins) {
    const x = await addNetwork(n)
    await seed(db,`update platform_market_actors set org_number='${org}' where id='${x.actor}';
        update grid_owners set org_number='${org}',organization_number='${org}',verification_status='verified' where id='${x.owner}'`)
  }
  const xml = `<CompanyListMessage><Market Code="EL" CountryCode="SE">${twins.map(n => {
    const x = network(n)
    return `<Company><Name>Nät ${n}</Name><Key Type="EdielId">${x.id}</Key><Key Type="OrgNo">${org}</Key><Role>DSO</Role>
      <EDIFACTDetails Type="PRODAT"><PartyId>${x.id}</PartyId><InterchangePartyId>${x.id}</InterchangePartyId>
      <SubAddress>PRODAT</SubAddress><CommunicationAddress Type="smtp">${x.address}</CommunicationAddress>
      </EDIFACTDetails></Company>`
  }).join('')}</Market></CompanyListMessage>`
  const applied = await applyActorRegistryRecords({ actorUserId:APPROVER,sourceBytes:xml,sourceKind:'companies_xml',
    sourceFilename:'Companies.xml',actors:parseActorRegistryXml(xml) })
  expect(applied.routeIds.sort()).toEqual(twins.map(n=>network(n).route))
  for (const n of twins) {
    const x = network(n)
    expect(await rows("select gridex_registry_import.route_source_v1($1) as proof",[x.route])).toMatchObject([
      { proof:{ status:'source_qualified',market:'EL',legalEdielId:x.id } },
    ])
    expect(await rows('select * from gridex_ediel_readiness.verified_grid_owner_switch_targets_v1($1,$2)', [A.company,x.owner]))
      .toMatchObject([{ grid_owner_id:x.owner,platform_actor_id:x.actor,registry_route_id:x.route }])
    expect.soft(await intakeGridOwnerEdielId(A.company,x.owner)).toBe(x.id)
  }
  await newApproval()
  expect(await finish()).toMatchObject({ status:'live' })
  for (const n of twins) {
    const x = network(n)
    expect.soft(await switchProof(A.company,x.owner)).toMatchObject({ registryRouteId:x.route })
  }
  const first = network(48), second = network(49)
  // En egen, verifierad rad för nät 49 är fortfarande inte en rad för nät 48.
  await underChange(() => db.query(`insert into grid_owners(company_id,name,owner_code,ediel_id,platform_market_actor_id,
      org_number,actor_registry_status,verification_status,verified_for_customer_flow,prodat_ready_for_customer_flow,supplier_switch_ready)
      values ($1,'Nät 49','lokal-49',$2,$3,$4,'verified','verified',true,true,true)`,
  [A.company, second.id, second.actor, org]), async () => {
    expect(await intakeGridOwnerEdielId(A.company,first.owner)).toBe(first.id)
    expect(await switchProof(A.company,first.owner)).toMatchObject({ registryRouteId:first.route })
    expect(await intakeGridOwnerEdielId(A.company,second.owner)).toBeNull()
    expect(await switchProof(A.company,second.owner)).toBeNull()
  })
  // Utan entydig identitet får ett påstått separat id inte lösa spärren.
  for (const change of [
    () => db.query("update grid_owners set name='Nät 48 AB' where id=$1", [second.owner]),
    () => db.query("update grid_owners set organization_number='5555555555' where id=$1", [second.owner]),
    () => db.query("update platform_actor_identifiers set is_verified=false where actor_id=$1 and identifier_type='EdielId'", [second.actor]),
  ]) await underChange(change, async () => {
    expect(await intakeGridOwnerEdielId(A.company,first.owner)).toBeNull()
    expect(await switchProof(A.company,first.owner)).toBeNull()
  })
}, 120_000)

const escoSetting = uid(7350)
const paired = ['supplier|PRODAT', 'esco|PRODAT']
async function bothRoles() {
  await seed(db, `
    update ediel_actor_settings set application_reference='23-DDQ-PRODAT',default_application_reference='23-DDQ-PRODAT' where id='${A.setting}';
    insert into tenant_actor_roles(company_id,environment,actor_id,role_code,valid_from)
      values ('${A.company}','production','${A.actor}','energy_service_company','2026-01-01');
    insert into tenant_message_capabilities(company_id,environment,message_family,message_code,direction,is_enabled,valid_from)
      select '${A.company}','production','PRODAT',code,'outbound',true,'2026-01-01' from unnest(array['Z13','Z18']) code;
    insert into ediel_message_profiles(id,rule_pack_id,message_code,transaction_subtype,direction,business_process,profile_key,profile,is_enabled)
      values ('${uid(7351)}','${PACK}','Z18','V','outbound','x','end','{"reasonForTransaction":"S17"}',true);
    update tenant_counterparty_relations set mandate_roles=array['electricity_supplier','energy_service_company'] where id='${A.relation}';
    insert into ediel_actor_settings(id,company_id,environment,actor_name,role,actor_role,ediel_id,actor_ediel_id,is_active,application_reference,default_application_reference)
      values ('${escoSetting}','${A.company}','production','Bolag','energy_service_company','energy_service_company','${A.ediel}','${A.ediel}',true,'23-DGI-PRODAT','23-DGI-PRODAT');
    insert into canonical_ediel_profile_identities(company_id,environment,actor_role,profile_id,bound_by)
      values ('${A.company}','production','energy_service_company','${escoSetting}','${APPROVER}');`)
  await newApproval(A.company, true, paired)
}

it('keeps separate PRODAT roles, one verified EL source and unchanged acknowledgements from preparation to activation', async () => {
  await seed(db,`update platform_actor_routes set auto_send_allowed=false where id='${network(1).route}'`)
  const x = await verifiedOwner(45)
  await bothRoles()
  const targets = await candidates(A.company, APPROVER)
  expect(targets).toHaveLength(2)
  expect(targets).toEqual(expect.arrayContaining([
    expect.objectContaining({role:'esco',codes:['Z13','Z18'],code:null,setting:escoSetting}),
    expect.objectContaining({role:'supplier',codes:['Z03'],code:null,setting:A.setting}),
  ]))
  const result = await sync({companyId:A.company,actorUserId:APPROVER})
  expect(result).toMatchObject({prepared:2,failed:0,held:0})
  const finished = await finish(A.company, paired)
  expect(finished,JSON.stringify(finished)).toMatchObject({status:'live'})
  expect(await rows(`select p.actor_setting_id,p.application_reference,p.message_code,p.ack_mode,cr.route_scope,p.receiver_certificate_id
    from ediel_route_profiles p join communication_routes cr on cr.id=p.communication_route_id and cr.company_id=p.company_id
    where p.company_id=$1 and p.environment='production' and p.production_mode='live' and p.is_production_ready
      and p.message_family='PRODAT' and p.metadata->>'platform_actor_route_id'=$2 and p.tls_required and p.encryption_mode='smime'
    order by p.application_reference`, [A.company,x.route])).toEqual([
      {actor_setting_id:A.setting,application_reference:'23-DDQ-PRODAT',message_code:'Z03',ack_mode:'contrl_and_aperak',route_scope:'supplier_switch',receiver_certificate_id:x.certificate},
      {actor_setting_id:escoSetting,application_reference:'23-DGI-PRODAT',message_code:null,ack_mode:'contrl_and_aperak',route_scope:'metering_access',receiver_certificate_id:x.certificate},
    ])
  expect(await switchProof(A.company, x.owner)).toMatchObject({
    companyId: A.company, gridOwnerId: x.owner, registryRouteId: x.route, applicationReference: '23-DDQ-PRODAT',
    routeReadiness: { message_code: 'Z03', sender_settings_id: A.setting },
  })
  expect(await switchProof(B.company, x.owner)).toBeNull()
  // Endast intern verifiering efter att uppdragskontrollen har returnerat sitt bevis.
  const readBound = async (basis: Record<string,unknown>) => (await rows<{proof:Record<string,unknown>|null}>(
    "select gridex_service_permission.verified_route_v1($1::jsonb) as proof",[JSON.stringify(basis)],
  ))[0].proof
  for (const code of ['Z13','Z18']) {
    const basis = {companyId:A.company, assignmentId:uid(7352),permissionId:uid(7353),status:'authorized',
      environment:'production',code,legalSenderId:A.ediel,providerActorId:A.actor,legalReceiverId:x.id,dsoActorId:x.actor}
    const proof = await readBound(basis)
    expect(proof).toMatchObject({
      companyId:A.company, assignmentId:basis.assignmentId, permissionId:basis.permissionId, registryRouteId:x.route,
      gridOwnerId:x.owner, dsoActorId:x.actor, applicationReference:'23-DGI-PRODAT', messageCode:code, ackMode:'contrl_and_aperak',
      senderSettingId:escoSetting, receiver:x.id,
    })
    if (!proof) throw new Error('proof missing')
    // Här prövas bara den privata vägbindningen med ett syntetiskt
    // ursprung. De vanliga uppdragskontrollerna körs i egna prov.
    await underChange(async () => {
      await seed(db,`insert into public.ediel_message_intents(id,company_id,environment,message_family,message_code,business_process,
          sender_ediel_id,receiver_ediel_id,application_reference,interchange_reference,message_reference,idempotency_key,
          route_profile_id,communication_route_id)
        values ('${uid(7391)}','${A.company}','production','PRODAT','${code}','metering_permission',
          '${A.ediel}','${x.id}','23-DGI-PRODAT','1133','1','isolated-service-route','${proof.routeProfileId}','${proof.communicationRouteId}');
        insert into public.ediel_messages(id,company_id,direction,environment,message_family,message_code,receiver_ediel_id,
           application_reference,route_profile_id,communication_route_id,test_flag)
        values ('${uid(7392)}','${A.company}','outbound','production','PRODAT','${code}','${x.id}',
           '23-DGI-PRODAT','${proof.routeProfileId}','${proof.communicationRouteId}',0)`)
      await db.exec(`create temp table isolated_binding (like gridex_service_permission.origins);
        create trigger bind_route before insert on isolated_binding
        for each row execute function gridex_service_permission.bind_verified_route_v1()`)
      await db.query(`insert into isolated_binding(intent_id,company_id,assignment_id,permission_id,actor_user_id,
         message_code,command_key,basis,message_id,created_at)
         values ($1,$2,$3,$4,$5,$6,'isolated-service',$7,$8,now())`,
      [uid(7391),A.company,basis.assignmentId,basis.permissionId,APPROVER,code,JSON.stringify(basis),uid(7392)])
      await seed(db,`insert into gridex_service_permission.origins select * from isolated_binding`)
    },async () => {
      const current = () => db.query('select gridex_service_permission.require_route_current_v1($1,$2,$2)',[A.company,uid(7392)])
      await current()
      for (const change of [
        `update company_market_party_routes set metadata=jsonb_set(metadata,'{applicationReference}','"23-DDQ-PRODAT"')
            where route_profile_id='${proof.routeProfileId}'`,
        `update communication_routes set auth_config=jsonb_set(auth_config,'{application_reference}','"23-DDQ-PRODAT"')
            where id='${proof.communicationRouteId}'`,
        `insert into gridex_registry_import.route_market_sources(route_id,actor_id,market,source_sha256,record_sha256,wire_tuple)
           select route_id,actor_id,market,repeat('a',64),record_sha256,wire_tuple from gridex_registry_import.route_market_sources
           where route_id='${x.route}' and source_sha256='${proof.sourceSha256}';
          update company_market_party_routes set metadata=jsonb_set(metadata,'{sourceSha256}',to_jsonb(repeat('a',64)))
            where route_profile_id='${proof.routeProfileId}'`,
        `update ediel_message_intents set payload=jsonb_build_object('sourcePermissionBasis','{}'::jsonb) where id='${uid(7391)}';
          update ediel_messages set intent_id='${uid(7391)}' where id='${uid(7392)}';
          delete from gridex_service_permission.origins where message_id='${uid(7392)}'`,
        `update ediel_messages set communication_route_id='${uid(7393)}' where id='${uid(7392)}'`,
        `update ediel_messages set route_profile_id=null where id='${uid(7392)}'`,
        `update ediel_messages set receiver_ediel_id='${network(2).id}' where id='${uid(7392)}'`,
        `update ediel_route_profiles set route_version=route_version+1 where id='${proof.routeProfileId}'`,
        `update ediel_route_profiles set tls_required=false where id='${proof.routeProfileId}'`,
        `update ediel_actor_settings set is_active=false where id='${escoSetting}'`,
        `update tenant_counterparty_relations set mandate_roles=array['electricity_supplier'] where id='${A.relation}'`,
        `update ediel_certificates set valid_to=now()-interval '1 hour' where id='${x.certificate}'`,
      ]) await underChange(() => seed(db,change), async () => {
        await expect(current(),change).rejects.toThrow('ediel_permission_route_stale')
      })
      await current()
    })
    for (const change of [{companyId:B.company},{code:'Z03'},{status:'held'},{environment:'test'}, {providerActorId:B.actor},
      {legalSenderId:B.ediel},{legalReceiverId:network(2).id},{dsoActorId:network(2).actor}]) {
      expect(await readBound({...basis,...change}),JSON.stringify(change)).toBeNull()
    }
    for (const change of [
      `update ediel_actor_settings set application_reference='23-DDQ-PRODAT',default_application_reference='23-DDQ-PRODAT' where id='${escoSetting}'`,
      `update platform_actor_routes set registry_market=null where id='${x.route}'`,
      `update ediel_route_profiles set metadata=jsonb_set(metadata,'{sourceSha256}',to_jsonb(repeat('0',64))) where id='${proof?.routeProfileId}'`,
      `update ediel_certificates set valid_to=now()-interval '1 hour' where id='${x.certificate}'`,
    ]) await underChange(() => seed(db,change), async () => { expect(await readBound(basis),change).toBeNull() })
  }
  expect(await candidates(A.company,null)).toHaveLength(0)
  expect(await business()).toHaveLength(2)
}, 60_000)

it.each(['supplier', 'esco'])('never adopts, duplicates or redirects the other role when %s is prepared first', async first => {
  await bothRoles()
  const x = network(1)
  const initial = await candidates(A.company, APPROVER)
  const target = initial.find(v => v.role === first)!
  const other = initial.find(v => v.role !== first)!
  const projection = (role: unknown) => ({
    application: role === 'esco' ? '23-DGI-PRODAT' : '23-DDQ-PRODAT',
    scope: role === 'esco' ? 'metering_access' : 'supplier_switch',
    ack: 'contrl_and_aperak',
  })
  const open = async (item: typeof target, overrides = {}) => (await rows<{outcome: {status:string}}>(
    'select public.ediel_open_verified_grid_owner_route_v1($1,$2,$3,$4,$5,$6,$7) as outcome',
    [A.company, APPROVER, FINGERPRINT, JSON.stringify(item), x.certificate, x.fingerprint, JSON.stringify({...projection(item.role),...overrides})],
  ))[0].outcome.status
  expect(await open(target, {scope:projection(other.role).scope})).toBe('held')
  expect(await open(target, {ack:'contrl_only'})).toBe('held')
  expect(await open({...target,company:B.company})).toBe('held')
  expect(await open({...target,setting:other.setting})).toBe('held')
  await underChange(() => seed(db,`update ediel_actor_settings set application_reference=null,default_application_reference=null where id='${target.setting}'`),
    async () => { expect(await open(target)).toBe('held') })
  expect(await open(target)).toBe('prepared')
  expect(await open(target)).toBe('held')
  const locked = await business()
  expect(locked).toHaveLength(1)
  for (const change of [
    `update platform_actor_routes set registry_market=null where id='${x.route}'`,
    `update platform_actor_routes set communication_address='ny@example.test' where id='${x.route}'`,
    `update platform_actor_routes set auto_send_allowed=false where id='${x.route}'`,
    `update ediel_certificates set valid_to=now()-interval '1 hour' where id='${x.certificate}'`,
    `update ediel_route_profiles set metadata=jsonb_set(metadata,'{sourceSha256}',to_jsonb(repeat('0',64))) where id='${locked[0].id}'`,
    `update ediel_route_profiles set metadata=jsonb_set(metadata,'{actor_setting_id}',to_jsonb('${other.setting}'::text)) where id='${locked[0].id}'`,
    `update ediel_route_profiles set is_enabled=false where id='${locked[0].id}'`,
    `update ediel_actor_settings set application_reference='${projection(first).application}',default_application_reference='${projection(first).application}' where id='${other.setting}'`,
    `update communication_routes set target_email='annat@example.test' where grid_owner_id='${x.owner}'`,
    `update company_market_party_routes set active=false where route_profile_id='${locked[0].id}'`,
  ]) {
    await underChange(() => seed(db,change), async () => {
      expect(await open(other),change).toBe('held')
      expect(await business(),change).toHaveLength(1)
    })
  }
  expect(await business()).toEqual(locked)
  await underChange(() => seed(db,`update ediel_actor_settings set application_reference=null,default_application_reference=null where id='${target.setting}'`),
    async () => { expect(await open(other)).toBe('held') })
  expect(await open(other)).toBe('prepared')
  expect(await open(other)).toBe('held')
  await db.exec('savepoint duplicate')
  try {
    await expect(seed(db, `insert into public.ediel_route_profiles
      select (jsonb_populate_record(p,jsonb_build_object('id',gen_random_uuid()))).*
       from public.ediel_route_profiles p where p.id='${locked[0].id}'`))
      .rejects.toMatchObject({code:'23P01',constraint:'ediel_route_profiles_platform_actor_role_excl'})
  } finally { await db.exec('rollback to savepoint duplicate; release savepoint duplicate') }
  expect(await business()).toHaveLength(2)
}, 60_000)

it('öppnar den nya vägen för båda rollerna när nätägaren byter adress, och byten går till den nya vägen', async () => {
  await seed(db,`update platform_actor_routes set auto_send_allowed=false where id='${network(1).route}'`)
  const x = await verifiedOwner(45), moved = uid(7802)
  await bothRoles()
  await sync({ companyId: A.company, actorUserId: APPROVER })
  expect(await finish(A.company, paired)).toMatchObject({ status: 'live' })
  const before = await companyStates()
  // Nätägarens verifiering skriver adressen och vilka registerrader den gäller. Innan den gäller den nya raden öppnas inget.
  await moveNetwork(45, moved, 'ny@motpart.example', x.route)
  expect(await sync()).toMatchObject({ opened: 0, failed: 0 })
  expect((await routesTo(45)).filter(row => row.registry === moved)).toEqual([])
  await seed(db, `update grid_owners set communication_email='ny@motpart.example',actor_registry_status='verified',verified_for_customer_flow=true,verification_metadata=verification_metadata||'{"verified_registry_routes":["${moved}"]}' where id='${x.owner}'`)
  await db.query('select gridex_registry_import.refresh_grid_owners_v1($1)', [x.actor])
  expect(await sync()).toMatchObject({ opened: 2, held: 0, failed: 0 })
  expect((await routesTo(45)).filter(row => row.open && row.family === 'PRODAT')).toEqual([1, 2].map(() => ({ family: 'PRODAT', registry: moved, address: 'ny@motpart.example', open: true, mode: 'live' })))
  expect((await routesTo(45)).filter(row => row.open && row.registry === x.route)).toEqual([])
  expect(await switchProof(A.company, x.owner)).toMatchObject({ registryRouteId: moved, routeReadiness: { message_code: 'Z03', sender_settings_id: A.setting } })
  expect(await companyStates()).toEqual(before)
}, 60_000)

it('öppnar den nya vägen för begäran om mätvärden när nätägaren byter adress', async () => {
  await addNetwork(2, 'UTILTS')
  await approveFully(db, [GRIDEX], 'UTILTS')
  const selection = ['supplier|PRODAT', 'supplier|UTILTS'], moved = uid(7802)
  await newApproval(GRIDEX, true, selection)
  await sync({ companyId: GRIDEX, actorUserId: APPROVER })
  expect(await finish(GRIDEX, selection)).toMatchObject({ status: 'live' })
  const before = await companyStates()
  await moveNetwork(2, moved, 'ny@motpart.example')
  expect(await sync()).toMatchObject({ opened: 1, held: 0, failed: 0 })
  expect((await routesTo(2, GRIDEX)).filter(row => row.open)).toEqual(['EDIEL_ACK', 'UTILTS'].map(family => ({ family, registry: moved, address: 'ny@motpart.example', open: true, mode: 'live' })))
  expect(await companyStates()).toEqual(before)
}, 60_000)

it('keeps an explicit DGI registry declaration exclusive to the metering role and rejects stale source proof', async () => {
  await bothRoles()
  const x = network(1)
  await seed(db,`
    update platform_actor_routes set application_reference='23-DGI-PRODAT' where id='${x.route}';
    update gridex_registry_import.route_market_sources src set wire_tuple=gridex_registry_import.route_tuple_v1(r)
      from platform_actor_routes r where r.id='${x.route}' and src.route_id=r.id;`)
  expect(await candidates(A.company,APPROVER)).toMatchObject([{role:'esco',application:'23-DGI-PRODAT',code:null}])
  expect(await sync({companyId:A.company,actorUserId:APPROVER})).toMatchObject({prepared:1,held:0})
  expect(await rows("select actor_setting_id,application_reference from ediel_route_profiles where company_id=$1 and environment='production'", [A.company]))
    .toEqual([{actor_setting_id:escoSetting,application_reference:'23-DGI-PRODAT'}])
  await seed(db,`update platform_actor_routes set application_reference=null where id='${x.route}'`)
  expect(await candidates(A.company,APPROVER)).toEqual([])
  expect(await finish(A.company,paired)).toMatchObject({status:'waiting'})
  expect(await business()).toMatchObject([{is_production_ready:false}])
}, 60_000)

// Körs på en riktig PostgreSQL 17 av scripts/r4456-owner-routes-native.sh. PGlite har bara en session.
if (process.env.OWNER_ROUTES_NATIVE) it('två sessioner öppnar samma väg en gång, och två sessioner: en person stänger vägen medan systemet flyttar den', async () => {
  const { secondSession, waitsForLock } = await import('../scripts/helpers/ownerRoutesPglite')
  const [one, two] = [await secondSession(), await secondSession()], pid = (await two.query<{ pid: number }>('select pg_backend_pid() pid')).rows[0].pid
  /** Anropet som nattkörningen skulle göra, utan att det görs. */
  const planned = async () => {
    const query = db.query.bind(db); let call: [string, unknown[]] | null = null
    await db.exec('begin')
    const spy = vi.spyOn(db, 'query').mockImplementation((async (sql: string, args: unknown[]) => {
      if (sql.startsWith('select to_jsonb') && sql.includes('ediel_open_verified_grid_owner_route_v1')) call = [sql, args]
      return query(sql, args)
    }) as never)
    try { expect(await sync()).toMatchObject({ opened: 1, failed: 0 }) } finally { spy.mockRestore(); await last; await db.exec('rollback') }
    return call! as [string, unknown[]]
  }
  const run = async () => { await db.exec('begin'); const result = await sync(); await last; await db.exec('commit'); return result }
  await newApproval(); expect(await finish()).toMatchObject({ status: 'live' })
  const first = uid(7802), second = uid(7803)
  await moveNetwork(1, first, 'ny@motpart.example')
  await db.exec('commit')
  let call = await planned()
  for (const session of [one, two]) await session.query('begin; set local role service_role')
  await one.query(...call)
  // Den andra körningen får besked direkt och skriver inget. Vägen tas i nästa körning om den första inte blir klar.
  expect((await two.query(...call)).rows).toEqual([{ value: { status: 'held' } }])
  await one.query('commit')
  await two.query('commit')
  const open = async () => (await routesTo(1)).filter(row => row.open).map(row => `${row.family} ${row.registry}`)
  expect(await open()).toEqual([`EDIEL_ACK ${first}`, `PRODAT ${first}`])
  expect((await routesTo(1)).filter(row => row.registry === first)).toHaveLength(2)
  expect(await run()).toMatchObject({ opened: 0, failed: 0, remaining: 0 })

  // En person stänger vägen. Flytten som redan är på gång väntar och ser sedan stängningen.
  await db.exec('begin')
  await moveNetwork(1, second, 'nyast@motpart.example', first)
  await db.exec('commit')
  call = await planned()
  await one.query('begin')
  await one.query(`update ediel_route_profiles set is_enabled=false where company_id='${A.company}' and message_family='PRODAT' and environment='production' and is_enabled and receiver_ediel_id='${network(1).id}'`)
  await two.query('begin; set local role service_role')
  const moved = two.query(...call)
  await waitsForLock(db, pid)
  await one.query('commit')
  expect((await moved).rows).toEqual([{ value: { status: 'held' } }])
  await two.query('commit')
  expect(await run()).toMatchObject({ opened: 0, failed: 0 })
  expect((await routesTo(1)).filter(row => row.registry === second)).toEqual([])
  expect((await routesTo(1)).filter(row => row.open && row.family === 'PRODAT')).toEqual([])
}, 300_000)

/** Som vid ett godkännande med många nätägare: kvittensvägen är skapad men hann inte öppnas innan bolaget kom i drift. */
async function preparedReply() {
  await newApproval()
  expect(await finish()).toMatchObject({ status: 'live' })
  const moved = uid(7804)
  await moveNetwork(1, moved, 'ny@motpart.example')
  expect(await rows(`select public.ediel_prepare_reply_routes_v1($1,$2,$3,'smtp.example.invalid',465)->>'prepared' as n`, [APPROVER, A.company, SHARED_ADDRESS])).toEqual([{ n: '1' }])
  const [reply] = await rows<{ id: string; channel: string }>(`select id,communication_route_id channel from ediel_route_profiles
    where company_id=$1 and message_family='EDIEL_ACK' and metadata->>'platform_actor_route_id'=$2 and not is_enabled`, [A.company, moved])
  return { moved, ...reply }
}

it('öppnar nätägarens väg när kvittensvägen redan är skapad men aldrig har varit öppen, och bolaget är kvar i drift', async () => {
  const { moved, id } = await preparedReply(), before = await companyStates()
  expect(await sync()).toMatchObject({ opened: 1, held: 0, failed: 0, remaining: 0 })
  expect((await routesTo(1)).filter(row => row.open)).toEqual(['EDIEL_ACK', 'PRODAT'].map(family => ({ family, registry: moved, address: 'ny@motpart.example', open: true, mode: 'live' })))
  expect(await rows(`select count(*)::int n from ediel_route_profiles where metadata->>'platform_actor_route_id'=$1 and message_family='EDIEL_ACK'`, [moved])).toEqual([{ n: 1 }])
  expect(await rows(`select action from audit_logs where entity_id=$1 and action='ediel.reply_route_opened'`, [id])).toHaveLength(1)
  expect(await companyStates()).toEqual(before)
  expect(await sync()).toMatchObject({ opened: 0, held: 0, failed: 0, remaining: 0 })
}, 60_000)

it.each([
  ['har varit öppen och stängts', (id: string, channel: string) => `update ediel_route_profiles set is_enabled=true,is_production_ready=true,production_mode='live' where id='${id}';
    update ediel_route_profiles set is_enabled=false,is_production_ready=false,production_mode='disabled' where id='${id}'; update communication_routes set is_active=false where id='${channel}'`],
  ['nekades av en kontroll', (id: string) => `update ediel_route_profiles set metadata=metadata||'{"replyRouteBlockers":["route_settings_wrong"]}' where id='${id}'`],
  ['ändrades av en person', (id: string) => `update ediel_route_profiles set route_name='Väntar på besked' where id='${id}'`],
  ['har en ändrad kanal', (_id: string, channel: string) => `update communication_routes set route_name='Stängd',updated_at=clock_timestamp()+interval '1 second' where id='${channel}'`],
  ['är inte skapad av systemet', (id: string) => `update ediel_route_profiles set metadata=metadata-'materialized_from' where id='${id}'; update ediel_route_profiles set route_version=1 where id='${id}'`],
  ['saknar historik', (id: string) => `delete from ediel_route_history where route_profile_id='${id}'`],
  ['har öppnats enligt loggen', (id: string) => `insert into audit_logs(actor_user_id,company_id,entity_type,entity_id,action,actor_type,request_id,correlation_id,resource_type,resource_id) select '${APPROVER}',company_id,'ediel_route_profiles',id::text,'ediel.reply_route_opened','user','prov','prov','prov','prov' from ediel_route_profiles where id='${id}'`],
])('lämnar kvittensvägen stängd när den %s', async (_what, change) => {
  const { id, channel } = await preparedReply()
  // Historiken och loggen kan bara ändras förbi databasens skydd. Övriga ändringar går den vanliga vägen.
  if (/history|audit_logs|update ediel_route_profiles set route_version/.test(change(id, channel))) await seed(db, change(id, channel))
  else await db.exec(change(id, channel))
  const reply = () => rows('select p.*,r.is_active channel_active,r.updated_at channel_updated from ediel_route_profiles p join communication_routes r on r.id=p.communication_route_id where p.id=$1', [id])
  const before = await reply()
  expect(await sync()).toMatchObject({ opened: 0, held: 1, failed: 0 })
  expect(await reply()).toEqual(before)
  expect(before).toMatchObject([{ is_enabled: false, channel_active: false }])
}, 60_000)
