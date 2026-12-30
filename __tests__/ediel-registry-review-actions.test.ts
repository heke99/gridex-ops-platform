import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'

const db = new PGlite()
const migration = readFileSync('supabase/migrations/20270120679267_registry_review_actions.sql','utf8')
const user = '00000000-0000-4000-8000-000000000022'
const preview = '00000000-0000-4000-8000-000000000044'
const decision = '00000000-0000-4000-8000-000000000066'
const binding = 'b'.repeat(64)
const plan = '{"publication":{"version":1}}'
const records = '[{"edielId":"70101"}]'
const rpc = {
  confirm: 'ediel_confirm_registry_changes_v1',
  commit: 'ediel_commit_registry_changes_v1',
}

// Probe the real public boundary with private function doubles. Neither the
// server role nor the browser roles can call the doubles directly. The
// underlying decision/commit transaction is tested separately.
beforeAll(async()=>{
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA gridex_registry_import;
    CREATE TABLE public.witness(action text PRIMARY KEY);
    CREATE TABLE public.scenario(mode text);
    INSERT INTO public.scenario VALUES ('ok');
    CREATE FUNCTION gridex_registry_import.require_preview_admin_v1(uuid)
    RETURNS void LANGUAGE plpgsql AS $$ BEGIN
      IF current_setting('role')<>'service_role' OR $1 IS DISTINCT FROM '${user}'::uuid
      THEN RAISE EXCEPTION 'fixture_admin_required' USING ERRCODE='42501'; END IF;
    END $$;
    CREATE FUNCTION public.canonical_actor_is_platform_admin(uuid)
    RETURNS boolean LANGUAGE sql AS $$
      SELECT CASE mode WHEN 'revoked' THEN false WHEN 'unknown' THEN NULL
        ELSE $1='${user}'::uuid END FROM public.scenario
    $$;
    CREATE FUNCTION gridex_registry_import.review_effects_v1(uuid,uuid,jsonb,jsonb,text,text)
    RETURNS jsonb LANGUAGE plpgsql AS $$
    DECLARE m text; value jsonb;
    BEGIN
      SELECT mode INTO STRICT m FROM public.scenario;
      IF ($1='${user}'::uuid AND $2='${preview}'::uuid AND $3='${plan}'::jsonb
         AND $4='${records}'::jsonb AND $5='confirm' AND $6='${binding}') IS NOT TRUE
      THEN RAISE EXCEPTION 'fixture_wrong_review'; END IF;
      INSERT INTO public.witness VALUES('confirm') ON CONFLICT DO NOTHING;
      value:=jsonb_build_object('effects',jsonb_build_array(jsonb_build_object('version',4,'privateData','never expose')),
        'decisionId','${decision}','previewId',$2,'bindingSha256',$6,'published',false,'internal',42);
      RETURN CASE m
        WHEN 'legacy' THEN jsonb_set(value,'{effects,0,version}','3')
        WHEN 'old_format' THEN value-'effects'
        WHEN 'wrong_preview' THEN jsonb_set(value,'{previewId}',to_jsonb($1))
        WHEN 'wrong_binding' THEN jsonb_set(value,'{bindingSha256}',to_jsonb(repeat('a',64)))
        WHEN 'published' THEN jsonb_set(value,'{published}','true')
        WHEN 'no_status' THEN value-'published'
        WHEN 'no_decision' THEN value-'decisionId'
        WHEN 'null_decision' THEN jsonb_set(value,'{decisionId}','null')
        ELSE value END;
    END $$;
    CREATE FUNCTION gridex_registry_import.commit_registry_write_v1(uuid,uuid,jsonb,jsonb,text)
    RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN
      IF ($1='${user}'::uuid AND $2='${preview}'::uuid AND $3='${plan}'::jsonb
         AND $4='${records}'::jsonb AND $5='${binding}') IS NOT TRUE
      THEN RAISE EXCEPTION 'fixture_wrong_commit'; END IF;
      IF NOT EXISTS(SELECT FROM public.witness WHERE action='confirm')
      THEN RAISE EXCEPTION 'fixture_confirmation_required'; END IF;
      INSERT INTO public.witness VALUES('commit');
      RETURN jsonb_build_object('published',true,'decisionId','${decision}','bindingSha256',$5);
    END $$;
    REVOKE ALL ON ALL FUNCTIONS IN SCHEMA gridex_registry_import FROM PUBLIC,anon,authenticated,service_role;
    ${migration}
  `)
},30000)

afterEach(async()=>{
  await db.exec("RESET ROLE; UPDATE public.scenario SET mode='ok'; TRUNCATE public.witness")
})
afterAll(()=>db.close())

async function actions(){
  await db.exec('RESET ROLE')
  return (await db.query<{action:string}>('SELECT action FROM public.witness ORDER BY action')).rows.map(r=>r.action)
}
async function call(kind:keyof typeof rpc,actor=user,role='service_role'){
  await db.exec('SET ROLE '+role)
  return (await db.query<{receipt:unknown}>(`SELECT public.${rpc[kind]}(
    p_actor_user_id=>$1,p_preview_id=>$2,p_recomputed_plan=>$3,p_records=>$4,p_binding=>$5) AS receipt`,
    [actor,preview,plan,records,binding])).rows[0].receipt
}

for (const kind of ['confirm','commit'] as const) {
  it.each(['anon','authenticated'])('denies %s direct access to '+kind,async role=>{
    await expect(call(kind,user,role)).rejects.toThrow('permission denied for function')
    expect(await actions()).toEqual([])
  })
  it('requires a current superadmin at '+kind,async()=>{
    await expect(call(kind,preview)).rejects.toThrow('fixture_admin_required')
    expect(await actions()).toEqual([])
  })
}
it.each(['revoked','unknown'])('fails closed on %s platform access',async mode=>{
  await db.query('UPDATE public.scenario SET mode=$1',[mode])
  await expect(call('confirm')).rejects.toThrow('ediel_registry_commit_scope_required')
  expect(await actions()).toEqual([])
})
it.each(['legacy','old_format','wrong_preview','wrong_binding','published','no_status','no_decision','null_decision'])(
  'rejects %s and rolls back the private decision', async mode=>{
    await db.query('UPDATE public.scenario SET mode=$1',[mode])
    await expect(call('confirm')).rejects.toThrow('ediel_registry_review_receipt_mismatch')
    expect(await actions()).toEqual([])
  })
it('exposes only the exact receipt and keeps confirmation separate from application',async()=>{
  expect(await actions()).toEqual([])
  await expect(call('commit')).rejects.toThrow('fixture_confirmation_required')
  expect(await actions()).toEqual([])
  const receipt={decisionId:decision,previewId:preview,bindingSha256:binding,published:false}
  expect(await call('confirm')).toEqual(receipt)
  expect(await call('confirm')).toEqual(receipt)
  expect(await actions()).toEqual(['confirm'])
  expect(await call('commit')).toEqual({decisionId:decision,bindingSha256:binding,published:true})
  expect(await actions()).toEqual(['commit','confirm'])
})
