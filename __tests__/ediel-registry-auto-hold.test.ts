import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'

const db = new PGlite()
const read = (file:string) => readFileSync('supabase/migrations/'+file+'.sql','utf8')
const change = read('20270120679261_registry_auto_hold')
const prior = read('20270120679087_verified_grid_owner_link')
const owner = '00000000-0000-4000-8000-000000000022'
const supplier = '00000000-0000-4000-8000-000000000024'
const local = '00000000-0000-4000-8000-000000000026'
const review = 'SELECT gridex_registry_import.legacy_auto_holds_v1() holds'
const publish = 'SELECT gridex_registry_import.apply_legacy_auto_holds_v1($1)'
const nightly = 'SELECT public.gridex_apply_actor_auto_send_readiness()'
const install = "INSERT INTO gridex_registry_import.electricity_sources SELECT gen_random_uuid(),now()"
const query = async (sql:string) => (await db.query(sql)).rows
function part(source:string, pattern:RegExp){
  const found=source.match(pattern)
  if(!found) throw new Error('test_prerequisite_changed')
  return found[0]
}
// Real O6.3, owner classifier, and nightly function with 79087's substitutions.
// A deliberately permissive readiness view isolates the additional hold.
// Synthetic provider and receipt rows never authorize a real application.
const blank = part(read('20260615143000_batch_o6_3_safe_blank_subaddress_backfill'),
  /create or replace view public\.gridex_o6_3_safe_blank_subaddress_candidates_v[\s\S]*?;/)
