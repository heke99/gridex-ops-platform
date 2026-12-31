const {PGlite}=require('../action879/node_modules/@electric-sql/pglite')
const fs=require('node:fs'),assert=require('node:assert/strict')
const text=f=>fs.readFileSync(f,'utf8')
;(async()=>{
 const pg=new PGlite()
 const read=async()=> (await pg.query("select v from gridex_ediel_readiness.verified_grid_owner_targets_v1(null,null,'fixture',null) v")).rows.map(r=>r.v)
 try{
 await pg.exec(text('fixture.sql'))
 await pg.exec(text('base.sql'))
 assert.deepEqual(await read(),[])
 await pg.exec(text('v2.sql'))
 const hit=await read()
 assert.equal(hit.length,1)
 const v=hit[0]
 assert.equal(v.code,'Z03')
 assert.equal(v.role,'supplier')
 assert.equal(v.prepared,null)
 assert.equal(v.materialized,false)
 assert.equal(v.version,null)
 assert.equal(v.siblingDGI.version,2)
 assert.equal(v.siblingZ01.version,2)
 console.log('PASS baseline 0 and prototype 1, new supplier Z03 with existing Z01 and DGI')
 const ids=['11','12','13','21','22','23'].map(d=>'11710000-0000-4000-8000-0000000000'+d)
 for(const [which,start] of [['siblingZ01',0],['siblingDGI',3]]){
  assert.deepEqual(v[which],{profile:ids[start],channel:ids[start+1],mapping:ids[start+2],version:2})
 }
 const branch=async(sql,op)=>{
  await pg.exec('SAVEPOINT t;'+sql+';')
  try {await op()} finally {await pg.exec('rollback to t; release t;')}
 }
 let blocks=0
 const bad=async(sql)=>branch(sql,async()=>{assert.deepEqual(await read(),[],sql);blocks++})
 const profiles='ediel_route_profiles',channel='communication_routes',map='company_market_party_routes'
 for(const [i,t] of [profiles,channel,map,profiles,channel,map].entries()){
  const id=ids[i]
  await bad("insert into "+t+" select (jsonb_populate_record(null::"+t+",to_jsonb(a)||jsonb_build_object('id',gen_random_uuid()))).* from "+t+" a where a.id='"+id+"'")
  await bad("update "+t+" set "+(t===map?'active':'is_active')+"=false where id='"+id+"'")
  await bad("update "+t+" set company_id=gen_random_uuid() where id='"+id+"'")
  const meta=t===channel?'auth_config':'metadata'
  await bad("update "+t+" set "+meta+"="+meta+"||'{\"sourceSha256\":\"stale\"}' where id='"+id+"'")
  await bad("update "+t+" set "+meta+"="+meta+"||'{\"sender_settings_id\":\"wrong\"}' where id='"+id+"'")
 }
 for(const id of [ids[0],ids[3]]){
  for(const clause of [
   "receiver_subaddress='SCH'","receiver_source='selected_metering_point_grid_owner'","own_subaddress='wrong'",
   "smtp_to='wrong@switch.invalid'","production_mode='disabled'","receiver_certificate_id=gen_random_uuid()",
   "route_version=3","tls_required=false","encryption_mode='none'","is_test_route=true","security_policy_status='not_approved'",
   "ack_mode='none',ack_policy='none'","certificate_required=false","mailbox='other@switch.invalid'","allow_unencrypted_production=true"
  ])await bad("update "+profiles+" set "+clause+" where id='"+id+"'")
  await bad("delete from audit_logs where entity_id='"+id+"'")
 }
 for(const sql of [
  "update ediel_production_state set state='disabled'",
  "update ediel_production_state set first_live_send_approved_at=null",
  "insert into ediel_send_locks select id,'production',true from companies",
  "update opts set body=jsonb_set(body,'{capabilities,0,codes}','[\"Z01\"]')",
  "update opts set body=jsonb_set(body,'{capabilities,1,codes}','[\"Z18\"]')",
  "update opts set body=jsonb_set(body,'{capabilities,1,routes}','[]')",
  "update opts set body=jsonb_set(body,'{capabilities,1,ready}','false')",
  "update opts set body=jsonb_set(body,'{capabilities,1,actorTestApproved}','false')",
  "update opts set body=jsonb_set(body,'{ownChanges}','[1]')",
  "update ediel_actor_settings set production_send_lock_enabled=true,first_production_send_approved=false where actor_role='esco'",
  "update platform_actor_routes set metadata='{\"message_code\":\"Z01\"}'",
  "update platform_actor_routes set registry_market='GAS'",
  "update platform_actor_routes set auto_send_allowed=false",
  "update platform_actor_routes set application_reference='23-DDQ-PRODAT'",
  "update route_dummy set application_reference='23-DGI-PRODAT'".replace('route_dummy','platform_actor_routes'),
  "update gridex_registry_import.route_market_current set source_sha256='wrong'",
  "insert into communication_routes(id,company_id,route_scope,auth_config,environment_type,is_active) select gen_random_uuid(),company_id,'supplier_switch',auth_config,'test',false from communication_routes limit 1",
  "insert into company_market_party_routes(id,company_id,environment,message_family,market_party_id,platform_actor_route_id,route_profile_id,active) select gen_random_uuid(),company_id,environment,message_family,gen_random_uuid(),platform_actor_route_id,gen_random_uuid(),false from company_market_party_routes limit 1"
 ]) await bad(sql)
 for(const [i,t] of [profiles,channel,map,profiles,channel,map].entries()){
  const id=ids[i],meta=t===channel?'auth_config':'metadata'
  for(const field of ['sourceSha256','platform_actor_route_id','platform_market_actor_id','sender_settings_id'])
    await bad("update "+t+" set "+meta+"="+meta+"-'"+field+"' where id='"+id+"'")
 }
 for(const field of ['ownerSubaddress','owner_subaddress','messageFamily','message_family','messageType','message_type','businessCode','business_code'])
   await bad("update ediel_certificates set metadata=jsonb_build_object('"+field+"','Z03')")
 for(const field of ['owner_subaddress','owner_ediel_id','message_family','message_type'])
   await bad("update ediel_certificates set "+field+"='Z03'")
 const legacy=text('legacy.sql')
 await branch(legacy,async()=>assert.deepEqual(await read(),[v]))
 for (const sql of [
  "delete from ediel_route_history",
  "delete from audit_logs where action='verified_grid_owner_route_prepared'",
  "delete from audit_logs where action='verified_grid_owner_route_opened'",
  "update ediel_route_history set route_version=route_version-1",
  "update ediel_route_history set snapshot=snapshot-'metadata'",
  "update ediel_route_history set snapshot=jsonb_set(snapshot,'{metadata,verifiedGridOwnerProof,sourceSha256}','\"old\"')",
  "update communication_routes set auth_config=auth_config||'{\"extra\":1}' where route_scope='customer_masterdata'",
  "update company_market_party_routes set metadata=metadata||'{\"extra\":1}' where message_code='Z01'",
  "update company_market_party_routes set metadata=metadata-'sourceSha256' where message_code='Z13'",
  "update audit_logs set metadata=metadata-'relatedEvidence' where action='verified_grid_owner_route_prepared'",
  "update ediel_route_profiles set metadata=metadata||'{\"extra\":1}' where message_code='Z01'"
 ]) await bad(legacy+';'+sql)
 console.log('PASS older prepared Z01 with historical proof and paired audit digests')
 fs.writeFileSync('mini-candidate.json',JSON.stringify(v))
 console.log('PASS held',blocks,'synthetic cases')
 const sch="update platform_actor_routes set subaddress='SCH';update ediel_route_profiles set receiver_subaddress='SCH',receiver_sub_address='SCH',counterparty_subaddress='SCH'"
 const generic="update communication_routes set supported_message_codes='[]',auth_config=auth_config-'message_code' where route_scope='metering_access'; update ediel_route_profiles set message_code=null,metadata=metadata-'message_code' where message_code='Z13';update company_market_party_routes set message_code=null,metadata=metadata-'message_code' where message_code='Z13'"
 for(const sql of [sch,generic,sch+';'+generic])await branch(sql,async()=>{
  assert.deepEqual(await read(),[{...v,subaddress:sql.includes('SCH')?'SCH':null}])
 })
 const drop=id=>"delete from company_market_party_routes where route_profile_id='"+id+"';delete from communication_routes where id in(select communication_route_id from ediel_route_profiles where id='"+id+"'); delete from ediel_route_profiles where id='"+id+"'"
 for(const sql of [drop(ids[0]),drop(ids[3]),drop(ids[0])+';'+drop(ids[3])]) await branch(sql,async()=>{
  const changed=await read()
  await pg.exec(text('base.sql').replace('CREATE FUNCTION','CREATE OR REPLACE FUNCTION'))
  const original=await read()
  assert.deepEqual(original,changed)
  assert.ok(original.length)
 })
 console.log('PASS SCH + generic DGI + both, three existing one/no-role paths unchanged')
 await pg.exec('rollback')
 }finally{await pg.close()}
})().catch(e=>{console.error(e.message,e.position,e.internalPosition,e.where?.split('\n').at(-1));process.exitCode=1})
