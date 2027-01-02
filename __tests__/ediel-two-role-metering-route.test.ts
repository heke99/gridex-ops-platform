// Ett bolag som är både elhandlare och energitjänst, på hela schemat: från knappen Godkänn för produktion till att avtalet går att publicera.
// Nätägarens rad för mätvärden saknar applikationsreferens, som i drift. Alla uppgifter är påhittade och inget går ut.
import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { ACTOR_SETTING, BUILD, createProductionActivationDatabase } from './helpers/productionActivationDatabase'
import { APPROVER, EDIEL_ID, GRIDEX, GRIDEX_ACTOR, SHARED_ADDRESS, approveFully, seed, uid } from './helpers/newBusinessGateDatabase'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import { applyForwardMigration, isCaptured } from './helpers/forwardMigration'
import { applyActorTestMigrations } from './helpers/pendingMigrations'

const io = vi.hoisted(() => ({ db: null as unknown as PGlite, resolve: vi.fn(), lookup: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: () => ({ userId: APPROVER }) }))
vi.mock('@/lib/audit/actionLogger', () => ({ logAdminActionAndUsage: vi.fn(), logUsageEvent: vi.fn() }))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw Object.assign(new Error('redirect'), { url }) } }))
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

/** Som i drift: en äldre registerrad utan marknad och bolagets äldre väg till den. Mätvärdesvägen spärrades av systemet. */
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
/** Nätägaren har även en rad för mätvärden i den aktuella filen. */
const meterRow = (n: number) => seed(db, `
  insert into platform_actor_routes(id,actor_id,environment,message_family,status,is_verified,auto_send_allowed,communication_type,communication_address,party_id,interchange_party_id,registry_market,metadata)
    select '${uid(90000 + n)}',actor_id,environment,'UTILTS','active',true,true,communication_type,communication_address,party_id,interchange_party_id,registry_market,'{"subaddress_status":"not_required_confirmed"}' from platform_actor_routes where id='${network(n).route}';
  insert into gridex_registry_import.route_market_sources(route_id,actor_id,market,source_sha256,record_sha256,wire_tuple)
    select r.id,s.actor_id,s.market,s.source_sha256,s.record_sha256,gridex_registry_import.route_tuple_v1(r) from platform_actor_routes r join gridex_registry_import.route_market_sources s on s.route_id='${network(n).route}' where r.id='${uid(90000 + n)}';
  insert into gridex_registry_import.route_market_current(route_id,source_sha256) select '${uid(90000 + n)}',source_sha256 from gridex_registry_import.route_market_current where route_id='${network(n).route}';
  update grid_owners set utilts_ready_for_metering_flow=true where id='${network(n).owner}'`)

beforeAll(async () => {
  for (const [k,v] of Object.entries({ ...BUILD, EDIEL_SMTP_FROM: SHARED_ADDRESS, EDIEL_SMTP_HOST: 'smtp.example.invalid',
    EDIEL_SMTP_PORT: '465', EDIEL_SMTP_USER: SHARED_ADDRESS, EDIEL_SMTP_PASS: 'prov' })) vi.stubEnv(k,v)
  db = io.db = await createProductionActivationDatabase()
  await addNetwork(1)
  await meterRow(1)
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
}, 300_000)
beforeEach(async () => {
  await db.exec('begin')
  io.lookup.mockReset().mockResolvedValue({ certificatesFound: 0 })
  io.resolve.mockReset().mockImplementation(async () => {
    const x = network(1)
    return { raw: { id: x.certificate, owner_ediel_id: x.id, environment: 'production', status: 'active' }, fingerprintSha256: x.fingerprint }
  })
})
afterEach(async () => {
  await last
  try { expect(await rows('select id from ediel_messages union all select id from ediel_outbox union all select id from outbound_requests')).toEqual([]) } finally { await db.exec('rollback') }
})
afterAll(async () => { vi.unstubAllEnvs(); await db?.close() })

