'use strict'
const fs=require('node:fs')
const code=fs.readFileSync('route.cjs','utf8')
require('node:assert/strict').equal(require('node:crypto').createHash('sha256').update(code).digest('hex'),'73a34a2dc52456bb6b4aa3cec58b561d26bbab5698a68241fe352b1a37789322')
const init=code.slice(0,code.indexOf('check().catch('))
new Function('require',init+'\n('+extend.toString()+')().catch(()=>{console.error("STOP without private data");process.exitCode=1})')(require)

async function extend(){
 const {requireRegistryDispatchSource}=load('@/lib/actor-registry/registryMarketSource')
 for(const [i,c] of cases.entries()){
   fixture('SCH')
   const route=rows.communication_routes[i]
   route.is_active=false
   rows.communication_routes.push({...route,id:uid(150),is_active:true,grid_owner_id:null,target_email:'template@example.invalid'})
   const preview=await resolve(i)
   assert.equal(preview.route.grid_owner_id,null)
   await assert.rejects(assertFreshBusinessRegistryRouteSource(preview,'PRODAT'),/ediel_registry_owned_route_profile_required/)
   pass(c.code,'disabled owner + generic template without profile held at source check')
   fixture(null)
   const profile=rows.ediel_route_profiles[i]
   profile.is_active=false
   await assert.rejects(read(i,true),/ediel_route_profile_inactive/)
   pass(c.code,'explicit inactive profile')
   fixture(null)
   const db=store.rpc
   store.rpc=async name=>{assert.equal(name,'ediel_registry_dispatch_source_v1');return {data:null,error:null}}
   try{
    const unbound=await read(i)
    assert.equal(unbound.route.id,uid(20+i))
    await assert.rejects(requireRegistryDispatchSource({companyId:company,communicationRouteId:unbound.route.id,routeProfileId:unbound.routeRuntime.route_profile_id,
        environment:'production',messageFamily:'PRODAT',applicationReference:unbound.applicationReference}),/ediel_registry_current_el_dispatch_source_required/)
    console.log('LIMIT',c.code,'legacy null map is not held by optional TS check; mandatory requireRegistryDispatchSource rejects')
   } finally {store.rpc=db}
   fixture(null)
   rows.ediel_route_runtime_v[i].is_enabled=false
   const previewDisabled=await read(i)
   assert.equal(previewDisabled.routeRuntime.is_enabled,false)
   console.log('LIMIT',c.code,'runtime flag alone is not tested by these two helpers. Final SQL gate is out of scope.')
 }
 if(!process.argv[2])return
 const b=require('node:fs').readFileSync(process.argv[2])
 assert.equal(hex('sha256',b),'f70b10c89b736469d5f77a030949d19577111d06dbc55ad5e0695e8e46ee63d5')
 const targets=JSON.parse(b.toString())
 assert.equal(targets.length,167)
 assert.equal(new Set(targets.map(x=>x.id)).size,167)
 let blank=0,withSub=0,valid=0,blocked=0
 for(const target of targets){
   assert.match(target.id,/^\d{5}$/)
   assert(!['91100','91999'].includes(target.id))
   assert(target.sub===null||typeof target.sub==='string'&&target.sub.length)
   assert(typeof target.address==='string'&&target.address.includes('@'))
   if(target.sub===null)blank++;else withSub++
   owner.ediel_id=target.id
   for(const [i,c] of cases.entries()){
     fixture(target.sub)
     const cid=uid(20+i)
     rows.communication_routes[i].target_email=target.address
     rows.communication_routes[i].endpoint=target.address
     dispatch[cid].wire.address=target.address
     routes[uid(90)].wire.address=target.address
     const ctx=await read(i)
     assert.equal(ctx.receiverEdielId,target.id)
     assert.equal(ctx.receiverEmail,target.address)
     assert.equal(ctx.receiverSubAddress,target.sub)
     assert.equal(ctx.receiverMessageSubAddress,target.sub)
     assert.equal(ctx.senderSubAddress,null)
     assert.equal(ctx.actor.actorRole,c.role)
     assert.equal(ctx.applicationReference,c.reference)
     assert.equal(ctx.route.grid_owner_id,owner.id)
     assert.equal(ctx.routeRuntime.actor_setting_id,uid(10+i))
     valid++
     rows.communication_routes[i].is_active=false
     await assert.rejects(read(i),/Ingen aktiv communication_route/)
     blocked++
   }
 }
 assert.equal(valid,334)
 assert.equal(blocked,334)
 console.log('SOURCE checked projection only; inactive controls held',{blank,withSub,valid,blocked})
}
