import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { beforeNetworkTransport, materializer } from './helpers/utiltsRouteTransportMigration'
import { applyForwardMigration } from './helpers/forwardMigration'
import { GRIDEX, CLIENT_A, seed, uid } from './helpers/newBusinessGateDatabase'
import { routeScopeForProcess } from '@/lib/ediel/routeMatrix'
import { validateRouteDeclaredApplicationReference } from '@/lib/ediel/core/applicationReferenceResolver'

const supplier = uid(81), esco = uid(82), network = uid(83), other = uid(84)
const ddq = '23-DDQ-PRODAT', dgi = '23-DGI-PRODAT'
const views = ['gridex_company_route_readiness_v', 'gridex_route_materialization_readiness_v'] as const
let db: PGlite

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await applyForwardMigration(db, '20270120679194_production_actor_profiles_by_role')
  await applyForwardMigration(db, '20270120679195_production_route_role_binding')
  await applyForwardMigration(db, '20270120679196_role_bound_verified_prodat_routes')
  // Fiktiva id och egna nät per bolag. Endast fixturen läggs upp utan utlösare.
  await seed(db, `
    insert into companies(id,name,status,is_active,production_ediel_id) values
      ('${GRIDEX}','Provbolag','active',true,'49761'), ('${CLIENT_A}','Annat provbolag','active',true,'49762');
    insert into ediel_actor_settings(id,company_id,environment,is_active,actor_role,role,ediel_id,actor_ediel_id,actor_name,application_reference,default_application_reference) values
      ('${supplier}','${GRIDEX}','production',true,'supplier','electricity_supplier','49761','49761','Bolag','${ddq}','${ddq}'),
      ('${esco}','${GRIDEX}','production',true,'energy_service_company','energy_service_company','49761','49761','Bolag','${dgi}','${dgi}'),
      ('${uid(85)}','${CLIENT_A}','production',true,'supplier',null,'49762','49762','Bolag','${ddq}','${ddq}');
    insert into platform_market_actors(id,name,status) values
      ('${uid(86)}','Provnät','active'), ('${uid(87)}','Provnät två','active');
    insert into grid_owners(id,company_id,owner_code,name,ediel_id,platform_market_actor_id,environment,is_active) values
      ('${network}','${GRIDEX}','ProvA','Provnät','49763','${uid(86)}','production',true),
      ('${other}','${CLIENT_A}','ProvB','Provnät två','49764','${uid(87)}','production',true);
    insert into platform_actor_routes(id,actor_id,environment,message_family,status,is_verified,auto_send_allowed,communication_type,communication_address,party_id,interchange_party_id,registry_market,metadata) values
      ('${uid(88)}','${uid(86)}','production','PRODAT','active',true,true,'smtp','one@example.test','49763','49763','EL','{}'),
      ('${uid(89)}','${uid(87)}','production','PRODAT','active',true,true,'smtp','two@example.test','49764','49764','EL','{}');
  `)
}, 120_000)
beforeEach(async () => { await db.exec('begin') })
afterEach(async () => { await db.exec('rollback') })
afterAll(async () => { await db.close() })

async function codes(code: string) {
  await seed(db, `update platform_actor_routes set metadata=jsonb_build_object('message_code','${code}') where id='${uid(88)}'`)
}

async function candidates(company = GRIDEX, dry = true) {
  return (await db.query(`select result_status, grid_owner_id, message_code, repaired_outbound_count, repaired_customer_info_count
    from gridex_materialize_company_operational_routes($1,'production','PRODAT',null,null,null,$2)`, [company, dry])).rows
}

async function expectSender(expected: string | null, company = GRIDEX) {
  for (const view of views) {
    const rows = (await db.query(`select grid_owner_id, sender_settings_id from public.${view}
      where company_id=$1 and message_family='PRODAT' and sender_settings_id is not null`, [company])).rows
    expect(rows, view).toEqual(expected ? [{ grid_owner_id: company === GRIDEX ? network : other, sender_settings_id: expected }] : [])
  }
  expect(await candidates(company)).toHaveLength(expected ? 1 : 0)
}

it('väljer rätt bolag och samma enda Z01-profil med två roller eller enbart elhandel', async () => {
  await expectSender(supplier)
  await expectSender(uid(85), CLIENT_A)
  await seed(db, `update ediel_actor_settings set is_active=false where id='${esco}'`)
  await expectSender(supplier)
  await codes('Z13')
  await expectSender(null)
})

it('kräver rätt profil även när bara energitjänster finns', async () => {
  await seed(db, `update ediel_actor_settings set is_active=false where id='${supplier}'`)
  await expectSender(null)
  await codes('Z13')
  await expectSender(esco)
})

it('behåller gemensam nätägare men en avstängd egen post medger inte delad reservväg', async () => {
  await seed(db, `update grid_owners set company_id=null where id='${network}'`)
  expect(await candidates()).toMatchObject([{ grid_owner_id: network }])
  await seed(db, `insert into grid_owners(company_id,owner_code,name,ediel_id,platform_market_actor_id,environment,is_active)
    values ('${GRIDEX}','ProvC','Egen','49763','${uid(86)}','production',false)`)
  expect(await candidates()).toEqual([])
})