const MIGRATION = '20270120680673_supplier_metering_route_with_service_role'
const ESCO = uid(99001), SENDER = EDIEL_ID[GRIDEX], OFFER = uid(99100)
const SUPPLIER_ONLY = ['supplier|PRODAT', 'supplier|UTILTS'], BOTH = [...SUPPLIER_ONLY, 'esco|PRODAT', 'esco|UTILTS']
/** Filen körs inuti provets transaktion, som rullas tillbaka efteråt. */
const migrate = async () => { if (!isCaptured(MIGRATION)) await db.exec(readFileSync(`supabase/migrations/${MIGRATION}.sql`, 'utf8').replace(/^(BEGIN|COMMIT);$/gm, '')) }

async function company(roles: 1 | 2) {
  await seed(db, `update ediel_actor_settings set application_reference='23-DDQ-PRODAT',default_application_reference='23-DDQ-PRODAT' where id='${ACTOR_SETTING}'`)
  if (roles === 2) await seed(db, `
    insert into ediel_actor_settings(id,company_id,environment,actor_name,role,actor_role,ediel_id,actor_ediel_id,is_active,application_reference,default_application_reference)
      values ('${ESCO}','${GRIDEX}','production','Bolag','energy_service_company','energy_service_company','${SENDER}','${SENDER}',true,'23-DGI-PRODAT','23-DGI-PRODAT');
    insert into canonical_ediel_profile_identities(company_id,environment,actor_role,profile_id,bound_by) values ('${GRIDEX}','production','energy_service_company','${ESCO}','${APPROVER}')`)
  else await seed(db, `delete from tenant_actor_roles where company_id='${GRIDEX}' and role_code='energy_service_company'`)
  await approveFully(db, [GRIDEX], 'UTILTS')
  await seed(db, `delete from ediel_agt_readiness where company_id='${GRIDEX}'; delete from ediel_route_profiles where environment='production' and company_id='${GRIDEX}';
    update companies set ediel_primary_production_route_profile_id=null where id='${GRIDEX}'`)
}
/** Sidans formulär skickas som det är. Alla rutor är ikryssade från början. */
async function pressApprove() {
  const html = await panel(false)
  const data = new FormData()
  data.set('company_id', GRIDEX); data.set('attest', 'yes')
  data.set('digest', html.match(/<input[^>]*name="digest"[^>]*value="([^"]+)"/)![1])
  const boxes = html.match(/<input[^>]*name="selection"[^>]*>/g) ?? []
  for (const box of boxes) if (box.includes('checked')) data.append('selection', box.match(/value="([^"]+)"/)![1])
  const { attestCompanyProductionAction } = await import('@/app/admin/platform/go-live/approval-actions')
  const url = await attestCompanyProductionAction(data).then(() => '', (error: { url?: string }) => { if (!error.url) throw error; return error.url })
  const params = new URL(url, 'https://x.invalid').searchParams
  return { selection: data.getAll('selection'), status: params.get('status'), message: params.get('message') ?? '' }
}
async function panel(live: boolean) {
  const { readProductionAttestation } = await import('@/lib/ediel/productionAttestation')
  const { ProductionAttestationPanel } = await import('@/components/admin/go-live/ProductionAttestationPanel')
  return renderToStaticMarkup(ProductionAttestationPanel({ companyId: GRIDEX, view: await readProductionAttestation(GRIDEX, APPROVER), options: await options(), gaps: [], live }))
}
async function rolesPanel() {
  const { SERVICE_METERING_WAITS, serviceMeteringWaits } = await import('@/lib/ediel/productionAttestation')
  const { ProductionApprovalPanel } = await import('@/components/admin/go-live/ProductionApprovalPanel')
  const current = await options()
  return renderToStaticMarkup(ProductionApprovalPanel({ companyId: GRIDEX, readiness: null, options: current, block: null,
    serviceWaits: serviceMeteringWaits(current, ['esco|UTILTS', 'supplier|UTILTS']) ? SERVICE_METERING_WAITS : null }))
}
const options = async () => (await import('@/lib/ediel/productionActivation')).readProductionActivationOptions(GRIDEX, APPROVER)
const capability = async (role: string) => (await options()).capabilities.find(row => row.actorRole === role && row.messageFamily === 'UTILTS')!
const metering = () => rows<{ profile: string; channel: string; setting: string; app: string | null; mode: string }>(`select id profile,communication_route_id channel,actor_setting_id setting,application_reference app,production_mode mode
  from ediel_route_profiles where company_id='${GRIDEX}' and environment='production' and message_family='UTILTS' and is_enabled and is_active order by id`)
