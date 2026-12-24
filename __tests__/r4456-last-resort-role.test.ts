// r4456: NY.48, NY.49, J04, SV.08
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { A, B, GRID, approvedBrp, call, createRegisteredSupplyDatabase, must } from './helpers/registeredSupplyBasisFixture'
import { applyForwardMigration } from './helpers/forwardMigration'
import { GRIDEX, GRIDEX_ACTOR, seed, uid } from './helpers/newBusinessGateDatabase'

let db: PGlite
const owner = uid(44), publication = uid(45)
const args = { p_company_id: A.company, p_environment: 'test', p_actor_user_id: A.registrar }
const role = { gridOwnerId: owner, publicationId: publication, gridAreas: [GRID.area], validFrom: '2027-07-01',
  validUntil: '2028-07-01', sourceReference: 'Beslut 7', mode: 'enabled', channel: 'written' }
const save = (changes = {}, actor = {}) => call<{id: string}>(db, 'service_role', 'gridex_last_resort_set_role_v1',
  { ...args, ...actor, p_role: { ...role, ...changes } })
const lookup = (changes = {}) => must(call(db, 'service_role', 'gridex_last_resort_lookup_v1',
  { p_company_id: A.company, p_environment: 'test', p_grid_area: GRID.area, p_day: role.validFrom,
    p_dso_ediel_id: GRID.ediel, p_supplier_ediel_id: A.supplier, ...changes }))
const read = (changes = {}) => call(db, 'service_role', 'gridex_last_resort_roles_v1', { ...args, ...changes })

beforeAll(async () => {
  db = await createRegisteredSupplyDatabase()
  await db.exec('set check_function_bodies=on; set row_security=on')
  await applyForwardMigration(db, '20270110120000_last_resort_role.sql')
  await applyForwardMigration(db, '20270110166000_last_resort_read_only.sql')
  await seed(db, `
    insert into permissions(key,name,is_active) values ('switching.read','Läsa',true),('switching.write','Skriva',true) on conflict do nothing;
    insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
      select m.user_id,m.company_id,p.id,p.key,'allow','active',true from company_memberships m
      cross join permissions p where p.key in ('switching.read','switching.write');
    insert into companies(id,name,status,is_active,test_ediel_id,org_number) values ('${GRIDEX}','Egen handel','active',true,'40003','5560000003');
    update companies set test_ediel_id='${A.supplier}', org_number='5560000001' where id='${A.company}';
    update companies set test_ediel_id='${B.supplier}', org_number='5560000002' where id='${B.company}';
    insert into grid_owners(id,name,ediel_id,owner_code,environment) values ('${owner}','Testnät','${GRID.ediel}','${GRID.ediel}','test');
    insert into last_resort_area_sources(id, company_id, environment, kind,area_code,area_version,grid_owner_id,
      valid_from,source_reference,publisher,published_on,retrieved_on,supplier_name,supplier_org_number,supplier_ediel_id,
      registered_by,reviewed_by,reviewed_at,review_note)
      values ('${publication}','${A.company}','test','publication','Nät 1','v1','${owner}','2027-07-01','Publicering','Testnät',
        '2027-06-01','2027-06-02','A','5560000001','${A.supplier}','${A.registrar}','${A.reviewer}',now(),'Kontrollerad')`)
}, 300000)
beforeEach(async () => { await db.exec('begin') })
afterEach(async () => { await db.exec('rollback') })
afterAll(async () => { await db?.close() })

it('visar publicering utan aktivering, loggar på och av och bevakar slutdagen', async () => {
  expect(await must(read())).toMatchObject({ roles: [], publications: [{ id: publication }] })
  const {id} = await must(save({mode:'disabled'}))
  expect(await lookup()).toMatchObject({decision:'own', enabled:false})
  await approvedBrp(db,A)
  await must(save({id,channel:'z26'}))
  expect(await lookup()).toMatchObject({decision:'own',enabled:true})
  expect(await lookup({p_day:role.validUntil})).toMatchObject({enabled:false})
  expect((await save({id,mode:'never',publicationId:null})).error?.code).toBe('42501')
  await must(save({id,mode:'disabled'}))
  expect(await lookup()).toMatchObject({decision:'own',enabled:false})
  expect((await db.query('select actor_user_id from audit_logs where entity_id=$1',[id])).rows).toEqual(
    Array(3).fill({actor_user_id:A.registrar}))
})

