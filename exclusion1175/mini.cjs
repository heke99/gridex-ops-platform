const {PGlite}=require('../action879/node_modules/@electric-sql/pglite')
const {btree_gist}=require('../action879/node_modules/@electric-sql/pglite/dist/contrib/btree_gist.cjs')
const fs=require('node:fs'),assert=require('node:assert/strict')
const text=f=>fs.readFileSync(f,'utf8')
;(async()=>{
 const pg=new PGlite({extensions:{btree_gist}})
 try{
 await pg.exec(text('../switch1171/fixture.sql'))
 await pg.exec(`
 create extension btree_gist;
 create schema gridex_ediel_rules;
 create function gridex_ediel_rules.current_edition()returns jsonb as $$
 select '{"regler":{"PRODAT-MOTT-311-KOD":{"perioder":[{"params":{"tillatna":["23-DDQ-PRODAT","23-DGI-PRODAT"]}},{"params":{"tillatna":["23-DDQ-PRODAT","23-DGI-PRODAT"]}}]}}}'::jsonb
 $$ language sql;
 create unique index ediel_route_profiles_platform_actor_route_uidx on ediel_route_profiles(id);
 `)
 await pg.exec(text('base.sql').split('-- Ett godkänt intyg')[0]+text('scope.sql').split('route_ddl$,').pop().replace(/^/,'$route_ddl$,'))
 const read=async()=> (await pg.query('select * from ediel_route_profiles order by id')).rows
 const before=await read()
 const first=before[0], second=before[1]
 const {siblingZ01,siblingDGI}=JSON.parse(text('../switch1171/mini-candidate.json'))
 const extra={...first,id:'11750000-0000-4000-8000-000000000033',message_code:'Z03',ack_mode:'contrl_and_aperak',ack_policy:'contrl_and_aperak',metadata:{...first.metadata,environment:'production',message_code:'Z03',siblingZ01,siblingDGI}}
 const add=async(row)=>pg.query('insert into ediel_route_profiles select (jsonb_populate_record(null::ediel_route_profiles,$1)).*',[JSON.stringify(row)])
 let denied=0
 const collision=async(row,why)=>{
   await pg.exec('savepoint conflict')
   await assert.rejects(add(row),e=>e.code==='23P01'&&e.constraint==='ediel_route_profiles_platform_actor_role_excl',why)
   await pg.exec('rollback to conflict;release conflict')
   denied++
 }
 await collision(extra,'prior index')
 await pg.exec(text('scope.sql'))
 assert.deepEqual(await read(),before)
 await add(extra)
 console.log('PASS existing Z01 and DGI unchanged, old index refused, new slot accepted')
 for(const code of ['Z01','Z03','Z13','Z18',null]){
  await collision({...first,message_code:code},'DDQ duplicate')
  await collision({...second,message_code:code},'DGI duplicate')
 }
 await collision(extra,'duplicate Z03')
 for(const update of ["production_mode='disabled',is_active=false,is_enabled=false,is_production_ready=false","receiver_certificate_id=NULL, security_policy_status='not_approved'","metadata=metadata||'{\"quarantineReason\":\"revocation\"}'"]){
  await pg.exec('update ediel_route_profiles set '+update)
  await collision(extra,'after '+update)
 }
 console.log('PASS disable/revoke, hold, all retained')
 await pg.exec("delete from ediel_route_profiles where message_code='Z03'")
 for(const key of ['sender_settings_id','platform_market_actor_id','sourceSha256','message_code','materialized_from','environment','siblingZ01','siblingDGI']){
  await collision({...extra,metadata:{...extra.metadata,[key]:null}},key)
  const metadata={...extra.metadata}
  delete metadata[key]
  await collision({...extra,metadata},key)
 }
 for(const key of ['siblingZ01','siblingDGI'])for(const field of ['version','profile','channel','mapping','unknown']){
  for(const val of [null,undefined,'bad',0]){
    if(field==='unknown'&&val===undefined)continue
    await collision({...extra,metadata:{...extra.metadata,[key]:{...extra.metadata[key],[field]:val}}},key+'/'+field)
  }
 }
 for(const fields of [{application_reference:null},{ack_mode:'contrl_only'},{ack_policy:'contrl_only'},{actor_setting_id:null},{message_code:null},{application_reference:'23-DGI-PRODAT'}]) await collision({...extra,...fields},JSON.stringify(fields))
 console.log('PASS expected SQLSTATE 23P01',denied)
 await pg.exec('rollback')
 }finally{await pg.close()}
})().catch(e=>{console.error(e.message,e.position,e.internalPosition,e.where?.split('\n').at(-1));process.exitCode=1})