const goLive = async () => (await rows<{ prodat: boolean; utilts: boolean }>('select has_prodat_route prodat,has_utilts_route utilts from platform_go_live_readiness_v where company_id=$1', [GRIDEX]))[0]
const delivery = async (route: { profile: string; channel: string }, app: string) => (await rows<{ v: boolean }>(`select gridex_ediel_readiness.grid_owner_e73_delivery_v1(
  jsonb_populate_record(null::public.ediel_messages,$1::jsonb),$2) v`, [JSON.stringify({
  company_id: GRIDEX, direction: 'outbound', environment: 'production', message_family: 'UTILTS', message_code: 'E73', message_standard: 'edifact', test_flag: 0,
  grid_owner_id: network(1).owner, grid_owner_data_request_id: uid(863), sender_ediel_id: SENDER, receiver_ediel_id: network(1).id, receiver_email: network(1).address,
  application_reference: app, communication_route_id: route.channel, route_profile_id: route.profile }), SHARED_ADDRESS]))[0].v

/** Ett färdigt avtalsutkast. Bara produktionsvägarna kan sakna något. */
async function offer() {
  await seed(db, `
    insert into contract_product_versions(id,contract_product_id,version_number,status,customer_type,contract_type,pricing_model,content_sha256,energy_direction,price_areas,required_legal_modules)
      values ('${uid(99101)}','${uid(99102)}',1,'draft','private','variable_monthly','variable_monthly',repeat('a',64),'consumption',array['SE3'],array['general_terms']);
    insert into company_email_settings(company_id,verification_status) values ('${GRIDEX}','verified');
    insert into tenant_contract_assignments(id,company_id,contract_product_version_id,status) values ('${uid(99103)}','${GRIDEX}','${uid(99101)}','active');
    insert into tenant_contract_channels(assignment_id,channel,status) values ('${uid(99103)}','internal','active');
    insert into tenant_legal_profiles(company_id,completeness_status,review_required) values ('${GRIDEX}','complete',false) on conflict (company_id) do update set completeness_status='complete',review_required=false;
    insert into legal_templates(id,module_key,status,name) values ('${uid(99104)}','general_terms','active','Villkor') on conflict do nothing;
    insert into legal_template_versions(legal_template_id,version_number,title,body,content_sha256,status,locked_at,published_at)
      select id,9999,'Villkor','Påhittade villkor',repeat('b',64),'published',now(),now() from legal_templates where module_key='general_terms' limit 1;
    insert into contract_offers(id,company_id,name,slug,offer_version,contract_product_id,contract_product_version_id,lifecycle_status,is_active,status,vat_rate,invoice_fee_sek,contract_type,customer_type,
        price_plan_id,price_plan_version_id,price_book_id,commercial_snapshot)
      values ('${OFFER}','${GRIDEX}','Rörligt','rorligt','v1','${uid(99102)}','${uid(99101)}','draft',false,'draft',0.25,0,'variable_monthly','private','${uid(99105)}','${uid(99106)}','${uid(99107)}',
        '{"price_areas":["SE3"],"interval_resolution":"monthly","energy_direction":"consumption"}')`)
}
const publishable = async () => {
  const [{ v }] = await rows<{ v: { can_execute: boolean; blockers: Array<{ code: string }> } }>("select public.gridex_validate_contract_readiness_v2($1,$2,'publish_version',null) v", [GRIDEX, OFFER])
  return { ready: v.can_execute, blockers: v.blockers.map(row => row.code) }
}

it('förprov och kontroll stämmer före och efter migreringen', async () => {
  if (isCaptured(MIGRATION)) return
  const wrong = async (file: string) => (await rows<{ resultat: string }>(readFileSync(`quality/tva-roller-20270109/${file}.sql`, 'utf8'))).filter(row => row.resultat !== 'ok').length
  expect([await wrong('FORPROV'), await wrong('KONTROLL')]).toEqual([0, 3])
  await migrate()
  expect([await wrong('FORPROV'), await wrong('KONTROLL')]).toEqual([3, 0])
  await expect(migrate()).rejects.toThrow('metering_route_role_source_changed')
  await db.exec('rollback; begin')
}, 60_000)

