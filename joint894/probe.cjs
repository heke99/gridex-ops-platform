'use strict'
const fs=require('node:fs'),assert=require('node:assert/strict')
module.exports=async({exec,db,count,id,triggersInOrder})=>{
 const t='gridex_ediel_transport.attempts',d='gridex_outbound_dispatch.attempts'
 await triggersInOrder(t,['ediel_refuse_test_to_real_party','first_z03_before_transport','gridex_manual_supplier_transport_first_entry','registry_previous_test_recipient'])
 await triggersInOrder(d,['ediel_refuse_test_to_real_party','first_z03_before_dispatch','registry_previous_test_recipient'])
 async function blocked(sql,error,where) {
  await exec('savepoint probe')
  try {
   await assert.rejects(exec(sql),e=>{
     if(!error.test(e.message)||!e.where?.includes(where))throw e
     return true
   })
  }finally{await exec('rollback to probe;release probe')}
 }
 await exec('begin')
 try{
  await exec("insert into communication_routes values("+id(900)+",'test'),("+id(901)+",'production')")
  const msg=(n,env,r,b=100)=>"insert into ediel_messages(id,company_id,environment,message_family,message_code,direction,communication_route_id) values("+
    [id(n),id(b),"'"+env+"'","'PRODAT'","'Z03'","'outbound'",id(r)].join(',')+");"
  await exec(msg(801,'test',900)+msg(802,'test',901)+msg(803,'production',901)+msg(804,'production',901,200))
  const attempt=(tbl,n,address,env='test',b=100)=>'insert into '+tbl+'(id,company_id,message_id,environment,binding) values('+
   [id(910),id(b),id(n),"'"+env+"'","jsonb_build_object('to','"+address+"@example.invalid')"].join(',')+')'
  const entered=tbl=>tbl===t?'update '+t+' set entered_at=now() where id='+id(910):
    "insert into gridex_outbound_dispatch.events values('provider_call_entered',"+[id(910),id(801),id(100),"'test'"].join(',')+')'
  const activate=name=>"insert into platform_actor_routes values('production','active',true,'"+name+"@example.invalid')"
  await exec(activate('current'))
  await exec(fs.readFileSync('history.sql','utf8'))
  for(const tbl of [t,d]){
   await blocked(attempt(tbl,801,'current'),/ediel_production_recipient_in_test/,'refuse_test_to_real_party_v1')
   for(const name of ['old','LEGACY'])await blocked(attempt(tbl,801,name),/ediel_production_recipient_in_test/,'refuse_previous_test_recipient_v1')
   await blocked(attempt(tbl,802,'safe'),/z03_environment_mismatch/,'before_transport_v1')
   await blocked(attempt(tbl,801,'safe','test',200),/z03_environment_mismatch/,'before_transport_v1')
   for(const [n,b] of [[803,100],[804,200]])await blocked(attempt(tbl,n,'safe','production',b),/first_z03_owner_consent_required/,'before_transport_v1')
   assert.equal(await count(tbl),0)
   await exec('savepoint stage')
   await exec(attempt(tbl,801,'future'))
   assert.equal(await count(tbl),1)
   await exec(activate('future'))
   await blocked(entered(tbl),/ediel_production_recipient_in_test/,'refuse_previous_test_recipient_v1')
   assert.equal(await count(t+' where entered_at is not null'),0)
   assert.equal(await count('gridex_outbound_dispatch.events'),0)
   await exec('rollback to stage;release stage')
   console.log(tbl,'8 guarded denials verified by SQL function name, activation before entry rechecked')
  }
 }finally{await exec('rollback')}
}
