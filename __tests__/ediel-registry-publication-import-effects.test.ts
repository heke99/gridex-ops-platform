import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'

const db=new PGlite()
const sql=readFileSync('supabase/migrations/20270120679256_registry_import_effects.sql','utf8')
const check=sql.slice(sql.indexOf('CREATE FUNCTION'),sql.indexOf('CREATE FUNCTION gridex_registry_import.simulate_registry_write_v2'))
const entry={edielId:'70101',role:'grid_owner',status:'candidate'}
const prodat={edielId:'70101',family:'PRODAT',routeSha256:'c'.repeat(64),status:'candidate'}
const utilts={...prodat,family:'UTILTS',routeSha256:'b'.repeat(64)}
const item={reason:null,families:['PRODAT','UTILTS'],after:[{routes:[utilts.routeSha256,prodat.routeSha256]}]}
const plan={entries:[entry],routes:[prodat,utilts]}
const changes={owners:{'70101':item}}
const validate=(actual:unknown,reviewed:unknown,state:unknown={})=>db.query(
  'SELECT gridex_registry_import.require_owner_routes_v1($1,$2,$3)',[JSON.stringify(actual),JSON.stringify(reviewed),JSON.stringify(state)])
beforeAll(async()=>{
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA gridex_registry_import;
    CREATE TABLE platform_actor_routes(id uuid PRIMARY KEY, actor_id uuid, registry_market text, environment text,
      message_family text, status text, is_verified boolean, auto_send_allowed boolean,
      communication_address text, party_id_qualifier text);
    ${check}`)
},30000)
afterAll(()=>db.close())

it('accepts both families only for the exact owner and both reviewed addresses',async()=>{
  await validate(changes,plan)
  await validate(changes,{...plan,routes:[utilts,prodat]})
})
it('keeps a held owner visible without treating their old route as a candidate',async()=>{
  await validate({owners:{'70101':{reason:'certificate',families:[],after:[]}}},plan)
})
it('rejects missing, extra, repeated and wrong legal owners',async()=>{
  for (const entries of [[],[entry,entry],[{...entry,edielId:'70102'}],[entry,{...entry,edielId:'70102'}],
    [{...entry,status:'held'}],[{...entry,role:'electricity_supplier'}]]) {
    await expect(validate(changes,{...plan,entries})).rejects.toThrow('owner_routes_not_reviewed')
  }
})
it('rejects an old route, a missing one, a different family or an altered wire address',async()=>{
  for (const routes of [[prodat],[prodat,prodat],[prodat,{...utilts,status:'held'}],
    [prodat,{...utilts,edielId:'70102'}],[prodat,{...utilts,routeSha256:'d'.repeat(64)}],
    [prodat,{...utilts,family:'PRODAT'}]]) {
    await expect(validate(changes,{...plan,routes})).rejects.toThrow('owner_routes_not_reviewed')
  }
})
it('requires a rollback covering both import and verification before returning the comparison',()=>{
  const stages=['lock_import_graph_v1()','LOCK TABLE public.grid_owners','before_owners:=',
    'receipt:=public.ediel_apply_actor_registry_v1','PERFORM gridex_registry_import.keep_owner_stops_v1','outcomes:=gridex_registry_import.verify_owner_outcomes_v1',
    'changes:=gridex_registry_import.owner_effects_v1','PERFORM gridex_registry_import.require_owner_routes_v1',
    'effects:=gridex_registry_import.electricity_effects_v1','finished:=true',"RAISE EXCEPTION USING ERRCODE='GX051'",
    "EXCEPTION WHEN SQLSTATE 'GX051'","IF NOT finished THEN RAISE",'before_owners IS DISTINCT FROM',
    "l.action='imported_grid_owners_verified'",'RETURN effects;']
  let position=-1
  for (const stage of stages) {
    const next=sql.indexOf(stage)
    expect(next,stage).toBeGreaterThan(position)
    position=next
  }
  expect(sql).not.toMatch(/GRANT\s+EXECUTE|SECURITY\s+DEFINER|install_electricity_source_v1|ediel_approve_registry_preview_v1/i)
  expect(sql).toContain('ediel_registry_simulation_granted_send')
})

it('keeps only the exact manually disabled family closed without blocking the other',async()=>{
  const partial={owners:{'70101':{...item,families:['UTILTS'],after:[{routes:[utilts.routeSha256]}]}}}
  const stopped={family:'PRODAT',market:'EL',environment:'production',status:'blocked',autoSend:false,wire:prodat.routeSha256}
  const state=(...routes:unknown[])=>({actors:{'70101':{routes}}})
  await validate(partial,plan,state(stopped))
  await validate(partial,plan,state({...stopped,status:'inactive'}))
  for (const mismatch of [{autoSend:true},{status:'active'},{wire:'f'.repeat(64)},{environment:'test'},{market:'GAS'}]) {
    await expect(validate(partial,plan,state({...stopped,...mismatch}))).rejects.toThrow('owner_routes_not_reviewed')
  }
  await expect(validate(partial,plan,state(stopped,stopped))).rejects.toThrow('owner_routes_not_reviewed')
  await expect(validate(partial,plan,state())).rejects.toThrow('owner_routes_not_reviewed')
})

it.each([['blocked','EL'],['inactive','EL'],['blocked',null]])(
  'keeps %s in %s after changed qualifier or address without disabling UTILTS',async(status,market)=>{
  const actor='00000000-0000-4000-8000-000000000001'
  const other='00000000-0000-4000-8000-000000000002'
  const ids=[1,2,3,4].map(n=>'00000000-0000-4000-8000-00000000001'+n)
  const prior=[{id:ids[0],actor_id:actor,family:'PRODAT',status,market},
    {id:ids[1],actor_id:actor,family:'UTILTS',status:'active'}]
  await db.exec('TRUNCATE platform_actor_routes')
  await db.query(`INSERT INTO platform_actor_routes VALUES
    ($1,$5,'EL','production','PRODAT','needs_review',false,false,'old@example.invalid','changed'),
    ($2,$5,'EL','production','UTILTS','active',true,true,'meter@example.invalid','same'),
    ($3,$5,'EL','production','PRODAT','needs_review',false,false,'new@example.invalid','changed'),
    ($4,$6,'EL','production','PRODAT','needs_review',false,false,'other@example.invalid','same')`,[...ids,actor,other])
  if (market===null) await db.query("UPDATE platform_actor_routes SET registry_market=NULL,status=$2 WHERE id=$1",[ids[0],status])
  await db.query('SELECT gridex_registry_import.keep_owner_stops_v1($1,$2)',[JSON.stringify(prior),JSON.stringify(ids)])
  const result=await db.query('SELECT status,auto_send_allowed FROM platform_actor_routes ORDER BY id')
  expect(result.rows).toEqual([status,'active','blocked','needs_review'].map((value,index)=>({
    status:value,auto_send_allowed:index===1,
  })))
})