it('två roller före ändringen: knappen väntar, mätvärdesvägen saknas och avtalet går inte att publicera', async () => {
  if (isCaptured(MIGRATION)) return
  await company(2); await legacyRoutes([1], GRIDEX, SENDER, ACTOR_SETTING); await offer()
  expect(await pressApprove()).toMatchObject({ selection: expect.arrayContaining(BOTH), status: 'prepared' })
  expect(await goLive()).toMatchObject({ utilts: false })
  expect(await publishable()).toEqual({ ready: false, blockers: ['tenant_go_live_not_ready'] })
}, 120_000)

it('två roller: alla rutor ikryssade räcker, elhandlaren får vägen, energitjänsten väntar i klartext och avtalet går att publicera', async () => {
  await migrate(); await company(2); await legacyRoutes([1], GRIDEX, SENDER, ACTOR_SETTING); await offer()
  const pressed = await pressApprove()
  expect(pressed.selection.sort()).toEqual([...BOTH].sort())
  expect(pressed).toMatchObject({ status: 'live' })
  expect(pressed.message).toContain('Energitjänst, mätvärden: väntar.'); expect(pressed.message).toContain('Elhandlaren påverkas inte')
  expect(pressed.message).not.toMatch(/UTILTS: väntar|E73|DGI|DDQ|tenant/)
  expect(await metering()).toEqual([expect.objectContaining({ setting: ACTOR_SETTING, app: null, mode: 'live' })])
  expect(await goLive()).toEqual({ prodat: true, utilts: true })
  expect(await publishable()).toEqual({ ready: true, blockers: [] })
  // Efter driftsättningen: elhandlaren klar, energitjänsten räknar inte elhandlarens väg som sin.
  expect(await capability('supplier')).toMatchObject({ ready: true })
  expect(await capability('esco')).toMatchObject({ ready: false, missing: ['production_route_missing'], routes: [] })
  expect(await panel(true)).toContain('Energitjänst, mätvärden: väntar.')
  const roles = await rolesPanel()
  expect(roles).toContain('Energitjänst, mätvärden: väntar.'); expect(roles).not.toContain('Skapa rutten')
  // Samma kontroll som körs när meddelandet hämtas för sändning.
  const [route] = await metering()
  expect(await delivery(route, '23-DDQ-E66-S')).toBe(true)
  expect(await delivery(route, '23-DGI-E66-T')).toBe(false)
  // Och tvärtom: på en väg som är energitjänstens går bara energitjänstens fråga.
  await seed(db, `update ediel_route_profiles set actor_setting_id='${ESCO}',metadata=metadata||'{"sender_settings_id":"${ESCO}"}' where id='${route.profile}'`)
  expect(await delivery(route, '23-DGI-E66-T')).toBe(true)
  expect(await delivery(route, '23-DDQ-E66-S')).toBe(false)
  expect(await capability('supplier')).toMatchObject({ ready: false, routes: [] })
}, 120_000)

