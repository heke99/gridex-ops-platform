// Only the pinned synthetic fixtures are evaluated. Never load Git objects, DB drivers or production code.
const fs=require('node:fs'),crypto=require('node:crypto'),assert=require('node:assert/strict')
const text=fs.readFileSync('../summary1164/export.cjs','utf8')
assert.equal(crypto.createHash('sha256').update(text).digest('hex'),'d5178bc8fa6f3e69c4a461934b0dce67a0710a9efbbc0736bbd25c480138888c')
const lines=text.split('\n'),take=(a,b)=>lines.slice(a-1,b).join('\n')
const run=new Function('assert','sub',[
 "'use strict'; const store={};",take(12,17),take(84,128),take(136,234),take(333,349),
 'const common={'+take(314,314)+take(316,316)+'};',
 `return (async()=>{
 seed({inputs:[{},{}],strict:true,sub})
 const args={p_company_id:company,p_actor_user_id:actor,p_capability_fingerprint:fingerprint}
 const ts=[]
 for(const [i,role] of roles.entries()){
  const data=(await store.rpc('ediel_verified_grid_owner_routes_v1',args)).data
  const c=data.targets.find(t=>t.role===role&&t.receiver===owner.ediel_id)
  assert(c)
  ts.push(c)
  await store.rpc('ediel_open_verified_grid_owner_route_v1',{...args,p_certificate_id:uid(81),p_candidate:c,
   p_projection:{application:cases[i].reference,scope:i?'metering_access':'customer_masterdata',ack:i?'contrl_and_aperak':'contrl_only',messageCode:i?null:'Z01'}})
 }
 const card=await common.getCompany(company)
 const [mailbox]=await common.readProductionMailboxes()
 return {company,owner,card,mailbox,profiles:rows.ediel_route_profiles,actors:rows.ediel_actor_settings,channels:rows.communication_routes,
 targets:ts,source:routes[uid(90)],viewer:actor,oldCount:state.existing.length}
})()`].join('\n'))
;(async()=>console.log(JSON.stringify(await Promise.all(['SCH',null].map(s=>run(assert,s))))))().catch(e=>{console.error(e);process.exitCode=1})
