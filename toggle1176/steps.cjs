const fs=require('node:fs'),appDir='app/admin/ediel/routes/'
const source=name=>git('show',t+':'+name).toString()
const actions=source(appDir+'actions.ts')
const page=proposed?fs.readFileSync('page.tsx','utf8'):source(appDir+'legacy/page.tsx')
const schema=cp.execFileSync('git',['--no-lazy-fetch','-C','../save1048','show',t+':supabase/schema.sql'],{maxBuffer:64*1024*1024}).toString()
assert(schema.includes('COALESCE(rp.receiver_certificate_id, rp.certificate_id) AS certificate_id,'))
const id=uid(82),actor=uid(87),cert=uid(90),mailbox='trial@example.invalid'
const senderId=uid(10)
const http=load('@/lib/ediel/config')
let selected,profile,route,patch,role,authorized,queryerror,logged,filters
const fake={
 auth:{getUser:async()=>({data:{user:actor?{id:actor}:null}})},
 from(tab){
  if(tab==='communication_routes')return store.from(tab)
  assert.equal(tab,'ediel_route_profiles')
  const s={
   update(obj){assert.equal(patch,null);patch=structuredClone(obj);return s},
   eq(k,v){assert(!(k in filters));filters[k]=v;return s},
   select(){return s},
   single(){return {data:queryerror===false?null:{id},error:queryerror}},
   then(ok){ok({error:queryerror})}
  }
  return s
 }
}
const deps={
 'next/cache':{revalidatePath:()=>{}},
 '@/lib/admin/guards':{requirePlatformAdminActionAccess:async()=>{if(!authorized)throw Error('admin refused')}},
 '@/lib/supabase/server':{createSupabaseServerClient:async()=>fake},
 '@/lib/tenant/scope':{requireOperationalCompanyId:async u=>{assert.equal(u,actor);return selected}},
 '@/lib/tenant/governance':{requireCompanyOperationalForWrites:async c=>{assert.equal(c,selected);if(!role)throw Error('scope refused')}},
 '@/lib/ediel/db':{getEdielRouteProfileByCommunicationRouteId:async (c,o)=>{assert.equal(c,route.id);assert.equal(o.companyId,profile.company_id);return structuredClone(profile)}},
 '@/lib/cis/db':{},
 '@/lib/ediel/core/actorRegistry':{resolveCanonicalActorContext:async()=>({legalActorEdielId:'88881',senderEdielId:'88881',senderSubAddress:null,mailbox})},
 '@/lib/ediel/testing/retestInvalidation':{invalidateEdielAgtReadiness:async inp=>{assert.equal(inp.companyId,company);assert.equal(inp.sourceType,'route_change');logged++}}
}
function transpile(src,name){
 const {outputText,diagnostics}=ts.transpileModule(src,{fileName:name,reportDiagnostics:true,compilerOptions:{esModuleInterop:true,target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.React,jsxFactory:'jsx'}})
 assert.deepEqual(diagnostics,[])
 const out={}
 new Function('exports','require',outputText)(out,n=>deps[n]??load(n))
 return out
}
const actionSource=proposed?fs.readFileSync('candidate.ts','utf8'):actions
const act=transpile(actionSource,'actions.ts').saveEdielRouteProfileAction
const f=page.indexOf('<form\n action={saveEdielRouteProfileAction}')
assert(f>0)
const form=page.slice(f,page.indexOf('</form>',f)+7)
assert.match(form,/action=\{saveEdielRouteProfileAction\}/)
const render=transpile(`
export default function jsxForm(runtime,route,saveEdielRouteProfileAction){
 const jsx=(tag,props,...children)=>({tag,props:props??{},children})
 const isPlatformAdmin=true,companyScope={companyId:route.company_id},protection=null
 const textInputClassName=()=>'',selectClassName=()=>''
 return (${form})
}`,'page.tsx').default
async function instance(sub=null){
 selected=company;role=true;authorized=true;queryerror=null;logged=0;patch=null;filters={}
 const metadata={platform_actor_route_id:uid(92),sender_settings_id:senderId,platform_market_actor_id:uid(91),sourceSha256:'c'.repeat(64),message_code:'Z03',environment:'production',materialized_from:'platform_actor_routes'}
 route={id:uid(85),company_id:company,grid_owner_id:owner.id,route_group:'grid_owner',market_party_role:'grid_owner',route_type:'ediel_partner',route_scope:'supplier_switch',target_system:'production_ediel',endpoint:addr,target_email:addr,environment_type:'production',is_active:true,auth_config:metadata,counterparty_ediel_id:owner.ediel_id}
 profile={id,company_id:company,communication_route_id:route.id,metadata,actor_setting_id:senderId,route_version:7,
  environment:'production',environment_type:'production',message_family:'PRODAT',message_code:'Z03',business_code:null,default_test_flag:0,default_timezone:1,
  receiver_source:'fixed_counterparty',sender_name:null,receiver_name:'Påhittat elnät',own_ediel_id:'88881',sender_ediel_id:'88881',sender_sub_address:null,sender_subaddress:null,own_subaddress:null,
  receiver_ediel_id:owner.ediel_id,receiver_email:addr,smtp_to:addr,receiver_sub_address:sub,receiver_subaddress:sub,receiver_message_subaddress:null,subaddress_required:false,
  mailbox,mailbox_id:null,application_reference:'23-DDQ-PRODAT',default_message_version:null,ack_mode:'contrl_and_aperak',ack_policy:'contrl_and_aperak',message_standard:'edifact',payload_format:'edifact',
  encryption_mode:'smime',signing_mode:'none',tls_required:true,transport_security_mode:'required_encrypted',transport_type:'smtp',
  certificate_id:null,receiver_certificate_id:cert,certificate_required:true,security_policy_status:'approved',
  is_enabled:true,is_active:true,is_test_route:false,is_production_ready:true,production_mode:'live',allow_unencrypted_production:false}
 const view=schema.split('CREATE VIEW public.ediel_route_runtime_v WITH (security_invoker=\'true\') AS')[1].split('   FROM (public.ediel_route_profiles')[0]
 const data={}
 for (const [_,key,out] of view.matchAll(/^ *(?:SELECT )?rp\.(\w+)(?: AS (\w+))?[,]?$/gm))data[out||key]=profile[key]??null
 Object.assign(data,{certificate_id:profile.receiver_certificate_id??profile.certificate_id,route_scope:route.route_scope,communication_route_active:true,grid_owner_id:owner.id,target_email:addr})
 rows={communication_routes:[route],ediel_route_profiles:[profile],ediel_route_runtime_v:[data]}
 const viewArgs=proposed ? {companyId:company,forRouteEdit:true} : {companyId:company}
 const runtime=await http.getEdielRouteRuntimeByCommunicationRouteId(route.id,viewArgs)
 assert.equal((await http.getEdielRouteRuntimeByCommunicationRouteId(route.id,{companyId:company})).managedDisableRef,undefined)
 if(proposed)assert.equal(runtime.managedDisableRef,[company,route.id,profile.id,profile.route_version].join(':'))
 assert.equal(runtime.certificate_id,cert)
 assert.equal(runtime.receiver_certificate_id,cert)
 const controls=render(runtime,route,act)
 assert.equal(controls.props.action,act)
 const fd=new FormData()
 function push(node){
  if(!node?.props)return
  const p=node.props
  if(p.name&&['select','input'].includes(node.tag)){
   if(p.type==='checkbox'&&!p.defaultChecked)return
   const value=p.defaultValue??p.value??''
   if(node.tag==='select')assert(node.children.some(x=>x.props.value===String(value)),p.name)
   fd.append(p.name,String(value))
  }
  node.children.forEach(push)
 }
 push(controls)
 assert.equal(fd.get('isEnabled'),'true')
 assert.equal(fd.get('receiverCertificateId'),cert)
 assert.equal(fd.get('certificateId'),cert)
 fd.delete('isEnabled')
 return fd
}
return (async()=>{
 console.log('root',t,'actions',hex('sha256',actionSource),'form',hex('sha256',form))
 for (const sub of [null,'SCH']){
  const fd=await instance(sub)
  const before=structuredClone(profile)
  await act(fd)
  assert.equal(logged,1)
  assert.deepEqual(profile,before)
  assert.equal(filters.id,profile.id);assert.equal(filters.company_id,company);assert.equal(filters.communication_route_id,route.id)
  const changed=Object.fromEntries(Object.keys(patch).filter(k=>!['updated_at','updated_by'].includes(k)&&(profile[k]??null)!==(patch[k]??null)).map(k=>[k,[profile[k]??null,patch[k]??null]]))
  if(!proposed){
   assert.deepEqual(changed.certificate_id,[null,cert])
   assert.deepEqual(changed.security_policy_status,['approved','receiver_certificate_required'])
   assert.deepEqual(changed.is_enabled,[true,false]);assert.equal(patch.receiver_certificate_id,cert)
  }else{
   assert.deepEqual(changed,{is_enabled:[true,false]})
   assert.equal(filters.route_version,profile.route_version)
   assert.equal(filters.is_enabled,true)
   assert.deepEqual(Object.keys(patch).sort(),['is_enabled','updated_at','updated_by'])
   assert.equal(patch.updated_by,actor)
  }
  console.log('PASS',sub??'null',JSON.stringify({changed,receiverCertificateId:[profile.receiver_certificate_id,({...profile,...patch}).receiver_certificate_id],where:Object.keys(filters)}))
 }
 for(const change of [()=>selected=uid(999),()=>role=false,()=>authorized=false]){
  const fd=await instance();change();await assert.rejects(act(fd));assert.equal(patch,null);assert.equal(logged,0)
 }
 if(proposed){
  const cases=[
   ['wrong tab', d=>d.set('managedDisableRef',d.get('managedDisableRef').replace(company,uid(999)))],
   ['missing proof',d=>d.delete('managedDisableRef')],
   ['wrong profile',()=>profile.id=uid(998)],['retired',()=>profile.is_active=false],
   ['stale revision',()=>profile.route_version++],['duplicate click',()=>profile.is_enabled=false],
   ['no registered owner',()=>delete profile.metadata.platform_actor_route_id],
   ['unrelated channel',()=>profile.communication_route_id=uid(999)],
   ['attempt overrides',d=>d.set('allowUnencryptedProduction','true')],
   ['wrong environment',d=>d.set('environment','test')],
   ['wrong message',d=>d.set('messageFamily','AI_LIST')],
   ['reserved receipt',()=>route.route_scope='ediel_ack'],
  ]
  for(const [name,mutate] of cases){
   const fd=await instance();mutate(fd);await assert.rejects(act(fd),name);assert.equal(patch,null,name);assert.equal(logged,0,name)
  }
  for(const res of [false,new Error('conflicting update')]){
   const fd=await instance();queryerror=res;await assert.rejects(act(fd));assert.equal(logged,0)
   assert.deepEqual(Object.keys(patch).sort(),['is_enabled','updated_at','updated_by'])
  }
  console.log('PASS',cases.length,'negative cases held before write, absent receipt and concurrent conflict held without success')
 }
 console.log('PASS other company, no write mandate, no platform-admin refused')
})()