it('avgränsar nätföretag, egen aktör, miljö, datum, område och bolag', async () => {
  await must(save({mode:'disabled'}))
  for (const change of [{p_dso_ediel_id:'33333'},{p_supplier_ediel_id:B.supplier},{p_environment:'production'},
    {p_day:'2027-06-30'},{p_grid_area:'XYZ'},{p_company_id:B.company,p_supplier_ediel_id:B.supplier},
    {p_company_id:GRIDEX,p_supplier_ediel_id:'40003'}]) {
    expect(await lookup(change)).toMatchObject({decision:'unknown',enabled:false})
  }
  expect((await read({p_actor_user_id:B.registrar})).error?.code).toBe('42501')
  expect((await save({}, {p_actor_user_id:B.registrar})).error?.code).toBe('42501')
  expect((await call(db,{user:A.registrar},'gridex_last_resort_roles_v1',args)).error?.code).toBe('42501')
})

it('stoppar utan giltig källa, behörig period, utsedd balansansvarig för varje nät eller entydig post', async () => {
  for (const change of [{sourceReference:''},{validFrom:'2027-06-30'},{validUntil:role.validFrom},{publicationId:null},{channel:null}])
    expect((await save(change)).error).toBeTruthy()
  expect((await save()).error?.message).toBe('last_resort_role_brp')
  await approvedBrp(db,A)
  expect((await save({gridAreas:[GRID.area,'XYZ']})).error?.message).toBe('last_resort_role_brp')
  await must(save())
  expect((await save()).error?.message).toBe('last_resort_role_overlap')
  await seed(db,`update last_resort_area_sources set reviewed_by=null, reviewed_at=null,review_note=null`)
  expect(await lookup()).toMatchObject({decision:'unknown',enabled:false})
})

it('kräver dokumenterat mandat för ombudet och omprövar vid byte', async () => {
  await approvedBrp(db,A)
  await seed(db,`insert into tenant_counterparty_relations(company_id,environment,counterparty_actor_id,relation_type,
    is_enabled,valid_from,mandate_roles,edi_agreement_reference,edi_agreement_signed_on,svk_approved_on)
    values ('${A.company}','test','${GRIDEX_ACTOR}','ediel_transport_agent',true,'2026-01-01',
    array['electricity_supplier'],'Avtal','2026-01-01','2026-01-01')`)
  expect((await save()).error?.message).toBe('last_resort_role_mandate')
  await must(save({mandateReference:'Tillägg 1'}))
  expect(await lookup()).toMatchObject({enabled:true})
  await seed(db,`update tenant_counterparty_relations set is_enabled=false`)
  expect(await lookup()).toMatchObject({decision:'own',enabled:false})
})

it('saknad historik räcker inte, intyg gäller bara fram till återtagandet', async () => {
  expect(await lookup()).toMatchObject({decision:'unknown'})
  const {id} = await must(save({publicationId:null,mode:'never',channel:null}))
  expect(await lookup()).toMatchObject({decision:'never',enabled:false})
  await must(save({id,publicationId:null,mode:'disabled',channel:null}))
  expect(await lookup()).toMatchObject({decision:'unknown'})
})

it('annan offentliggjord leverantör ger avslag och kan inte aktiveras för A', async () => {
  await seed(db,`update last_resort_area_sources set supplier_ediel_id='${B.supplier}',supplier_org_number='5560000002'`)
  expect((await save()).error?.message).toBe('last_resort_role_publication')
  await must(save({mode:'disabled'}))
  expect(await lookup()).toMatchObject({decision:'other',enabled:false})
})

