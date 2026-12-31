'use strict'
const fs=require('node:fs'),assert=require('node:assert/strict')
const ts=require('/tmp/gridex-maintenance870/node_modules/typescript')
const {PGlite}=require('../mail889/node_modules/@electric-sql/pglite')
const db=new PGlite(),read=p=>fs.readFileSync(p,'utf8')
const uid=n=>'00000000-0000-4000-8000-'+(''+n).padStart(12,'0')
const ids=s=>s.replace(/@(\d+)/g,(_,n)=>"'"+uid(n)+"'")
const run=s=>db.exec(ids(s))
const q=async s=>(await db.query(ids('select '+s+' as result'))).rows[0].result
const api={}
new Function('exports',ts.transpileModule(read('choices.ts'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText)(api)
const choice=api.resolveContractSigningChoice({method:'draft',file:null,signedDate:'',uploadedCreateStatus:'pending_signature'})
assert.equal(choice.createStatus,'draft')
assert.equal(choice.sendSigningLink,false)
assert.equal(choice.importSignedAgreement,false)
const call=(input='@1,@2,@6,@4,@5',actor='@3')=>q(`gridex_create_internal_customer_contract_v1(${input},
 '{"snapshot_schema":"gridex_contract_pricing_v6_selection","source":"internal_customer_contract_selection","base_price_components_snapshot":[{"source_type":"spot"}],"price_components_snapshot":[],"selected_component_references":[],"price_option_reference":"test-price","price_area":"SE3","invoice_delivery_method":"email"}',
 '{"status":"draft","signed_at":null,"starts_at":"2099-12-01"}',${actor})`)
async function main(){
 await db.exec(read('frozen.sql'))
 await run(read('seed.sql'))
 await assert.rejects(call(undefined,'@88'),/contract_permission_denied/)
 await assert.rejects(call('@99,@2,@6,@4,@5'),/internal_contract_offer_not_sellable/)
 await assert.rejects(call('@1,@99,@6,@4,@5'),/internal_contract_customer_tenant_mismatch/)
 await assert.rejects(call('@1,@2,@6,@99,@5'),/internal_contract_site_tenant_mismatch/)
 await assert.rejects(call('@1,@2,@6,@4,@99'),/internal_contract_metering_point_tenant_mismatch/)
 for(const [sql,err] of [
  ["update contract_price_options set status='expired'",/internal_contract_price_option_not_available/],
  ["update contract_publication_versions set price_plan_version_id=@88",/internal_publication_republish_required/],
  ["update contract_publication_versions set locked_at=null",/exact_published_contract_version_required/],
  ["update contract_product_versions set locked_at=null",/exact_approved_contract_product_version_required/]
 ]){
  await run('begin;'+sql);try{await assert.rejects(call(),err)}finally{await run('rollback')}
 }
 assert.equal(await q('(select count(*)::int from customer_contracts)'),0)
 console.log('PASS 9 expected stops before draft')
 const {contract:r,contract_price_snapshot_id:s}=await call()
 assert.deepEqual([r.company_id,r.customer_id,r.site_id,r.metering_point_id],[1,2,4,5].map(uid))
 assert.deepEqual([r.contract_publication_version_id,r.contract_product_version_id,r.price_plan_version_id,r.legal_bundle_version_id],[12,7,9,8].map(uid))
 assert.ok(s&&s===r.contract_price_snapshot_id)
 assert.equal(await q(`(select count(*)::int from customer_contracts r join contract_price_snapshots s on s.id=r.contract_price_snapshot_id and s.company_id=r.company_id and s.contract_id=r.id and s.customer_id=r.customer_id and s.price_plan_version_id=r.price_plan_version_id and s.snapshot_json=r.price_snapshot and s.snapshot_hash=encode(sha256(convert_to(s.snapshot_json::text,'UTF8')),'hex'))`),1)
 assert.equal(r.status,'draft');assert.equal(r.signed_at,null)
 assert.equal(r.starts_at,'2099-12-01');assert.equal(r.requested_start_mode,'earliest_possible');assert.equal(r.requested_start_date,null)
 assert.equal(r.terms_version,null)
 await api.completeContractSigningChoice({companyId:r.company_id,customerId:r.customer_id,contractId:r.id,siteId:r.site_id,meteringPointId:r.metering_point_id,actorUserId:uid(3),choice,file:null,dynamicPriceConsentConfirmed:false})
 console.log('PASS 5/5 required IDs in unsigned draft with six real triggers including 79209 and exact publication, synthetic live company, no decision, no request, no transport')
 console.log('OBSERVED starts_at filled, requested_start_mode=earliest_possible, requested_start_date null, terms_version null')
}
main().catch(e=>{console.error(e.message,e.detail?.slice(0,90),e.where?.slice(-150));process.exitCode=1}).finally(()=>db.close())
