import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'

const db=new PGlite()
const migration=(name:string)=>readFileSync('supabase/migrations/202701206'+name+'.sql','utf8')
const combined=migration('79257_registry_combined_review')
const actor='00000000-0000-4000-8000-000000000022'
const id='00000000-0000-4000-8000-000000000044'
const changes={version:2,actors:[{id:'70101'}],ownerResults:{baseline:'d'.repeat(64),owners:{'70101':{reason:'route'}}}}
beforeAll(async()=>{
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA gridex_registry_import;
    CREATE TABLE public.witness(effects jsonb);
    CREATE FUNCTION gridex_registry_import.require_preview_admin_v1(actor uuid) RETURNS void LANGUAGE plpgsql
      AS $$ BEGIN IF actor IS DISTINCT FROM '${actor}'::uuid THEN RAISE EXCEPTION 'role_required'; END IF; END $$;
    CREATE FUNCTION gridex_registry_import.simulate_registry_write_v1(uuid,uuid,jsonb,jsonb)
      RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'old_function_used'; END $$;
    CREATE FUNCTION gridex_registry_import.simulate_registry_write_v2(uuid,uuid,jsonb,jsonb)
      RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN RETURN $3->'fixture'; END $$;
    CREATE FUNCTION gridex_registry_import.write_preview_v1(uuid,uuid,jsonb,jsonb,jsonb,text,text)
      RETURNS jsonb LANGUAGE plpgsql AS $$
      BEGIN
        IF $6 IS DISTINCT FROM 'preview' OR $7 IS NOT NULL THEN RAISE EXCEPTION 'decision_not_allowed'; END IF;
        INSERT INTO public.witness VALUES($5);
        RETURN jsonb_build_object('previewId',$2,'published',false,'decisionId',NULL,
          'bindingSha256',encode(sha256(convert_to($5::text,'UTF8')),'hex'),
          'recordsSha256',encode(sha256(convert_to($4::text,'UTF8')),'hex'));
      END $$;
    ${migration('79252_registry_write_review')}
    ${combined}
  `)
},30000)
afterAll(()=>db.close())
async function preview(fixture:unknown,user=actor) {
  return (await db.query<{receipt:{bindingSha256:string;effects:unknown}}>(
    "SELECT public.ediel_preview_registry_changes_v1($1,$2,$3,'[]'::jsonb) AS receipt",
    [user,id,JSON.stringify({fixture})])).rows[0].receipt
}
it('binds the private review to both the actors and the owner evidence',async()=>{
  const first=await preview([changes])
  expect(first).toMatchObject({published:false,decisionId:null,previewId:id,effects:[changes]})
  const next=await preview([{...changes,ownerResults:{...changes.ownerResults,baseline:'a'.repeat(64)}}])
  expect(next.bindingSha256).not.toBe(first.bindingSha256)
  expect((await db.query('SELECT effects FROM public.witness LIMIT 1')).rows[0]).toEqual({effects:[changes]})
})
it('refuses old, missing and incomplete outcomes before saving any proposal',async()=>{
  const before=await db.query('SELECT count(*) FROM public.witness')
  for (const invalid of [null,[],changes.actors,[changes,changes],[{...changes,version:1}],
    [{...changes,actors:[]}],[{...changes,ownerResults:null}],
    [{...changes,ownerResults:{...changes.ownerResults,owners:{}}}]]) {
    await expect(preview(invalid)).rejects.toThrow('combined_review_required')
  }
  expect((await db.query('SELECT count(*) FROM public.witness')).rows).toEqual(before.rows)
})
it('retains the platform administrator check and private procedure permissions',async()=>{
  await expect(preview([changes],id)).rejects.toThrow('role_required')
  const rows=await db.query(`SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role')
    AND has_function_privilege(oid,'gridex_registry_import.review_effects_v1(uuid,uuid,jsonb,jsonb,text,text)','EXECUTE')`)
  expect(rows.rows).toEqual([])
  expect(combined).not.toMatch(/GRANT\s+|SECURITY\s+DEFINER|CREATE (OR REPLACE )?FUNCTION public\./i)
})
