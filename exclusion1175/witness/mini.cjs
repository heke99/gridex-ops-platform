const {PGlite}=require('../../action879/node_modules/@electric-sql/pglite')
const {btree_gist}=require('../../action879/node_modules/@electric-sql/pglite/dist/contrib/btree_gist.cjs')
const fs=require('node:fs'),assert=require('node:assert/strict')
const text=f=>fs.readFileSync(f,'utf8')
;(async()=>{
 const pg=new PGlite({extensions:{btree_gist}})
 try{
 await pg.exec(text('../../switch1171/fixture.sql'))
 await pg.exec(`
 create extension btree_gist;
 create schema gridex_ediel_rules;
 create function gridex_ediel_rules.current_edition()returns jsonb as $$
 select '{"regler":{"PRODAT-MOTT-311-KOD":{"perioder":[{"params":{"tillatna":["23-DDQ-PRODAT","23-DGI-PRODAT"]}},{"params":{"tillatna":["23-DDQ-PRODAT","23-DGI-PRODAT"]}}]}}}'::jsonb
 $$ language sql;
 create unique index ediel_route_profiles_platform_actor_route_uidx on ediel_route_profiles(id);
 `)
 await pg.exec(text('../base.sql').split('-- Ett godkänt intyg')[0]+text('../scope.sql').split('route_ddl$,').pop().replace(/^/,'$route_ddl$,'))
 const read=async()=> (await pg.query('select * from ediel_route_profiles order by id')).rows
 const before=await read()
 const first=before[0], second=before[1]
 const {siblingZ01,siblingDGI}=JSON.parse(text('../../switch1171/mini-candidate.json'))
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
 await pg.exec(text('../scope.sql'))
 assert.deepEqual(await read(),before)

 await pg.exec('create role anon;create role authenticated;create role service_role;grant usage on schema gridex_ediel_readiness to authenticated, service_role;grant select,insert,update on ediel_route_profiles to authenticated,service_role')
 await pg.exec(text('guard.sql'))
 const probe=async(sqlstate,op)=>{
  await pg.exec('savepoint failure')
  await assert.rejects(op(),e=>e.code===sqlstate)
  await pg.exec('rollback to failure;release failure')
 }
 const marker=async(row)=>pg.query('insert into gridex_ediel_readiness.split_profile_write_v1 select pg_current_xact_id(),$1::uuid,$2::jsonb',[row.id,JSON.stringify(row)])
 for(const role of ['authenticated','service_role']){
  await pg.exec('set local role '+role)
  await probe('42501',()=>marker(extra))
  await probe('23514',()=>add(extra))
  await collision(first,'Z01')
  await collision(second,'DGI')
  await pg.exec('reset role')
 }
 await pg.exec('savepoint p')
 await marker(extra)
 await probe('23514',()=>add({...extra,metadata:{...extra.metadata,extra:true}}))
 await probe('23514',()=>add({...extra,receiver_ediel_id:'12346'}))
 await probe('23514',()=>add({...extra,communication_route_id:'11750000-0000-4000-8000-000000000022'}))
 await probe('23514',()=>add({...extra,id:'11750000-0000-4000-8000-000000000044'}))
 await add(extra)
 assert.deepEqual((await pg.query('select * from gridex_ediel_readiness.split_profile_write_v1')).rows,[])
 await collision({...extra,id:'11750000-0000-4000-8000-000000000044'},'duplicate Z03 with existing binding')
 await pg.exec('set local role authenticated')
 await pg.exec(`update ediel_route_profiles set production_mode='disabled',is_enabled=false,is_active=false,is_production_ready=false,receiver_certificate_id=null,security_policy_status='not_approved'`)
 await probe('23514',()=>pg.exec(`update ediel_route_profiles set metadata=jsonb_set(metadata,'{siblingZ01,version}','99') where message_code='Z03'`))
 await probe('23514',()=>pg.exec(`update ediel_route_profiles set metadata=jsonb_set(metadata,'{siblingDGI,channel}','"11750000-0000-4000-8000-000000000022"') where message_code='Z03'`))
 await probe('23514',()=>pg.exec(`update ediel_route_profiles set communication_route_id=gen_random_uuid() where message_code='Z03'`))
 await pg.exec('reset role; rollback to p;release p')
 await probe('23514',()=>add(extra))
 assert.deepEqual(await read(),before)
 await pg.exec(text('writer.sql'))
 console.log('PASS restricted ordinary grant, direct POST and UPDATE, consumed witness, no leaked marker, preserved duplicate 23P01',denied,'disabled, revoked, writer syntax')
 await pg.exec('rollback')
 }finally{await pg.close()}
})().catch(e=>{console.error(e.message,e.position,e.internalPosition,e.where?.split('\n').at(-1));process.exitCode=1})
