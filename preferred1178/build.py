from pathlib import Path
src=Path('../route1150/route.cjs').read_text().split('// Equal network')[0]
src=src.replace("const cases=[", "const cases=[\n {code:'Z01',scope:'customer_masterdata',role:'supplier',profileRole:'electricity_supplier',reference:'23-DDQ-PRODAT'},")
src=src.replace("const actor=uid(10+i)","const actor=uid(i===1?10:10+i)").replace("rows.tenant_actor_roles.push","if(i!==1)rows.tenant_actor_roles.push").replace("rows.ediel_actor_settings.push","if(i!==1)rows.ediel_actor_settings.push")
src=src.replace("assert(table in rows,table)", """if(['route_decision_logs','ediel_routing_decisions','customer_operation_tasks'].includes(table))return {insert(){return this},select(){return this},maybeSingle(){return {data:{id:uid(98)}}},then(ok){ok({error:null})},upsert(){return this}}
   assert(table in rows,table)""")
src=src.replace("select(){return this},eq", """select(){return this},or(s){if(!s.includes('company_id.eq.'+company))throw Error(s);data=data.filter(r=>!r.company_id||r.company_id===company);return this},eq""")
src=src.replace("if(q==='server-only')", """if(q==='@/lib/routes/dynamicReceiverResolver')return {resolveDynamicReceiver:async()=>({receiverEdielId:owner.ediel_id,gridOwnerId:owner.id,status:'resolved',receiverSource:'selected_grid_owner',trace:[],warnings:[],issues:[]})}
 if(q==='@/lib/routes/gridOwnerAgreements')return {findActiveGridOwnerAccessAgreement:async()=>{throw Error('unexpected agreement lookup')}}
 if(q==='@/lib/ediel/routeProfileProductionReadiness')return {evaluateRouteProfileProductionReadiness:async input=>{assert.equal(input.applyFixes,false);return {ready:true,blockers:[]}}}
 if(q==='@/lib/ediel/core/versionRegistry')return {resolveCanonicalOutboundVersion:async()=> '26A'}
 if(q==='@/lib/ediel/core/kernel')return load('@/lib/ediel/core/kernelLegacy')
 if(q==='@/lib/supabase/tenantDb')return {tenantDb:id=>{assert.equal(id,company);return {unscoped:()=>store}}}
 if(q==='@/lib/ediel/security/recipientCertificatePlaintext')return new Proxy({}, {get(){throw Error('unexpected plaintext path')}})
 if(q==='zod')return runtime(q)
 if(q==='server-only')""")
src=src.replace("const { outputText }=ts.transpileModule(b.toString(),","""const input=name==='lib/ediel/core/kernelLegacy.ts'? "import {resolveCanonicalRouteContext} from '@/lib/ediel/core/routeRegistry'; "+b.toString().slice(b.toString().indexOf('export async function resolveCanonicalOutboundContext'),b.toString().indexOf('export async function resolveCanonicalInboundActor')):b.toString()
 const { outputText }=ts.transpileModule(input,""")
Path('preferred.cjs').write_text(src+Path('test.part').read_text())