it('i drift innan nätägarna är godkända: två saker väntar, och båda löser sig utan att någon väg skapas för hand', async () => {
  await migrate(); await company(2); await legacyRoutes([1], GRIDEX, SENDER, ACTOR_SETTING); await offer()
  // Elhandlaren har redan en väg för PRODAT som skapades i guiden och saknar koppling till registret.
  const x = network(1)
  await seed(db, `insert into communication_routes(id,company_id,route_name,is_active,route_scope,route_type,target_system,target_email,environment_type)
      values ('${uid(99201)}','${GRIDEX}','Guiden PRODAT',true,'supplier_switch','ediel_partner','production_ediel','${x.address}','production');
    insert into ediel_route_profiles(id,company_id,communication_route_id,environment,environment_type,route_name,sender_ediel_id,own_ediel_id,message_family,application_reference,is_active,is_enabled,production_mode,is_production_ready,actor_setting_id,receiver_source,mailbox_id,metadata)
      values ('${uid(99202)}','${GRIDEX}','${uid(99201)}','production','production','Guiden PRODAT','${SENDER}','${SENDER}','PRODAT','23-DDQ-PRODAT',true,true,'disabled',false,'${ACTOR_SETTING}','selected_metering_point_grid_owner',(select id from ediel_mailboxes where environment='production' and is_active limit 1),'{}');
    update platform_actor_routes set auto_send_allowed=false`)
  const { retryPendingProductionApprovals, approvalGaps } = await import('@/lib/ediel/productionAttestation')
  const waiting = async () => approvalGaps({ companyId: GRIDEX, selection: BOTH, heldDigest: null, options: await options(), readiness: null })
  expect(await pressApprove()).toMatchObject({ status: 'prepared' })
  const gaps = await waiting()
  expect(gaps.map(gap => gap.text).sort()).toEqual(['Elhandlare, UTILTS', 'Energitjänsteföretag, PRODAT'].map(name => `Väntar på nätägarna (${name}). Vägen öppnas av sig själv när nätägarna är godkända. Du behöver inte skapa någon väg.`))
  expect(gaps.every(gap => gap.href === '/admin/ediel/certificate-trust/platform#send-approval')).toBe(true)
  const approve = (family: string) => seed(db, `update platform_actor_routes set auto_send_allowed=true where registry_market='EL' and message_family='${family}'`)
  await approve('UTILTS')
  expect(await retryPendingProductionApprovals()).toMatchObject({ activated: 0, waiting: 1 })
  expect((await waiting()).map(gap => gap.text)).toEqual([expect.stringContaining('(Energitjänsteföretag, PRODAT)')])
  expect(await publishable()).toEqual({ ready: true, blockers: [] })
  await approve('PRODAT')
  expect(await retryPendingProductionApprovals()).toMatchObject({ activated: 1, waiting: 0 })
  expect(await waiting()).toEqual([])
  expect((await options()).capabilities.find(row => row.actorRole === 'esco' && row.messageFamily === 'PRODAT')).toMatchObject({ ready: true })
}, 120_000)

it.each([['äldre vägar', true], ['inga äldre vägar', false]])('en roll fungerar som förut: %s', async (_, legacy) => {
  const run = async () => {
    await company(1); if (legacy) await legacyRoutes([1], GRIDEX, SENDER, ACTOR_SETTING); await offer()
    const pressed = await pressApprove(), [route] = await metering()
    return { pressed, view: await goLive(), publish: await publishable(), setting: route?.setting, app: route?.app, ddq: await delivery(route, '23-DDQ-E66-S'), dgi: await delivery(route, '23-DGI-E66-T'), panel: (await panel(true)).includes('väntar.') }
  }
  await db.exec('savepoint fore'); const before = await run(); await db.exec('rollback to savepoint fore')
  await migrate(); const after = await run()
  expect(after).toEqual(before)
  expect(after).toMatchObject({ pressed: { status: 'live', selection: SUPPLIER_ONLY }, view: { prodat: true, utilts: true }, publish: { ready: true }, setting: ACTOR_SETTING, app: null, ddq: true, dgi: false, panel: false })
}, 120_000)

it('två elhandlarprofiler stoppar fortfarande', async () => {
  await migrate(); await company(2); await legacyRoutes([1], GRIDEX, SENDER, ACTOR_SETTING)
  await seed(db, `insert into ediel_actor_settings(id,company_id,environment,actor_name,role,actor_role,ediel_id,actor_ediel_id,is_active)
    values ('${uid(99002)}','${GRIDEX}','production','Bolag 2','supplier','supplier','54399','54399',true)`)
  expect(await rows('select gridex_ediel_readiness.legacy_utilts_setting_v1($1,null) s', [GRIDEX])).toEqual([{ s: null }])
  const pressed = await pressApprove()
  expect(pressed.status).not.toBe('live')
  expect(await goLive()).toMatchObject({ utilts: false })
}, 120_000)