it('stänger av trots återtagen källa och kan knyta samma område till ny publicering', async () => {
  await approvedBrp(db,A)
  const {id} = await must(save())
  await must(call(db,'service_role','gridex_last_resort_review_source_v1',{p_company_id:A.company,
    p_actor_user_id:A.reviewer,p_source_id:publication,p_decision:'withdraw',p_note:'Ny version'}))
  expect(await lookup()).toMatchObject({decision:'unknown',enabled:false})
  await must(save({id,mode:'disabled'}))
  await seed(db,`insert into last_resort_area_sources select (jsonb_populate_record(null::last_resort_area_sources,
    to_jsonb(s) || jsonb_build_object('id','${uid(52)}','source_reference','Ny version','withdrawn_at',null,
    'withdrawn_by',null,'withdrawn_reason',null))).* from last_resort_area_sources s where s.id='${publication}'`)
  await must(save({publicationId:uid(52)}))
  expect(await lookup()).toMatchObject({decision:'own',enabled:true})
})

it('granskad områdeskarta gäller utan beslut, motstridiga besked kräver handläggare', async () => {
  await seed(db,`insert into last_resort_area_sources(company_id,environment,kind,area_code,area_version,grid_owner_id,
    grid_area_code,metering_point_id,valid_from,source_reference,publisher,registered_by,reviewed_by,reviewed_at,review_note)
    values ('${A.company}','test','area_link','Nät 1','v1','${owner}','${GRID.area}','${A.point}','2027-07-01',
      'Områdeskarta','Testnät','${A.registrar}','${A.reviewer}',now(),'Kontrollerad')`)
  expect(await lookup()).toMatchObject({decision:'own',enabled:false})
  await seed(db,`insert into last_resort_area_sources select (jsonb_populate_record(null::last_resort_area_sources,
    to_jsonb(s) || jsonb_build_object('id','${uid(53)}','supplier_ediel_id','${B.supplier}',
      'supplier_org_number','5560000002'))).* from last_resort_area_sources s where s.id='${publication}'`)
  expect(await lookup()).toMatchObject({decision:'unknown',enabled:false})
  await approvedBrp(db,A)
  expect((await save()).error?.message).toBe('last_resort_role_publication')
})

it('läser endast nätföretag i rätt miljö och bolag',async () => {
  const {id} = await must(save({mode:'disabled'}))
  for (const change of ["environment='production'",`environment='test',company_id='${B.company}'`]) {
    await seed(db,`update grid_owners set ${change} where id='${owner}'`)
    expect(await lookup()).toMatchObject({decision:'unknown',enabled:false})
    expect((await save({id,mode:'disabled'})).error).toBeTruthy()
    expect(await must(read())).toMatchObject({roles:[],publications:[]})
  }
})

it.each([false,true])('läser godkänd balansansvarig i skrivskyddad transaktion, läsfunktion installerad %s',async installed=>{
  if (installed) await db.exec('create schema if not exists gridex_production_settings')
  // Kontrollera anropets argument och vilken väg som används även före samlingen med PROD-BAS.
  await db.exec(`drop function if exists gridex_production_settings.read_registered_brp_v1(uuid,text,text,text,text,timestamptz)`)
  if (installed) await db.exec(`
    create function gridex_production_settings.read_registered_brp_v1(uuid,text,text,text,text,timestamptz)
    returns jsonb language sql stable set search_path=pg_catalog as $$
      select jsonb_build_object('status',case when ($1,$2,$3,$4,$5,$6)=
        ('${A.company}'::uuid,'test','${GRID.ediel}','${GRID.area}','consumption','2027-07-01T00:00:00+01:00'::timestamptz)
        and current_setting('transaction_read_only')='on' then 'authorized' else 'held' end)
    $$`)
  await approvedBrp(db,A)
  await must(save())
  expect(await lookup()).toMatchObject({decision:'own',enabled:true})
  await db.exec('set transaction read only')
  expect((await db.query('show transaction_read_only')).rows).toEqual([{transaction_read_only:'on'}])
  expect(await lookup()).toMatchObject({decision:'own',enabled:installed})
  expect(await lookup({p_company_id:B.company,p_supplier_ediel_id:B.supplier})).toMatchObject({decision:'unknown',enabled:false})
  expect(await lookup({p_company_id:GRIDEX,p_supplier_ediel_id:'40003'})).toMatchObject({decision:'unknown',enabled:false})
})