it.each([
  "role='supplier'",
  "valid_to=current_date-1",
  "application_reference='23-DDQ-PRODAT',default_application_reference='23-DDQ-PRODAT'",
])('stoppar felaktig eller utgången egen profil %s', async change => {
  await codes('Z13')
  // 79194 spärrar en motsägande spegel redan vid lagring av två roller.
  // Kontrollera också en äldre ensam profil som saknar detta parskydd.
  if (change.startsWith('role=')) await seed(db, `update ediel_actor_settings set is_active=false where id='${supplier}'`)
  await seed(db, `update ediel_actor_settings set ${change} where id='${esco}'`)
  await expectSender(null)
})

it('stoppar motstridig registrerad referens och tvetydigt aktivt avsändarval', async () => {
  await codes('Z18')
  await seed(db, `update platform_actor_routes set application_reference='${ddq}' where id='${uid(88)}'`)
  await expectSender(null)
  await seed(db, `
    update platform_actor_routes set application_reference=null where id='${uid(88)}';
    insert into ediel_actor_settings(company_id,environment,is_active,actor_role,role,ediel_id,actor_ediel_id,actor_name)
      values ('${GRIDEX}','production',true,'energy_service_company',null,'49769','49769','Oklar roll')`)
  await expectSender(null)
})

it.each([
  ['Z01', supplier, ddq], ['Z03', supplier, ddq], ['Z13', esco, dgi], ['Z18', esco, dgi],
])('ordinarie materialisering ger en bunden väg för %s, aldrig ett utskick', async (code, setting, reference) => {
  await codes(code)
  await expectSender(setting)
  if (setting === esco) {
    await seed(db, `insert into outbound_requests(company_id,customer_id,grid_owner_id,request_type,status)
      values ('${GRIDEX}','${uid(90)}','${network}','customer_masterdata','queued')`)
  }
  expect(await candidates(GRIDEX, false)).toEqual([{
    message_code: code, result_status: 'materialized', grid_owner_id: network,
    repaired_outbound_count: 0, repaired_customer_info_count: 0,
  }])
  const scope = routeScopeForProcess({ messageFamily: 'PRODAT', messageCode: code })
  const policy = validateRouteDeclaredApplicationReference({
    messageFamily: 'PRODAT', businessCode: code, routeProfile: { applicationReference: reference },
  })
  expect(policy.ok).toBe(true)
  expect((await db.query(`select cr.route_scope, ep.message_code, ep.application_reference, ep.actor_setting_id,
      ep.metadata->>'sender_settings_id' as sender, ep.sender_ediel_id, ep.encryption_mode, ep.tls_required
    from ediel_route_profiles ep join communication_routes cr on cr.id=ep.communication_route_id and cr.company_id=ep.company_id
    where ep.company_id=$1`, [GRIDEX])).rows).toEqual([{
    route_scope: scope, message_code: code, application_reference: policy.policyApplicationReference, actor_setting_id: setting,
    sender: setting, sender_ediel_id: '49761', encryption_mode: 'smime', tls_required: true,
  }])
  expect(await candidates(GRIDEX, false)).toEqual([])
  expect((await db.query('select 1 from ediel_outbox union all select 1 from ediel_messages union all select 1 from outbound_requests where communication_route_id is not null')).rows).toEqual([])
})

it('bibehåller historiskt prov och vägrar en okänd ändring av materialiseraren', async () => {
  const definition = (await db.query<{ body: string }>(
    'select pg_get_functiondef($1::regprocedure) as body', [materializer],
  )).rows[0].body
  expect(beforeNetworkTransport(definition)).not.toContain('legacy_grid_owner_utilts_source_v1')
  expect(() => beforeNetworkTransport(definition.replace('production_route_selection_changed', 'modified'))).toThrow()
})

it.each(['sender_settings_id', 'actor_setting_id'])('tar aldrig över en gammal väg med motstridig metadata.%s', async key => {
  await codes('Z13')
  expect(await candidates(GRIDEX, false)).toMatchObject([{ result_status: 'materialized' }])
  await seed(db, `update ediel_route_profiles set metadata=metadata || jsonb_build_object('${key}','${supplier}')`)
  for (const view of views) {
    const rows = (await db.query(`select operational_route_ready,send_ready from public.${view} where company_id=$1`, [GRIDEX])).rows
    expect(rows, view).toEqual([{ operational_route_ready: false, send_ready: false }])
  }
  expect(await candidates(GRIDEX, false)).toEqual([])
})

it('saknad avsändare har begriplig stopporsak även före materialisering', async () => {
  await codes('Z13')
  await seed(db, `update ediel_actor_settings set is_active=false where id='${esco}'`)
  expect((await db.query(`select blocker_code, readiness_message from gridex_route_materialization_readiness_v
      where company_id=$1 and message_family='PRODAT'`, [GRIDEX])).rows).toEqual([{
    blocker_code: 'sender_settings_missing', readiness_message: 'Kontrollera avsändarens roll och profil för denna PRODAT-väg.',
  }])
})

it.each([['Z03', supplier], ['Z13', esco]])('kräver angiven referens för %s när båda roller finns', async (code, setting) => {
  await codes(code)
  await expectSender(setting)
  await seed(db, `update ediel_actor_settings set application_reference=null,default_application_reference=null where id='${setting}'`)
  await expectSender(null)
  await expectSender(uid(85), CLIENT_A)
  await seed(db, `update ediel_actor_settings set is_active=false where company_id='${GRIDEX}' and id<>'${setting}'`)
  await expectSender(setting)
})