it('en utgången elhandlarprofil tar inte energitjänstens väg, och bara energitjänstens andra brister stoppar som förut', async () => {
  await migrate(); await company(2)
  const setting = async () => (await rows<{ s: string }>(`select gridex_ediel_readiness.legacy_utilts_setting_v1($1,null) s`, [GRIDEX]))[0].s
  expect(await setting()).toBe(ACTOR_SETTING)
  await seed(db, `update ediel_actor_settings set valid_to=current_date-1 where id='${ACTOR_SETTING}'`)
  expect(await setting()).toBe(ESCO)
  const { serviceMeteringWaits } = await import('@/lib/ediel/productionAttestation')
  const state = (esco: string[], supplier: string[]) => ({ capabilities: [['esco', esco], ['supplier', supplier]].map(([actorRole, missing]) => ({ actorRole, messageFamily: 'UTILTS', missing, ready: missing.length === 0 })) }) as never
  const route = 'production_route_missing'
  expect(serviceMeteringWaits(state([route], []), BOTH)).toBe(true)
  expect(serviceMeteringWaits(state(['release_not_verified', route], ['release_not_verified']), BOTH)).toBe(true)
  for (const [esco, supplier, selection] of [
    [['actor_test_not_approved', route], [], BOTH], [['production_role_missing', route], [], BOTH], [['actor_test_not_approved', route], ['actor_test_not_approved'], BOTH],
    [[], [], BOTH], [[route], [route], ['esco|UTILTS']], [[route], [], SUPPLIER_ONLY],
  ] as Array<[string[], string[], string[]]>) expect(serviceMeteringWaits(state(esco, supplier), selection)).toBe(false)
}, 120_000)

it('mottagna mätvärden går till rätt roll hos ett bolag med två roller och aldrig till den andra', async () => {
  await migrate(); await company(2)
  const { resolveInboundTenantFromIdentifiers } = await import('@/lib/ediel/tenant/resolveInboundTenant')
  const receive = async (app: string, role: 'supplier' | 'energy_service_company') => (await resolveInboundTenantFromIdentifiers({ environment: 'production', messageFamily: 'UTILTS', messageCode: 'E66', applicationReference: app, subordinateRole: role,
    senderEdielId: network(1).id, receiverEdielId: SENDER, marketActorEdielId: SENDER })).companyId
  const ddq = () => receive('23-DDQ-E66-T', 'supplier'), dgi = () => receive('23-DGI-E66-T', 'energy_service_company')
  expect([await ddq(), await dgi()]).toEqual([GRIDEX, GRIDEX])
  for (const [role, expected] of [['energy_service_company', [GRIDEX, null]], ['electricity_supplier', [null, GRIDEX]]] as const) {
    await db.exec('savepoint roll')
    await seed(db, `delete from tenant_actor_roles where company_id='${GRIDEX}' and actor_id='${GRIDEX_ACTOR}' and role_code='${role}'`)
    expect([await ddq(), await dgi()]).toEqual(expected)
    await db.exec('rollback to savepoint roll')
  }
}, 120_000)

it('fel SMTP-konto stoppar godkännandet och står i klartext på sidan, utan att kontot visas', async () => {
  await migrate(); await company(2)
  vi.stubEnv('EDIEL_SMTP_USER', 'annat@konto.example')
  try {
    expect(await pressApprove()).toMatchObject({ status: 'prepared' })
    const html = await panel(false)
    expect(html).toContain('Kontrollera Ediel-brevlådan och SMTP-kontot för mätvärden.'); expect(html).not.toContain('annat@konto.example')
  } finally { vi.stubEnv('EDIEL_SMTP_USER', SHARED_ADDRESS) }
  expect(await panel(false)).not.toContain('SMTP-kontot')
}, 120_000)

it('elhandlarens öppna mätvärdesväg godkänns i sändkontrollen även när bolaget är energitjänst', async () => {
  await migrate(); await company(2)
  expect(await pressApprove()).toMatchObject({ status: 'live' })
  const [route] = await metering(), { evaluateRouteProfileProductionReadiness } = await import('@/lib/ediel/routeProfileProductionReadiness')
  const check = async () => (await evaluateRouteProfileProductionReadiness({ routeProfileId: route.profile, applyFixes: false, approveProduction: false })).blockers.map(row => row.code)
  expect(await check()).toEqual([])
  // En väg utan entydig bindning stoppar fortfarande.
  await seed(db, `update ediel_route_profiles set metadata=metadata||'{"actor_setting_id":"${ESCO}"}' where id='${route.profile}'`)
  expect(await check()).not.toEqual([])
}, 120_000)
