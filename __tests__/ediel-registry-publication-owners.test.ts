import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'

const db=new PGlite()
const sql=readFileSync('supabase/migrations/20270120679253_registry_owner_outcomes.sql','utf8')
const user='00000000-0000-4000-8000-000000000022'
const run='00000000-0000-4000-8000-000000000033'
const sha='a'.repeat(64)
const owner={edielId:'70101',market:'EL',roles:['grid_owner']}
const other={edielId:'70102',market:'EL',roles:['electricity_supplier']}
const ok={edielId:owner.edielId,reason:null,families:['PRODAT','UTILTS'],newOwner:true}
const held={edielId:owner.edielId,reason:'certificate',families:[],newOwner:false}

beforeAll(async()=>{
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA gridex_registry_import;
    CREATE TABLE gridex_registry_import.batches(ui_run_id uuid,actor_user_id uuid,source_kind text,
      source_sha256 text,normalized_sha256 text,result jsonb);
    CREATE TABLE public.platform_actor_routes(id uuid PRIMARY KEY,auto_send_allowed boolean);
    CREATE TABLE public.audit_logs(id uuid,company_id uuid,actor_user_id uuid,entity_type text,
      entity_id text,action text,metadata jsonb);
    CREATE TABLE public.fixture(reply jsonb, fault text);
    CREATE FUNCTION gridex_registry_import.require_preview_admin_v1(actor uuid) RETURNS void LANGUAGE plpgsql
      AS $$ BEGIN IF actor IS DISTINCT FROM '${user}'::uuid THEN RAISE EXCEPTION 'admin'; END IF; END $$;
    CREATE FUNCTION public.ediel_verify_imported_grid_owners_v1(actor uuid,run_id uuid,apply boolean,digest text)
      RETURNS jsonb LANGUAGE plpgsql AS $$
    DECLARE f public.fixture%ROWTYPE; receipt uuid;
    BEGIN
      SELECT * INTO STRICT f FROM public.fixture;
      IF apply THEN
        IF digest IS DISTINCT FROM repeat('b',64) OR f.reply->>'eligible'='0' THEN RAISE EXCEPTION 'wrong_apply'; END IF;
        receipt:=gen_random_uuid();
        IF f.fault='rights' THEN INSERT INTO public.platform_actor_routes VALUES(gen_random_uuid(),true); END IF;
        IF f.fault='different' THEN f.reply:=f.reply||'{"items":[]}'::jsonb; END IF;
        IF f.fault<>'audit' THEN
          INSERT INTO public.audit_logs VALUES(receipt,NULL,actor,'platform_actor_import_run',run_id::text,
            'imported_grid_owners_verified',jsonb_build_object('previewDigest',digest));
        END IF;
      ELSIF digest IS NOT NULL THEN RAISE EXCEPTION 'wrong_preview'; END IF;
      RETURN f.reply||jsonb_build_object('applied',apply,'receiptId',receipt);
    END $$;
    ${sql}
  `)
},30000)
afterAll(()=>db.close())

async function check({records=[owner,other],items=[ok],fault='',override={}}:{
  records?:typeof owner[]; items?:Array<typeof ok|typeof held>; fault?:string; override?:Record<string,unknown>
}={}) {
  await db.exec('TRUNCATE public.fixture,gridex_registry_import.batches,public.audit_logs,public.platform_actor_routes')
  await db.query(`INSERT INTO gridex_registry_import.batches VALUES($1,$2,'companies_xml',$3,
    encode(sha256(convert_to($4::jsonb::text,'UTF8')),'hex'),'{"errors":0,"conflicts":0,"reusedExistingRun":false}')`,
    [run,user,sha,JSON.stringify(records)])
  const eligible=items.filter(i=>i.reason===null).length
  await db.query('INSERT INTO public.fixture VALUES($1,$2)',[JSON.stringify({
    uiRunId:run,sourceSha256:sha,previewDigest:'b'.repeat(64),eligible,blocked:items.length-eligible,items,...override,
  }),fault])
  return (await db.query<{items:unknown}>('SELECT gridex_registry_import.verify_owner_outcomes_v1($1,$2,$3,$4) items',
    [user,run,sha,JSON.stringify(records)])).rows[0].items
}

it('keeps only checked outcomes and requires one matching receipt',async()=>{
  expect(await check()).toEqual([ok])
  expect((await db.query('SELECT * FROM public.audit_logs')).rows).toHaveLength(1)
})
it('reports missing certificates without attempting approval',async()=>{
  expect(await check({items:[held]})).toEqual([held])
  expect((await db.query('SELECT * FROM public.audit_logs')).rows).toHaveLength(0)
})
it('sorts mixed results and ignores a supplier without a network role',async()=>{
  const second={...held,edielId:'70103'}
  expect(await check({records:[{...owner,edielId:'70103'},other,owner],items:[second,ok]})).toEqual([ok,second])
})
it.each(['91100','91109','91999','65999','123456'])('stops test participant %s',async edielId=>{
  await expect(check({records:[{...owner,edielId}]})).rejects.toThrow('owner_scope_changed')
})
it('rejects gas and repeated participants',async()=>{
  await expect(check({records:[{...owner,market:'GAS'}]})).rejects.toThrow('owner_scope_changed')
  await expect(check({records:[owner,owner]})).rejects.toThrow('owner_scope_changed')
})
it('rejects a stale source or different import',async()=>{
  for (const override of [{sourceSha256:'c'.repeat(64)},{uiRunId:user},{previewDigest:null}]) {
    await expect(check({override})).rejects.toThrow('owner_preview_invalid')
  }
})
it('rejects incomplete or contradictory results',async()=>{
  for (const items of [[],[ok,ok],[{...ok,edielId:'70102'}],[{...held,newOwner:true}],[{...ok,families:[]}]]) {
    await expect(check({items})).rejects.toThrow('owner_coverage_invalid')
  }
  await expect(check({override:{eligible:0}})).rejects.toThrow('owner_coverage_invalid')
})
it.each(['audit','different','rights'])('rolls back on %s',async fault=>{
  await expect(check({fault})).rejects.toThrow(fault==='rights'?'send_right_changed':'owner_verification_changed')
  expect((await db.query('SELECT * FROM public.platform_actor_routes')).rows).toEqual([])
  expect((await db.query('SELECT * FROM public.audit_logs')).rows).toEqual([])
})
it('gives no application role direct access',async()=>{
  const result=await db.query(`SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role')
    AND has_function_privilege(oid,'gridex_registry_import.verify_owner_outcomes_v1(uuid,uuid,text,jsonb)','EXECUTE')`)
  expect(result.rows).toEqual([])
})