const classifier = part(prior,/CREATE FUNCTION gridex_registry_import\.grid_owner_actor_v1\([\s\S]*?\$\$;/)
const wasHeld = "(v.match_status IS DISTINCT FROM 'verified' AND gridex_registry_import.grid_owner_actor_v1(v.actor_id))"
const old = part(read('20260614110000_actor_route_filters_dedupe_and_auto_send_scope'),
  /create or replace function public\.gridex_apply_actor_auto_send_readiness\([\s\S]*?\$\$;/)
  .replaceAll('v.readiness_status',`(case when ${wasHeld} then 'needs_review' else v.readiness_status end)`)
  .replaceAll('v.blocking_reasons',`(case when ${wasHeld} then array_append(v.blocking_reasons,v.match_status) else v.blocking_reasons end)`)

beforeAll(async()=>{
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA gridex_registry_import; CREATE SCHEMA gridex_certificate_trust;
    CREATE TABLE public.platform_market_actors(id uuid PRIMARY KEY,name text,match_status text DEFAULT 'verified');
    CREATE TABLE public.platform_actor_identifiers(actor_id uuid,identifier_type text,identifier_value text,is_verified boolean DEFAULT true);
    CREATE TABLE public.platform_actor_roles(id uuid DEFAULT gen_random_uuid(),actor_id uuid,actor_role text,
      is_active boolean DEFAULT true,role_source text DEFAULT 'companies_xml',metadata jsonb DEFAULT '{}');
    CREATE TABLE public.platform_actor_routes(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),actor_id uuid,
      message_family text,environment text DEFAULT 'production',registry_market text,status text DEFAULT 'active',
      auto_send_allowed boolean,is_verified boolean DEFAULT true,communication_address text DEFAULT 'grid@example.invalid',
      party_id text DEFAULT '70101',interchange_party_id text DEFAULT '70101',subaddress text,application_reference text,
      created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now(),metadata jsonb DEFAULT '{}');
    CREATE TABLE public.platform_actor_readiness_runs(id uuid DEFAULT gen_random_uuid(),run_type text,status text,
      metadata jsonb,auto_enabled_count int,auto_disabled_count int,failed_count int,finished_at timestamptz);
    CREATE TABLE public.platform_actor_readiness_checks(run_id uuid,actor_id uuid,route_id uuid,certificate_id uuid,
      check_type text,status text,blocking_reasons text[],warnings text[],metadata jsonb,checked_at timestamptz,next_check_at timestamptz);
    CREATE VIEW public.platform_actor_send_readiness_v AS
      SELECT r.id route_id,r.actor_id,a.match_status,'ready_for_auto_send'::text readiness_status,
        r.environment,r.message_family,r.subaddress,NULL::uuid certificate_id,NULL::text certificate_fingerprint_sha256,
        '{}'::text[] blocking_reasons,'{}'::text[] warnings,NULL::timestamptz next_check_at
      FROM public.platform_actor_routes r JOIN public.platform_market_actors a ON a.id=r.actor_id;
    CREATE TABLE gridex_registry_import.electricity_sources(plan_id uuid,file_time timestamptz);
    CREATE TABLE gridex_registry_import.publication_plans(id uuid,decision_id uuid);
    CREATE TABLE gridex_registry_import.xml_file_decisions(id uuid,source_sha256 text);
    CREATE TABLE gridex_registry_import.route_market_current(route_id uuid,source_sha256 text);
    CREATE TABLE gridex_registry_import.route_market_sources(route_id uuid,source_sha256 text,actor_id uuid,market text,wire_tuple jsonb);
    CREATE TABLE gridex_registry_import.market_current(actor_id uuid,market text,source_sha256 text);
    CREATE FUNCTION gridex_registry_import.electricity_source_hold_v1(uuid,text,text,text,text)
      RETURNS text LANGUAGE sql AS $$ SELECT NULL::text $$;
    CREATE FUNCTION gridex_registry_import.route_tuple_v1(public.platform_actor_routes)
      RETURNS jsonb LANGUAGE sql AS $$ SELECT jsonb_build_array(($1).id,($1).communication_address) $$;
    CREATE FUNCTION gridex_certificate_trust.ca_route_digest_v1(text,public.platform_actor_routes)
      RETURNS text LANGUAGE sql AS $$ SELECT repeat('a',64) $$;
    INSERT INTO public.platform_market_actors(id,name) VALUES('${owner}','Mixed'),('${supplier}','Supplier'),('${local}','Owner');
    INSERT INTO public.platform_actor_identifiers(actor_id,identifier_type,identifier_value) VALUES
      ('${owner}','EdielId','70101'),('${supplier}','EdielId','70102'),('${local}','EdielId','70103');
    INSERT INTO public.platform_actor_roles(actor_id,actor_role) VALUES
      ('${owner}','grid_owner'),('${owner}','electricity_supplier'),('${supplier}','electricity_supplier'),('${local}','grid_owner');
    INSERT INTO public.platform_actor_routes(actor_id,message_family,registry_market,auto_send_allowed) VALUES
      ('${owner}','PRODAT',NULL,true),('${owner}','UTILTS',NULL,false),('${supplier}','PRODAT',NULL,true),
      ('${owner}','PRODAT','EL',false),('${owner}','UTILTS','EL',false),('${owner}','EDIEL_ACK',NULL,false);
    INSERT INTO public.platform_actor_routes(actor_id,message_family,registry_market,auto_send_allowed,status) VALUES
      ('${local}','PRODAT',NULL,false,'blocked'),('${local}','UTILTS',NULL,false,'inactive');
    INSERT INTO public.platform_actor_routes(actor_id,message_family,environment,auto_send_allowed)
      VALUES('${owner}','PRODAT','test',true);
    ${classifier}
    ${blank}
    ${old}
    ${change}
  `)
},30000)
beforeEach(async()=>{ await db.exec('BEGIN') })
afterEach(async()=>{ await db.exec('ROLLBACK') })
afterAll(()=>db.close())

async function list(){
  type Item={routeId:string;edielId:string;family:string;before:{autoSend:boolean};after:{status:string}}
  return (await db.query<{holds:Item[]}>(review)).rows[0].holds
}

it('lists older active owner rows with and without automation and preserves supplier, reply and manual routes',async()=>{
  const plan=await list()
  expect(plan).toHaveLength(2)
  expect(plan).toEqual(expect.arrayContaining(['PRODAT','UTILTS'].map(family=>expect.objectContaining({
    edielId:'70101',family,reason:'legacy_market_unverified',
    before:{status:'active',verified:true,autoSend:family==='PRODAT'},
    after:{status:'needs_review',verified:false,autoSend:false},
  }))))
  const rest="SELECT * FROM public.platform_actor_routes WHERE NOT (id=ANY($1::uuid[])) ORDER BY id"
  const ids=[plan.map(item=>item.routeId)]
  const before=await db.query(rest,ids)
  const blankCount="SELECT count(*)::int n FROM public.gridex_o6_3_safe_blank_subaddress_candidates_v WHERE can_auto_confirm"
  expect(await query(blankCount)).toEqual([{n:0}])
  await db.query(publish,[JSON.stringify(plan)])
  expect(await list()).toEqual([])
  expect((await db.query(rest,ids)).rows).toEqual(before.rows)
  expect(await query(blankCount)).toEqual([{n:2}])
})

it('requires the full exact hold list even if a legacy route has automation off',async()=>{
  const plan=await list()
  await expect(db.query(publish,[JSON.stringify(plan.filter(row=>row.before.autoSend))])).rejects.toThrow('legacy_plan_changed')
})
it('rejects stale addresses',async()=>{
  const holds=await list()
  await db.exec("UPDATE public.platform_actor_routes SET communication_address='other@example.invalid' WHERE auto_send_allowed")
  await expect(db.query(publish,[JSON.stringify(holds)])).rejects.toThrow('legacy_plan_changed')
})
it('refuses ambiguous identities',async()=>{
  await db.exec(`INSERT INTO public.platform_actor_identifiers VALUES('${owner}','ediel_id','70109',true)`)
  await expect(list()).rejects.toThrow('legacy_identity_required')
})
it('rejects collateral supplier changes',async()=>{
  await db.exec(`
    CREATE FUNCTION public.test_collateral() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN UPDATE public.platform_actor_routes SET status='inactive' WHERE actor_id='${supplier}'; RETURN NULL; END $$;
    CREATE TRIGGER test_collateral AFTER UPDATE ON public.platform_actor_routes
      FOR EACH ROW WHEN(NEW.actor_id='${owner}') EXECUTE FUNCTION public.test_collateral();`)
  await expect(db.query(publish,[JSON.stringify(await list())])).rejects.toThrow('legacy_scope_changed')
})
it('does not silently hold a supplier that first gains the owner role during the application',async()=>{
  const plan=JSON.stringify(await list())
  await db.query(publish,[plan])
  await db.exec(`INSERT INTO public.platform_actor_roles(actor_id,actor_role) VALUES('${supplier}','grid_owner')`)
  await expect(db.query('SELECT gridex_registry_import.require_legacy_auto_holds_v1($1)',[plan])).rejects.toThrow('legacy_hold_lost')
})
it('keeps 79087 intact before an installation and retains its existing block for an unverified owner',async()=>{
  await db.exec(`UPDATE public.platform_market_actors SET match_status='pending' WHERE id='${local}'`)
  await db.query(nightly)
  expect(await query(`SELECT DISTINCT auto_send_allowed FROM public.platform_actor_routes WHERE actor_id='${local}'`))
    .toEqual([{auto_send_allowed:false}])
  expect(await query(`SELECT DISTINCT auto_send_allowed FROM public.platform_actor_routes WHERE actor_id='${owner}' AND registry_market='EL'`))
    .toEqual([{auto_send_allowed:true}])
})
it('blocks direct nightly reactivation and reports the reason after publication',async()=>{
  await db.query(publish,[JSON.stringify(await list())])
  await db.query(install)
  await db.query(nightly)
  expect(await query(`SELECT DISTINCT auto_send_allowed FROM public.platform_actor_routes WHERE actor_id='${owner}'
    AND environment='production' AND message_family IN ('PRODAT','UTILTS')`)).toEqual([{auto_send_allowed:false}])
  expect(await query(`SELECT DISTINCT auto_send_allowed FROM public.platform_actor_routes WHERE actor_id='${supplier}'`))
    .toEqual([{auto_send_allowed:true}])
  expect(await query(`SELECT DISTINCT status,blocking_reasons[1] reason FROM public.platform_actor_readiness_checks
    WHERE actor_id='${owner}' AND metadata->>'message_family' IN ('PRODAT','UTILTS')
    AND blocking_reasons<>'{}'::text[] ORDER BY reason`))
    .toEqual([{status:'blocking',reason:'electricity_send_approval_required'},{status:'blocking',reason:'legacy_market_unverified'}])
})
it('retains existing qualified EL rights but revokes them on a changed wire address',async()=>{
  await db.query(install)
  await db.exec(`
    INSERT INTO gridex_registry_import.publication_plans SELECT plan_id,gen_random_uuid() FROM gridex_registry_import.electricity_sources;
    INSERT INTO gridex_registry_import.xml_file_decisions SELECT decision_id,'fixture' FROM gridex_registry_import.publication_plans;
    UPDATE public.platform_actor_routes SET auto_send_allowed=true WHERE registry_market='EL';
    INSERT INTO gridex_registry_import.route_market_current SELECT id,'fixture' FROM public.platform_actor_routes WHERE registry_market='EL';
    INSERT INTO gridex_registry_import.route_market_sources
      SELECT id,'fixture',actor_id,'EL',gridex_registry_import.route_tuple_v1(r) FROM public.platform_actor_routes r WHERE registry_market='EL';
    INSERT INTO gridex_registry_import.market_current VALUES ('${owner}','EL','fixture');`)
  await db.query(nightly)
  const enabled="SELECT count(*)::int n FROM public.platform_actor_routes WHERE registry_market='EL' AND auto_send_allowed"
  expect(await query(enabled)).toEqual([{n:2}])
  await db.exec("UPDATE public.platform_actor_routes SET communication_address='different@example.invalid' WHERE registry_market='EL'")
  await db.query(nightly)
  expect(await query(enabled)).toEqual([{n:0}])
})
it('does not add callable entry points',async()=>{
  const rows=await query(`SELECT proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    CROSS JOIN pg_roles r WHERE n.nspname='gridex_registry_import' AND r.rolname IN ('service_role','anon','authenticated')
    AND proname IN ('legacy_auto_holds_v1','require_legacy_auto_holds_v1','apply_legacy_auto_holds_v1','nightly_auto_hold_v1')
    AND has_function_privilege(r.oid,p.oid,'EXECUTE')`)
  expect(rows).toEqual([])
})
