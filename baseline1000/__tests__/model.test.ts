import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'

const db=new PGlite()
const sql=readFileSync('original.sql','utf8')
const records=JSON.stringify([{edielId:'70101',market:'EL',roles:['grid_owner']}])
const ok={edielId:'70101',reason:null,families:['UTILTS'],newOwner:true}
const held={...ok,reason:'multiple_roles',families:[],newOwner:false}
type State={owners:Record<string,unknown[]>;existing:Record<string,string>;outside:string;baseline:string}
async function state() {
  return (await db.query<{s:State}>('SELECT gridex_registry_import.owner_state_v1($1) s',[records])).rows[0].s
}
async function effects(before:State,after:State,items:Array<typeof ok|typeof held>) {
  return (await db.query<{e:{baseline:string;owners:Record<string,unknown>}}>(
    'SELECT gridex_registry_import.owner_effects_v1($1,$2,$3) e',
    [JSON.stringify(before),JSON.stringify(after),JSON.stringify(items)])).rows[0].e
}
beforeAll(async()=>{
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA gridex_registry_import; CREATE SCHEMA gridex_certificate_trust;
    CREATE TABLE grid_owners (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),company_id uuid,environment text DEFAULT 'production',
      platform_market_actor_id uuid,ediel_id text,verification_metadata jsonb DEFAULT '{}',
      verification_reasons text[] DEFAULT '{}',name text,owner_code text,country text,org_number text,
      organization_number text,source text,is_active boolean,lifecycle_status text,communication_email text,
      default_prodat_subaddress text,default_utilts_subaddress text,actor_registry_status text,
      manual_review_required boolean,manual_review_reason text,verification_status text,electricity_scope_status text,
      excluded_from_electricity_scope boolean,verified_for_customer_flow boolean,supplier_switch_ready boolean,
      prodat_ready_for_customer_flow boolean,utilts_ready_for_metering_flow boolean,notes text
    );
    ${readFileSync('tables.sql','utf8')}
    CREATE TABLE platform_actor_routes(id uuid PRIMARY KEY, actor_id uuid,address text);
    CREATE TABLE platform_actor_certificates(id uuid DEFAULT gen_random_uuid(),raw_certificate_pem text,actor_id uuid,ediel_id text);
    CREATE TABLE grid_owner_verification_reviews(id uuid DEFAULT gen_random_uuid(),details text,platform_market_actor_id uuid,grid_owner_id uuid);
    CREATE TABLE actor_registry_conflicts(id uuid DEFAULT gen_random_uuid(),details text,actor_id uuid,grid_owner_id uuid,company_id uuid);
    CREATE FUNCTION gridex_certificate_trust.ca_route_digest_v1(text, public.platform_actor_routes)
      RETURNS text LANGUAGE sql AS $$ SELECT encode(sha256(convert_to($1||$2.address,'UTF8')),'hex') $$;
    ${sql}
    CREATE FUNCTION gridex_registry_import.before_model(p_records jsonb) RETURNS jsonb
      LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog SET timezone='UTC' AS $$
 WITH requested AS (
   SELECT r->>'edielId' AS eid FROM jsonb_array_elements(p_records) r
    WHERE r->>'market'='EL' AND r->'roles' ? 'grid_owner' AND r->>'edielId' ~ '^[0-9]{5}$'
 ), owners AS MATERIALIZED (
   SELECT g.*,CASE WHEN g.company_id IS NULL AND g.environment='production' THEN q.eid END AS scope_id
   FROM public.grid_owners g LEFT JOIN requested q ON q.eid=g.ediel_id
 ), visible AS (
   SELECT g.scope_id, g.id, jsonb_build_object(
     'name',g.name,'code',g.owner_code,'edielId',g.ediel_id,'country',g.country,
     'orgNumber',g.org_number,'organizationNumber',g.organization_number,'source',g.source,
     'active',g.is_active,'lifecycle',g.lifecycle_status,'address',g.communication_email,
     'prodatSubaddress',g.default_prodat_subaddress,'utiltsSubaddress',g.default_utilts_subaddress,
     'actor',CASE WHEN g.platform_market_actor_id IS NULL THEN NULL
       WHEN a.n=1 THEN a.eid ELSE 'unresolved' END,
     'routes',paths.items,'actorStatus',g.actor_registry_status,'review',g.manual_review_required,
     'reviewReason',g.manual_review_reason,'status',g.verification_status,
     'reasons',ARRAY(SELECT reason FROM unnest(g.verification_reasons) reason ORDER BY reason),
     'scope',g.electricity_scope_status,'excluded',g.excluded_from_electricity_scope,
     'customer',g.verified_for_customer_flow,'switch',g.supplier_switch_ready,
     'prodat',g.prodat_ready_for_customer_flow,'utilts',g.utilts_ready_for_metering_flow
   ) AS item
   FROM owners g
   LEFT JOIN LATERAL (
     SELECT count(*) n,min(i.identifier_value) eid FROM public.platform_actor_identifiers i
     WHERE i.actor_id=g.platform_market_actor_id AND lower(i.identifier_type) IN ('edielid','ediel_id')
   ) a ON true
   LEFT JOIN LATERAL (
     SELECT coalesce(jsonb_agg(digest ORDER BY digest),'[]'::jsonb) items FROM (
       SELECT CASE WHEN t.id IS NULL OR t.actor_id IS DISTINCT FROM g.platform_market_actor_id
          THEN 'unresolved' ELSE gridex_certificate_trust.ca_route_digest_v1(g.ediel_id,t) END digest
       FROM jsonb_array_elements_text(g.verification_metadata->'verified_registry_routes') rid
       LEFT JOIN public.platform_actor_routes t ON t.id::text=rid
     ) wires
   ) paths ON true
   WHERE g.scope_id IS NOT NULL
 ), grouped AS (
   SELECT scope_id,jsonb_agg(item ORDER BY item) items FROM visible GROUP BY scope_id
 ), related AS (
   SELECT actor_id id FROM public.platform_actor_identifiers i JOIN requested q ON q.eid=i.identifier_value
   WHERE lower(i.identifier_type) IN ('edielid','ediel_id')
   UNION SELECT platform_market_actor_id FROM owners WHERE scope_id IS NOT NULL AND platform_market_actor_id IS NOT NULL
 ), evidence AS (
   SELECT 'owner' AS kind,g.id,encode(sha256(convert_to(to_jsonb(g)::text,'UTF8')),'hex') AS digest,
        g.scope_id IS NOT NULL AS relevant
     FROM owners g
   UNION ALL SELECT 'certificate',c.id,encode(sha256(convert_to(to_jsonb(c)::text,'UTF8')),'hex')
        ,c.actor_id IN (SELECT id FROM related) OR c.ediel_id IN (SELECT eid FROM requested)
     FROM public.platform_actor_certificates c
   UNION ALL SELECT 'review',v.id,encode(sha256(convert_to(to_jsonb(v)::text,'UTF8')),'hex')
        ,v.platform_market_actor_id IN (SELECT id FROM related) OR v.grid_owner_id IN (SELECT id FROM owners WHERE scope_id IS NOT NULL)
     FROM public.grid_owner_verification_reviews v
   UNION ALL SELECT 'conflict',k.id,encode(sha256(convert_to(to_jsonb(k)::text,'UTF8')),'hex')
        ,k.company_id IS NULL AND (k.actor_id IN (SELECT id FROM related) OR k.grid_owner_id IN (SELECT id FROM owners WHERE scope_id IS NOT NULL))
     FROM public.actor_registry_conflicts k
 )
 SELECT jsonb_build_object(
   'owners',(SELECT coalesce(jsonb_object_agg_unique(scope_id,items),'{}'::jsonb) FROM grouped),
   'baseline',(SELECT encode(sha256(convert_to(coalesce(string_agg(digest,'' ORDER BY kind,id),''),'UTF8')),'hex') FROM evidence WHERE relevant),
   'protected',(SELECT encode(sha256(convert_to(coalesce(string_agg(digest,'' ORDER BY kind,id),''),'UTF8')),'hex') FROM evidence WHERE kind<>'owner'),
   'outside',(SELECT encode(sha256(convert_to(coalesce(string_agg(encode(sha256(convert_to(to_jsonb(g)::text,'UTF8')),'hex'),
       '' ORDER BY g.id),''),'UTF8')),'hex') FROM owners g WHERE g.scope_id IS NULL),
   'rowHashes',(SELECT coalesce(jsonb_object_agg_unique(eid,digest),'{}'::jsonb) FROM (
     SELECT g.scope_id eid,encode(sha256(convert_to(jsonb_agg(to_jsonb(g) ORDER BY g.id)::text,'UTF8')),'hex') digest
     FROM owners g WHERE g.scope_id IS NOT NULL GROUP BY g.scope_id
   ) hashes),
   'existing',(SELECT coalesce(jsonb_object_agg_unique(id::text,scope_id),'{}'::jsonb) FROM owners WHERE scope_id IS NOT NULL)
 )
$$;
    ${readFileSync('patch.sql','utf8')}
  `)
},30000)
beforeEach(async()=>{
  await db.exec(`
    TRUNCATE platform_actor_import_runs,platform_actor_roles,grid_owners,platform_actor_identifiers,platform_actor_routes,platform_actor_certificates,
      grid_owner_verification_reviews,actor_registry_conflicts;
    INSERT INTO grid_owners(company_id,ediel_id,notes) VALUES(gen_random_uuid(),'70101','private-company-row');
    INSERT INTO grid_owners(environment,ediel_id,notes) VALUES('test','70101','private-test-row');
    INSERT INTO grid_owners(ediel_id,notes) VALUES(NULL,'unlinked-row');
  `)
})
afterAll(()=>db.close())

async function simulate() {
  await db.exec(`
    BEGIN;
    INSERT INTO platform_actor_identifiers(actor_id,identifier_value,identifier_type) VALUES(gen_random_uuid(),'70101','ediel_id');
    INSERT INTO platform_actor_routes SELECT gen_random_uuid(),actor_id,'prov@example.invalid' FROM platform_actor_identifiers;
    INSERT INTO grid_owners(ediel_id,platform_market_actor_id,verification_metadata,utilts_ready_for_metering_flow)
      SELECT '70101',actor_id,jsonb_build_object('verified_registry_routes',jsonb_build_array(id)),true
      FROM platform_actor_routes;
  `)
  try {return await state()} finally {await db.exec('ROLLBACK')}
}

it('compares business values across two rolled back imports with independent identifiers',async()=>{
  const before=await state()
  const a=await simulate(), b=await simulate()
  expect(a.existing).not.toEqual(b.existing)
  const result=await effects(before,a,[ok])
  expect(result).toEqual(await effects(before,b,[ok]))
  expect(result.owners['70101']).toMatchObject({before:[],after:[{actor:'70101',utilts:true}],newOwner:true})
  expect(JSON.stringify(result)).not.toMatch(/private-|unlinked-row|[0-9a-f]{8}-[0-9a-f]{4}-/)
  expect(await state()).toEqual(before)
})
it('keeps blocked outcomes visible even without a linked owner',async()=>{
  const before=await state()
  expect((await effects(before,before,[held])).owners['70101']).toMatchObject({reason:'multiple_roles',before:[],after:[]})
  await expect(effects(before,await simulate(),[held])).rejects.toThrow('owner_effect_changed')
})
it('stops private, test and unlinked changes without exposing the rows',async()=>{
  const before=await state()
  expect(before.owners).toEqual({})
  for (const test of ['company_id IS NOT NULL',"environment='test'",'ediel_id IS NULL']) {
    await db.exec('BEGIN; UPDATE grid_owners SET notes=null WHERE '+test)
    const after=await state()
    await db.exec('ROLLBACK')
    await expect(effects(before,after,[held])).rejects.toThrow('protected_owner_changed')
  }
})
it('requires a new review after a certificate, conflict or manual review change',async()=>{
  await db.exec("INSERT INTO platform_actor_identifiers(actor_id,identifier_value,identifier_type) VALUES(gen_random_uuid(),'70101','ediel_id')")
  const seen=new Set([(await state()).baseline])
  for (const table of ['platform_actor_certificates','actor_registry_conflicts','grid_owner_verification_reviews']) {
    const prior=await state()
    await db.exec("INSERT INTO "+table+" SELECT gen_random_uuid(),'internal-evidence',actor_id FROM platform_actor_identifiers")
    const now=await state()
    expect(JSON.stringify(now)).not.toContain('internal-evidence')
    await expect(effects(prior,now,[held])).rejects.toThrow('protected_owner_changed')
    seen.add(now.baseline)
  }
  expect(seen.size).toBe(4)
})
it('does not allow removal, replacement, hidden changes or a lost actor link',async()=>{
  const before=await state(), after=await simulate()
  await expect(effects(after,before,[held])).rejects.toThrow('protected_owner_changed')
  await expect(effects(after,await simulate(),[held])).rejects.toThrow('protected_owner_changed')
  await expect(effects(before,after,[])).rejects.toThrow('owner_not_reviewed')
  await expect(effects(before,after,[{...ok,newOwner:false}])).rejects.toThrow('owner_effect_changed')
  await expect(effects(before,after,[{...ok,families:['PRODAT','UTILTS']}])).rejects.toThrow('owner_effect_changed')
  Object.assign(after.owners['70101'][0] as object,{actor:'70102'})
  await expect(effects(before,after,[ok])).rejects.toThrow('owner_effect_changed')
})

it('separates a held owner from a changed route and detects hidden edits to the owner',async()=>{
  await db.exec(`
    INSERT INTO platform_actor_identifiers(actor_id,identifier_value,identifier_type) VALUES(gen_random_uuid(),'70101','ediel_id');
    INSERT INTO platform_actor_routes SELECT gen_random_uuid(),actor_id,'first@example.invalid' FROM platform_actor_identifiers;
    INSERT INTO grid_owners(ediel_id,platform_market_actor_id,verification_metadata)
      SELECT '70101',actor_id,jsonb_build_object('verified_registry_routes',jsonb_build_array(id))
      FROM platform_actor_routes;
  `)
  const before=await state()
  await db.exec("UPDATE platform_actor_routes SET address='second@example.invalid'")
  const changed=await state()
  expect(changed.owners).not.toEqual(before.owners)
  expect((await effects(before,changed,[held])).owners['70101']).toMatchObject({
    before:before.owners['70101'],after:changed.owners['70101'],reason:'multiple_roles',
  })
  await db.exec("UPDATE grid_owners SET notes='hidden' WHERE company_id IS NULL AND environment='production' AND ediel_id='70101'")
  await expect(effects(before,await state(),[held])).rejects.toThrow('owner_effect_changed')
})

it('ignores a private update between previews but never during the import',async()=>{
  const before=await state()
  await db.exec("UPDATE grid_owners SET notes='other' WHERE company_id IS NOT NULL")
  const after=await state()
  expect((await effects(before,before,[held]))).toEqual(await effects(after,after,[held]))
  await expect(effects(before,after,[held])).rejects.toThrow('protected_owner_changed')
})

const aid='71000000-0000-4100-8100-000000000001'
const linked='71000000-0000-4100-8100-000000000002'
const unrelated='71000000-0000-4100-8100-000000000003'
async function oldState(){
 return (await db.query<{s:State}>('select gridex_registry_import.before_model($1) s',[records])).rows[0].s
}
async function seed(){
 await db.exec(`
   insert into grid_owners(ediel_id,platform_market_actor_id) values('70101','${linked}');
   insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified)
     values('${aid}','EdielId','70101',true),('${linked}','ediel_id','70909',true),('${unrelated}','EdielId','70102',true);
   insert into platform_actor_roles(actor_id,actor_role,role_source,is_active,metadata)
     values('${aid}','grid_owner','xml_import',true,'{"note":"no-other-privileges"}'),
           ('${aid}','other','companies_xml',true,'{"importRunId":"synthetic-private-old","market":"EL"}'),
           ('${aid}','ESP','xml_import',true,'{"importRunId":"synthetic-private-old","market":"EL"}'),
           ('${aid}','ASP','xml_import',false,'{"importRunId":"synthetic-private-old","market":"EL"}'),
           ('${linked}','BalanceResponsible','xml_import',true,'{"importRunId":"synthetic-private-old","market":"EL"}'),
           ('${linked}','electricity_supplier','manual',true,'{}'),
           ('${unrelated}','other','xml_import',true,'{}');`)
}
const compared=(s:State)=>{const {baseline,...rest}=s;return rest}
it('the only difference from the previous result is baseline, with complete privacy and original no-role digest',async()=>{
 expect(await state()).toEqual(await oldState())
 await seed()
 const a=await state(),old=await oldState()
 expect(a.baseline).not.toEqual(old.baseline)
 expect(compared(a)).toEqual(compared(old))
 expect(JSON.stringify(a)).not.toMatch(/synthetic-private-old|BalanceResponsible|ESP|ASP|xml_import|no-other-privileges/)
 const proof=await effects(a,a,[held])
 expect(proof.baseline).toEqual(a.baseline)
 expect(proof.owners).toEqual((await effects(old,old,[held])).owners)
 await db.exec("update platform_actor_roles set metadata='{}' where actor_id='"+unrelated+"'")
 expect(await state()).toEqual(a)
 await db.exec("delete from platform_actor_roles where actor_role<>'grid_owner' and actor_id<>'"+unrelated+"'")
 expect(await state()).toEqual(await oldState())
})
it.each([
 ['one nested metadata attribute', "update platform_actor_roles set metadata=metadata||'{\"note\":true}' where actor_role='ESP'"],
 ['one source', "update platform_actor_roles set role_source='manual' where actor_role='BalanceResponsible'"],
 ['one inherited role UUID', "update platform_actor_roles set id=gen_random_uuid() where actor_role='ESP'"],
 ['one inherited importRunId', "update platform_actor_roles set metadata=jsonb_set(metadata,'{importRunId}','\"next-run\"') where actor_role='other' and actor_id='"+aid+"'"],
 ['one EdielId row UUID', "update platform_actor_identifiers set id=gen_random_uuid() where actor_id='"+aid+"'"],
 ['one EdielId value via existing owner linkage', "update platform_actor_identifiers set identifier_value='70102' where actor_id='"+linked+"'"],
 ['one identifier source', "update platform_actor_identifiers set source='manual' where actor_id='"+aid+"'"],
 ['one disabled role metadata', "update platform_actor_roles set metadata=metadata||'{\"other\":1}' where actor_role='ASP'"],
 ['one enabled flag', "update platform_actor_roles set is_active=false where actor_role='ESP'"],
 ['one manual role', "update platform_actor_roles set metadata='{\"note\":false}' where role_source='manual'"],
 ['one actor assignment', "update platform_actor_roles set actor_id='"+linked+"' where actor_role='ESP'"],
 ['one unknown role', "insert into platform_actor_roles(actor_id,actor_role) values('"+aid+"','new-unknown')"],
 ['one older role removed', "delete from platform_actor_roles where actor_role='BalanceResponsible'"],
])('a new review is required for %s alone',async(_,change)=>{
 await seed()
 const before=await state(),oldBefore=await oldState()
 const approved=await effects(before,before,[held])
 await db.exec('begin')
 try{
  expect((await db.query(change+' returning 1')).rows).toHaveLength(1)
  const now=await state(),oldNow=await oldState()
  expect(compared(now)).toEqual(compared(oldNow))
  expect(oldNow.baseline).toEqual(oldBefore.baseline)
  expect(now.baseline).not.toEqual(before.baseline)
  const changed=await effects(now,now,[held])
  expect(changed.owners).toEqual((await effects(oldNow,oldNow,[held])).owners)
  if(_==='one EdielId value via existing owner linkage'){
   expect(approved.owners['70101']).toMatchObject({before:[{actor:'70909'}],after:[{actor:'70909'}]})
   expect(changed.owners['70101']).toMatchObject({before:[{actor:'70102'}],after:[{actor:'70102'}]})
  }else expect(changed.owners).toEqual(approved.owners)
  expect(changed.baseline).not.toEqual(approved.baseline)
 } finally{await db.exec('rollback')}
 expect(await state()).toEqual(before)
})
it('older certificate, conflict, private and shared owner protection is kept when supplementary roles exist',async()=>{
 await seed()
 const before=await state()
 for(const q of [
  "insert into platform_actor_certificates(actor_id,ediel_id) values('"+aid+"','70101')",
  "insert into actor_registry_conflicts(actor_id,details) values('"+aid+"','private-conflict')",
  "insert into grid_owner_verification_reviews(platform_market_actor_id,details) values('"+aid+"','private-review')",
  "update grid_owners set notes='hidden' where platform_market_actor_id='"+linked+"'",
 ]){
  await db.exec('begin')
  try{
   await db.exec(q)
   const after=await state()
   expect(after.baseline).not.toEqual(before.baseline)
   expect(compared(after)).toEqual(compared(await oldState()))
   await expect(effects(before,after,[held])).rejects.toThrow(/protected_owner_changed|owner_effect_changed/)
  }finally{await db.exec('rollback')}
 }
})
it('version gate does not allow re-applying or overwriting another version',async()=>{
 const before=await state()
 await expect(db.exec(readFileSync('patch.sql','utf8'))).rejects.toThrow('registry_owner_state_version_required')
 expect(await state()).toEqual(before)
})

it('digest is independent of scan order and JSON key order',async()=>{
 await seed()
 const a=await state()
 await db.exec(`
   create temporary table backup as select * from platform_actor_roles;
   truncate platform_actor_roles;
   insert into platform_actor_roles select * from backup order by actor_role desc;
   drop table backup;
   update platform_actor_roles set metadata='{"market":"EL","importRunId":"synthetic-private-old"}' where actor_role='ESP';`)
 expect(await state()).toEqual(a)
})
it('new role identifiers created during import never enter the saved decision baseline',async()=>{
 await seed()
 const before=await state(),seen=await effects(before,before,[held])
 const results=[]
 for(let n=0;n<2;n++){
  await db.exec('begin')
  try{
   await db.exec("insert into platform_actor_roles(actor_id,actor_role) values('"+aid+"','new-unknown')")
   const after=await state()
   results.push(after.baseline)
   expect(await effects(before,after,[held])).toEqual(seen)
  }finally{await db.exec('rollback')}
 }
 expect(results[0]).not.toEqual(results[1])
})

const runId='ff700000-0000-4100-8100-000000000001'
const unrelatedRun='ff700000-0000-4100-8100-000000000002'
async function seedRuns(){
 await seed()
 await db.exec(`
   insert into platform_actor_import_runs(id,source,import_type,safe,started_at,status,completed_at,records_failed)
    values ('${runId}','never-expose-me','companies_xml',true,'2026-01-03T11:00:00Z','completed','2026-01-03T11:05:00Z',0),
           ('${unrelatedRun}','hidden-source','companies_xml',false,'2026-01-01T11:00:00Z','failed','2026-01-01T11:05:00Z',3);
   update platform_actor_roles set metadata=jsonb_build_object('importRunId','${runId}'::text)
     where actor_role in ('ESP','BalanceResponsible');
   update platform_actor_roles set metadata=jsonb_build_object('importRunId','${unrelatedRun}'::text)
     where actor_id='${unrelated}' or actor_role='grid_owner';`)
}
it.each([
 ['id', "id=gen_random_uuid()"],
 ['import type', "import_type='csv'"],
 ['started at', "started_at=started_at + interval '1 microsecond'"],
 ['safe', "safe=false"],
 ['status', "status='completed_with_warnings'"],
 ['completed at', "completed_at=completed_at + interval '1 microsecond'"],
 ['missing completion', "completed_at=null"],
 ['failed count', "records_failed=1"],
])('a change in the historical import %s alone invalidates prior effects',async(_,attribute)=>{
 await seedRuns()
 const a=await state(),frozen=await effects(a,a,[held])
 expect(JSON.stringify(a)).not.toMatch(/ff700000|never-expose-me|hidden-source|companies_xml/)
 const oldBefore=await oldState()
 expect((await db.query("update platform_actor_import_runs set "+attribute+" where id=$1 returning 1",[runId])).rows).toHaveLength(1)
 const b=await state(),recheck=await effects(b,b,[held])
 expect(await oldState()).toEqual(oldBefore)
 expect(compared(b)).toEqual(compared(a))
 expect(recheck.owners).toEqual(frozen.owners)
 expect(recheck.baseline).not.toEqual(frozen.baseline)
 expect(b.baseline).not.toEqual(a.baseline)
})
it('only exact string ids on related additional roles are bound, with bad id types handled safely',async()=>{
 await seedRuns()
 for(const value of [null,1,false,'', 'bad-uuid',runId.toUpperCase(),runId+' ',[runId],{id:runId}]){
  await db.query('update platform_actor_roles set metadata=$1::jsonb where actor_role IN (\'ESP\',\'BalanceResponsible\')',
    [JSON.stringify({importRunId:value})])
  const before=await state()
  await db.exec("update platform_actor_import_runs set records_failed=records_failed+1")
  expect(await state()).toEqual(before)
 }
 await db.exec("update platform_actor_roles set metadata='{}' where actor_role in ('ESP','BalanceResponsible')")
 const noRef=await state()
 await db.exec("update platform_actor_import_runs set status='cancelled'")
 expect(await state()).toEqual(noRef)
})
it('a historical import appearing and disappearing is reflected, including unsafe unfinished runs',async()=>{
 await seedRuns()
 await db.query('delete from platform_actor_import_runs where id=$1',[runId])
 const none=await state()
 await db.query("insert into platform_actor_import_runs(id,source,import_type,safe,status) values($1,'hidden','csv',false,'running')",[runId])
 const present=await state()
 expect(present.baseline).not.toEqual(none.baseline)
 await db.query("update platform_actor_import_runs set records_failed=1 where id=$1",[runId])
 expect((await state()).baseline).not.toEqual(present.baseline)
 await db.query("delete from platform_actor_import_runs where id=$1",[runId])
 expect(await state()).toEqual(none)
})
it('unrelated or primary role imports and extraneous fields do not affect a decision',async()=>{
 await seedRuns()
 const before=await state()
 await db.query("update platform_actor_import_runs set safe=not safe, completed_at=null where id=$1",[unrelatedRun])
 await db.query("update platform_actor_import_runs set source='different',metadata='{\"note\":true}',error_log='[1]',records_seen=31 where id=$1",[runId])
 expect(await state()).toEqual(before)
})
it.each(['ESP','other','ASP','BalanceResponsible','electricity_supplier'])('a reference solely on %s is sufficient to bind the import',async role=>{
 await seedRuns()
 await db.exec("update platform_actor_roles set metadata='{}'")
 await db.query("update platform_actor_roles set metadata=$1::jsonb where actor_role=$2 and actor_id<>$3",[JSON.stringify({importRunId:runId}),role,unrelated])
 const before=await state()
 await db.query("update platform_actor_import_runs set safe=false where id=$1",[runId])
 const after=await state()
 expect(after.baseline).not.toEqual(before.baseline)
 expect(compared(after)).toEqual(compared(before))
})
