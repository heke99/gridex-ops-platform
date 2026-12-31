import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'

const db=new PGlite()
const admin='00000000-0000-4000-8000-000000000001'
const preview='00000000-0000-4000-8000-000000000002'
beforeAll(async()=>{
  await db.exec(`
   CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
   CREATE SCHEMA gridex_registry_import;
   CREATE TABLE captured (step text, items jsonb);
   CREATE FUNCTION gridex_registry_import.require_preview_admin_v1(actor uuid) RETURNS void LANGUAGE plpgsql AS $$
     BEGIN IF actor IS DISTINCT FROM '${admin}'::uuid THEN RAISE EXCEPTION 'fixture_denied'; END IF; END $$;
   CREATE FUNCTION gridex_registry_import.simulate_registry_write_v1(uuid,uuid,jsonb,jsonb)
   RETURNS jsonb LANGUAGE plpgsql AS $$
   BEGIN
     INSERT INTO public.captured VALUES('simulated',null);
     RETURN '[{"id":"70101","change":"changed"}]'::jsonb;
   END $$;
   CREATE FUNCTION gridex_registry_import.write_preview_v1(uuid,uuid,jsonb,jsonb,jsonb,text,text)
   RETURNS jsonb LANGUAGE plpgsql AS $$
   BEGIN
     INSERT INTO public.captured VALUES($6,$5);
     RETURN jsonb_build_object('previewId',$2,'published',false,'decisionId',CASE WHEN $6<>'preview' THEN $1 END,
         'bindingSha256',repeat('a',64),'recordsSha256',encode(sha256(convert_to($4::text,'UTF8')),'hex'));
   END $$;
   ${readFileSync('supabase/migrations/20270120679252_registry_write_review.sql','utf8')}
  `)
},30000)
afterAll(()=>db.close())
async function asRole(role:'authenticated'|'anon'|'service_role',query:string,args:string[]) {
  await db.exec('BEGIN; SET LOCAL ROLE '+role)
  try {
    const rows=await db.query<{ receipt: unknown }>(query,args)
    await db.exec('COMMIT')
    return rows
  } catch (error) {
    await db.exec('ROLLBACK')
    throw error
  }
}
const view="SELECT public.ediel_preview_registry_changes_v1($1,$2,'{}','[]') AS receipt"
it('only exposes the calculated preview and never a decision through the server entry point',async()=>{
  const result=await asRole('service_role',view,[admin,preview])
  const effects=[{id:'70101',change:'changed'}]
  expect(result.rows[0].receipt).toMatchObject({previewId:preview,decisionId:null,published:false,effects})
  expect((await db.query('SELECT * FROM captured ORDER BY step')).rows).toEqual([
    {step:'preview',items:effects},{step:'simulated',items:null},
  ])
})
it.each(['authenticated','anon'] as const)('rejects direct preview by %s',async role=>{
  await expect(asRole(role,view,[admin,preview])).rejects.toThrow('permission denied')
})
it('checks administrator identity and keeps confirmation inaccessible to app roles',async()=>{
  await expect(asRole('service_role',view,[preview,preview])).rejects.toThrow('fixture_denied')
  const rows=await db.query(`SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role')
    AND has_function_privilege(rolname,'gridex_registry_import.review_effects_v1(uuid,uuid,jsonb,jsonb,text,text)','execute')`)
  expect(rows.rows).toEqual([])
})
it('checks the returned decision is for the same preview binding',async()=>{
  const call="SELECT gridex_registry_import.review_effects_v1($1,$2,'{}','[]','confirm',$3)"
  await expect(db.query(call,[admin,preview,'bad'])).rejects.toThrow('binding_required')
  await expect(db.query(call,[admin,preview,'f'.repeat(64)])).rejects.toThrow('receipt_mismatch')
})
