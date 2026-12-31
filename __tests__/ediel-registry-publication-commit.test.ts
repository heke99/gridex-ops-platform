import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'

const db = new PGlite()
const migration = (name:string) => readFileSync('supabase/migrations/202701206'+name+'.sql','utf8')
const apply = migration('79258_registry_commit')
const actor = '00000000-0000-4000-8000-000000000022'
const preview = '00000000-0000-4000-8000-000000000044'
const decision = '00000000-0000-4000-8000-000000000066'
const owner = {edielId:'70101',role:'grid_owner',status:'candidate'}
const plan = {publication:{entries:[owner],routes:[{...owner,family:'PRODAT',routeSha256:'d'.repeat(64)}]}}
const actors = [{id:'70101'}]
const outcomes = {baseline:'f'.repeat(64),owners:{'70101':{families:['PRODAT'],reason:null}}}
const effects = [{version:2,actors,ownerResults:outcomes}]
const command = 'SELECT gridex_registry_import.commit_registry_write_v1($1,$2,$3,$4,$5) AS result'
let binding:string

// Real source installation and hold (79246), preview/confirmation (79249),
// combined review (79257) and commit. Everything else uses synthetic input.
// The importer deliberately simulates side effects and failures, never sends.
beforeAll(async()=>{
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA gridex_registry_import; CREATE SCHEMA gridex_certificate_trust;
    CREATE TABLE public.witness(mode text);
    INSERT INTO public.witness VALUES('ok');
    CREATE TABLE public.audit_logs(id uuid DEFAULT gen_random_uuid(),company_id uuid,actor_user_id uuid,
      entity_type text,entity_id text,action text,metadata jsonb);
    CREATE TABLE public.platform_actor_roles(id uuid,actor_id uuid,actor_role text,is_active boolean);
    INSERT INTO public.platform_actor_roles VALUES(gen_random_uuid(),gen_random_uuid(),'grid_owner',false);
    CREATE TABLE public.platform_actor_routes(id uuid,actor_id uuid,message_family text,status text,registry_market text,
      environment text,is_verified boolean,auto_send_allowed boolean,valid_from date,valid_to date,
      requires_poa boolean,metadata jsonb,party_id text,address text);
    INSERT INTO public.platform_actor_routes VALUES(gen_random_uuid(),gen_random_uuid(),'PRODAT','active','EL',
      'production',true,true,NULL,NULL,false,'{}','70101','a@example.invalid');
    INSERT INTO public.platform_actor_routes VALUES(gen_random_uuid(),gen_random_uuid(),'UTILTS','inactive','EL',
      'production',false,false,NULL,NULL,false,'{}','70101','b@example.invalid');
    INSERT INTO public.platform_actor_roles SELECT gen_random_uuid(),actor_id,'grid_owner',true FROM public.platform_actor_routes WHERE auto_send_allowed;
    CREATE TABLE gridex_registry_import.xml_previews(id uuid PRIMARY KEY, actor_user_id uuid,source_bytes bytea,
      source_sha256 text,snapshot_sha256 text,review_plan jsonb,plan_sha256 text,generated_at timestamptz,received_at timestamptz);
    INSERT INTO gridex_registry_import.xml_previews SELECT '${preview}','${actor}',bytes,encode(sha256(bytes),'hex'),
      repeat('b',64),p,encode(sha256(convert_to(p::text,'UTF8')),'hex'),'2026-12-28T08:00:00Z',clock_timestamp()
      FROM (SELECT convert_to('<fictional/>','UTF8') bytes,'${JSON.stringify(plan)}'::jsonb p) s;
    CREATE TABLE gridex_registry_import.xml_file_decisions(id uuid PRIMARY KEY,preview_id uuid,actor_user_id uuid,
      source_sha256 text,snapshot_sha256 text,plan_sha256 text,generated_at timestamptz,approved_at timestamptz);
    INSERT INTO gridex_registry_import.xml_file_decisions
      SELECT '${decision}',id,actor_user_id,source_sha256,snapshot_sha256,plan_sha256,generated_at,clock_timestamp()
      FROM gridex_registry_import.xml_previews;
    CREATE TABLE gridex_registry_import.publication_plans(id uuid PRIMARY KEY,decision_id uuid,publication jsonb);
    CREATE TABLE gridex_registry_import.batches(source_sha256 text,source_bytes bytea,normalized_sha256 text,
      source_kind text,actor_user_id uuid,result jsonb,ui_run_id uuid,import_run_id uuid,created_at timestamptz);
    CREATE FUNCTION gridex_registry_import.immutable_v1() RETURNS trigger LANGUAGE plpgsql
      AS $$ BEGIN RAISE EXCEPTION 'immutable'; END $$;
    CREATE FUNCTION gridex_registry_import.require_preview_admin_v1(uuid) RETURNS void LANGUAGE plpgsql
      AS $$ BEGIN IF $1 IS DISTINCT FROM '${actor}'::uuid THEN RAISE EXCEPTION 'admin_required'; END IF; END $$;
    CREATE FUNCTION public.canonical_actor_is_platform_admin(uuid) RETURNS boolean LANGUAGE sql
      AS $$ SELECT mode<>'revoked' FROM public.witness $$;
    CREATE FUNCTION public.ediel_registry_review_snapshot_v1(uuid) RETURNS jsonb LANGUAGE sql
      AS $$ SELECT jsonb_build_object('snapshotHash',repeat('b',64)) $$;
    CREATE FUNCTION public.ediel_approve_registry_preview_v1(uuid,uuid,text,text,text,jsonb) RETURNS jsonb LANGUAGE sql
      AS $$ SELECT jsonb_build_object('decisionId','${decision}') $$;
    CREATE FUNCTION gridex_registry_import.require_write_binding_v1(bytea,jsonb,jsonb,text) RETURNS void
      LANGUAGE plpgsql AS $$ BEGIN RETURN; END $$;
    CREATE FUNCTION gridex_registry_import.record_publication_plan_v1(uuid,uuid,jsonb) RETURNS uuid LANGUAGE sql
      AS $$ INSERT INTO gridex_registry_import.publication_plans VALUES(gen_random_uuid(),$2,$3) RETURNING id $$;
    CREATE FUNCTION gridex_registry_import.simulate_registry_write_v2(uuid,uuid,jsonb,jsonb) RETURNS jsonb LANGUAGE sql
      AS $$ SELECT '${JSON.stringify(effects)}'::jsonb $$;
    CREATE FUNCTION gridex_registry_import.electricity_state_v1() RETURNS jsonb LANGUAGE sql
      AS $$ SELECT '{}'::jsonb $$;
    CREATE FUNCTION gridex_registry_import.owner_state_v1(jsonb) RETURNS jsonb LANGUAGE sql
      AS $$ SELECT '{}'::jsonb $$;
    CREATE FUNCTION gridex_registry_import.route_tuple_v1(public.platform_actor_routes) RETURNS jsonb LANGUAGE sql
      AS $$ SELECT jsonb_build_array(($1).actor_id,($1).party_id,($1).address) $$;
    CREATE FUNCTION gridex_registry_import.grid_owner_actor_v1(uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
    CREATE FUNCTION gridex_certificate_trust.ca_route_digest_v1(text,public.platform_actor_routes) RETURNS text LANGUAGE sql
      AS $$ SELECT repeat(CASE WHEN mode='held' THEN 'c' ELSE 'd' END,64) FROM public.witness $$;
    CREATE FUNCTION gridex_registry_import.keep_owner_stops_v1(jsonb,jsonb) RETURNS void LANGUAGE plpgsql
      AS $$ BEGIN RETURN; END $$;
    CREATE FUNCTION gridex_registry_import.verify_owner_outcomes_v1(uuid,uuid,text,jsonb) RETURNS jsonb LANGUAGE sql
      AS $$ SELECT '${JSON.stringify(outcomes)}'::jsonb $$;
    CREATE FUNCTION gridex_registry_import.owner_effects_v1(jsonb,jsonb,jsonb) RETURNS jsonb LANGUAGE sql AS $$ SELECT $3 $$;
    CREATE FUNCTION gridex_registry_import.require_owner_routes_v1(jsonb,jsonb,jsonb) RETURNS void LANGUAGE plpgsql
      AS $$ BEGIN RETURN; END $$;
    CREATE FUNCTION gridex_registry_import.electricity_effects_v1(jsonb,jsonb) RETURNS jsonb LANGUAGE sql
      AS $$ SELECT CASE WHEN mode='drift' THEN '[]'::jsonb ELSE '${JSON.stringify(actors)}'::jsonb END FROM public.witness $$;
    ${migration('79246_registry_approved_source')}
    ${migration('79249_registry_write_preview')}
    ${migration('79257_registry_combined_review')}
    CREATE FUNCTION public.ediel_apply_actor_registry_v1(uuid,text,text,text,text,jsonb)
      RETURNS jsonb LANGUAGE plpgsql AS $$
    DECLARE m text; u uuid:=gen_random_uuid(); i uuid:=gen_random_uuid(); ids jsonb; receipt jsonb;
    BEGIN
      SELECT mode INTO STRICT m FROM public.witness;
      IF NOT EXISTS(SELECT FROM gridex_registry_import.electricity_sources WHERE installed_by=$1)
      THEN RAISE EXCEPTION 'installation_out_of_order'; END IF;
      IF m='fail' THEN RAISE EXCEPTION 'import_error'; END IF;
      IF m='transfer' THEN UPDATE public.platform_actor_routes SET address='wrong@example.invalid' WHERE auto_send_allowed; END IF;
      IF m='enabled' THEN UPDATE public.platform_actor_routes SET auto_send_allowed=true WHERE NOT auto_send_allowed; END IF;
      IF m='disabled' THEN UPDATE public.platform_actor_roles SET is_active=false; END IF;
      IF m='role' THEN UPDATE public.platform_actor_roles SET is_active=true; END IF;
      IF m='unblocked' THEN UPDATE public.platform_actor_routes SET status='active' WHERE status='inactive'; END IF;
      SELECT jsonb_agg(id) INTO ids FROM public.platform_actor_routes WHERE message_family='PRODAT';
      receipt:=jsonb_build_object('uiRunId',u,'importRunId',i,'routeIds',ids,'totalRecords',jsonb_array_length($6),
        'errors',0,'conflicts',0,'reusedExistingRun',false);
      IF m<>'missing' THEN
        INSERT INTO gridex_registry_import.batches VALUES($3,decode($2,'base64'),encode(sha256(convert_to($6::text,'UTF8')),'hex'),
          $4,$1,receipt,u,i,clock_timestamp());
      END IF;
      RETURN receipt;
    END $$;
    ${apply}
  `)
  binding = await review('preview',null)
},30000)
afterAll(()=>db.close())

async function review(mode:'preview'|'confirm',digest:string|null){
  const result = await db.query<{digest:string}>(
    "SELECT gridex_registry_import.review_effects_v1($1,$2,$3,$4,$5,$6)->>'bindingSha256' digest",
    [actor,preview,JSON.stringify(plan),JSON.stringify(actors),mode,digest])
  return result.rows[0].digest
}

function commit(digest:string,user=actor){
  return db.query<{result:{published:boolean;bindingSha256:string}}>(
    command,[user,preview,JSON.stringify(plan),JSON.stringify(actors),digest])
}

async function counts(){
  return (await db.query(`SELECT
    (SELECT count(*)::int FROM gridex_registry_import.electricity_sources) sources,
    (SELECT count(*)::int FROM gridex_registry_import.publication_plans) plans,
    (SELECT count(*)::int FROM gridex_registry_import.batches) imports,
    (SELECT count(*)::int FROM public.audit_logs) events,
    (SELECT count(*)::int FROM public.platform_actor_roles WHERE is_active) active_roles,
    (SELECT count(*)::int FROM public.platform_actor_routes WHERE auto_send_allowed) automatic,
    (SELECT address FROM public.platform_actor_routes WHERE message_family='PRODAT') address`)).rows[0]
}

it('does not make the application callable or approve on installation',async()=>{
  const privileges=await db.query(`SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role')
    AND has_function_privilege(oid,'gridex_registry_import.commit_registry_write_v1(uuid,uuid,jsonb,jsonb,text)','EXECUTE')`)
  expect(privileges.rows).toEqual([])
  expect(apply).not.toMatch(/GRANT\s+|SECURITY\s+DEFINER|CREATE (OR REPLACE )?FUNCTION public\./i)
  expect(await counts()).toEqual({sources:0,plans:0,imports:0,events:0,active_roles:1,automatic:1,address:'a@example.invalid'})
  await expect(commit(binding)).rejects.toThrow('write_confirmation_required')
  await expect(commit('a'.repeat(64))).rejects.toThrow('write_binding_changed')
  await expect(commit(binding,preview)).rejects.toThrow('admin_required')
  await db.exec('BEGIN')
  try {
    await review('confirm',binding)
    await expect(commit(binding)).rejects.toThrow('write_confirmation_required')
  } finally { await db.exec('ROLLBACK') }
})

it('requires a separate decision and rolls back installation, import and rights on every failure',async()=>{
  await review('confirm',binding)
  const baseline = await counts()
  for(const [mode,reason] of [
    ['revoked','scope_required'], ['fail','import_error'], ['missing','commit_incomplete'],
    ['drift','effects_changed'], ['transfer','send_right_changed'], ['enabled','send_right_changed'],
    ['unblocked','send_right_changed'], ['role','role_reactivated'], ['held','previous_route_held'],
    ['disabled','previous_route_held'],
  ]){
    await db.query('UPDATE public.witness SET mode=$1',[mode])
    await expect(commit(binding)).rejects.toThrow(reason)
    expect(await counts()).toEqual(baseline)
  }
  await db.exec("UPDATE public.witness SET mode='ok'")
  expect((await commit(binding)).rows[0].result).toMatchObject({published:true,bindingSha256:binding,decisionId:decision})
  const done=await counts()
  expect(done).toEqual({sources:1,plans:1,imports:1,events:1,active_roles:1,automatic:1,address:'a@example.invalid'})
  await expect(commit(binding)).rejects.toThrow('write_preview_changed')
  expect(await counts()).toEqual(done)
},30000)
