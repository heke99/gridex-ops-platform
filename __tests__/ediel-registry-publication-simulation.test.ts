// Testa transaktionsgränsen utan uppkoppling. Den lilla importören nedan
// ger avsiktligt fel efter skrivning för att prova återställning.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'

const db=new PGlite()
const admin='00000000-0000-4000-8000-000000000001'
const preview='00000000-0000-4000-8000-000000000002'
beforeAll(async()=>{
  await db.exec(`
   CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
   CREATE SCHEMA gridex_registry_import; CREATE SCHEMA gridex_ediel_readiness;
   CREATE TABLE public.platform_market_actors (name text);
   CREATE TABLE public.platform_actor_roles(); CREATE TABLE public.platform_actor_routes();
   CREATE TABLE public.platform_actor_certificates(); CREATE TABLE public.platform_actor_aliases();
   CREATE TABLE public.grid_owners(); CREATE TABLE public.ediel_agt_readiness();
   CREATE TABLE public.ediel_retest_invalidations(); CREATE TABLE gridex_ediel_readiness.production_attestations();
   CREATE TABLE gridex_registry_import.market_current(); CREATE TABLE gridex_registry_import.route_market_current();
   CREATE TABLE gridex_registry_import.batches(source_sha256 text,created_at timestamptz,source_bytes bytea,
     normalized_sha256 text,source_kind text,actor_user_id uuid,result jsonb,ui_run_id uuid,import_run_id uuid);
   CREATE TABLE gridex_registry_import.xml_previews(id uuid, actor_user_id uuid, snapshot_sha256 text, review_plan jsonb,
     generated_at timestamptz,received_at timestamptz,plan_sha256 text,source_sha256 text,source_bytes bytea);
   INSERT INTO gridex_registry_import.xml_previews
     SELECT '${preview}','${admin}',repeat('b',64),p,clock_timestamp(),clock_timestamp(),
       encode(sha256(convert_to(p::text,'UTF8')),'hex'),encode(sha256(src),'hex'),src
     FROM (SELECT '{"publication":{"version":1}}'::jsonb p,convert_to('<Company/>','UTF8') src) s;
   CREATE FUNCTION gridex_registry_import.require_preview_admin_v1(actor uuid) RETURNS void LANGUAGE plpgsql AS $$
     BEGIN IF actor IS DISTINCT FROM '${admin}'::uuid THEN RAISE EXCEPTION 'fixture_denied'; END IF; END $$;
   CREATE FUNCTION gridex_registry_import.lock_import_graph_v1() RETURNS void LANGUAGE plpgsql AS $$BEGIN END$$;
   CREATE FUNCTION public.ediel_registry_review_snapshot_v1(uuid) RETURNS jsonb LANGUAGE sql AS $$
     SELECT jsonb_build_object('snapshotHash',repeat('b',64)) $$;
   CREATE FUNCTION gridex_registry_import.require_write_binding_v1(bytea,jsonb,jsonb,text) RETURNS void LANGUAGE plpgsql AS $$
     BEGIN IF $2 IS DISTINCT FROM '{"version":1}'::jsonb THEN RAISE EXCEPTION 'fixture_scope'; END IF; END $$;
   CREATE FUNCTION gridex_registry_import.electricity_state_v1() RETURNS jsonb LANGUAGE sql AS $$
     SELECT coalesce(jsonb_agg(name),'[]'::jsonb) FROM public.platform_market_actors $$;
   CREATE FUNCTION gridex_registry_import.electricity_effects_v1(jsonb,jsonb) RETURNS jsonb LANGUAGE sql AS $$
     SELECT CASE WHEN $1=$2 THEN '[]'::jsonb ELSE $2 END $$;
   CREATE FUNCTION public.ediel_apply_actor_registry_v1(uuid,text,text,text,text,jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
   DECLARE res jsonb; ui uuid:=gen_random_uuid(); run uuid:=gen_random_uuid(); task text:=$6#>>'{0,task}';
   BEGIN
     IF task<>'empty' THEN INSERT INTO public.platform_market_actors VALUES('Provnät'); END IF;
     IF task='collision' THEN RAISE EXCEPTION USING ERRCODE='GX051',MESSAGE='fixture_collision'; END IF;
     IF task='failure' THEN RAISE EXCEPTION 'fixture_stopped'; END IF;
     res:=jsonb_build_object('uiRunId',ui,'importRunId',run,'reusedExistingRun',false,'totalRecords',1,
       'errors',0,'conflicts',CASE WHEN task='held' THEN 1 ELSE 0 END);
     IF task<>'missing' THEN
       INSERT INTO gridex_registry_import.batches VALUES($3,now(),decode($2,'base64'),
        encode(sha256(convert_to($6::text,'UTF8')),'hex'),$4,$1,res,ui,run);
     END IF;
     RETURN res;
   END $$;
   ${readFileSync('supabase/migrations/20270120679251_registry_simulation.sql','utf8')}
  `)
},30000)
afterAll(()=>db.close())

async function simulate(task:string,version=1,user=admin) {
  const result=await db.query<{ changes: unknown }>('SELECT gridex_registry_import.simulate_registry_write_v1($1,$2,$3,$4) AS changes',
    [user,preview,JSON.stringify({publication:{version}}),JSON.stringify([{task}])])
  return result.rows[0].changes
}
async function untouched() {
  const rows=await db.query('SELECT * FROM public.platform_market_actors')
  const batches=await db.query('SELECT * FROM gridex_registry_import.batches')
  expect(rows.rows).toEqual([])
  expect(batches.rows).toEqual([])
}
it('observes changes then rolls the import and receipts back, including repeat runs',async()=>{
  for (let i=0;i<2;i++) {
    expect(await simulate('ok')).toEqual(['Provnät'])
    await untouched()
  }
})
it.each([['empty','simulation_empty'],['missing','simulation_incomplete'],['held','simulation_incomplete'],
  ['failure','fixture_stopped'],['collision','fixture_collision']])('restores on %s and does not swallow import errors',async(task,error)=>{
  await expect(simulate(task)).rejects.toThrow(error)
  await untouched()
})
it('requires the current review and the same administrator',async()=>{
  await expect(simulate('ok',2)).rejects.toThrow('simulation_stale')
  await expect(simulate('ok',1,preview)).rejects.toThrow('fixture_denied')
  await untouched()
})
