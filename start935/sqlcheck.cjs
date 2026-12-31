'use strict'
const fs=require('node:fs'),assert=require('node:assert/strict')
const {PGlite}=require('../mail889/node_modules/@electric-sql/pglite')
const db=new PGlite(),read=p=>fs.readFileSync(p,'utf8')
const uid=n=>'00000000-0000-4000-8000-'+(''+n).padStart(12,'0')
const ids=s=>s.replace(/@(\d+)/g,(_,n)=>"'"+uid(n)+"'")
const run=s=>db.exec(ids(s))
const selection={snapshot_schema:'gridex_contract_pricing_v6_selection',source:'internal_customer_contract_selection',base_price_components_snapshot:[{source_type:'spot'}],price_components_snapshot:[],selected_component_references:[],price_option_reference:'test-price',price_area:'SE3',invoice_delivery_method:'email'}
const old={status:'draft',signed_at:null,starts_at:'2099-12-01'}
const fixed={...old,requested_start_mode:'specific_date',requested_start_date:old.starts_at,calculated_earliest_start_date:null,start_date_source:'internal_offer_switch'}
const earliest={...fixed,requested_start_mode:'earliest_possible',calculated_earliest_start_date:old.starts_at}
async function call(row,who=3,customer=2){
 return (await db.query(ids('select gridex_create_internal_customer_contract_v1(@1,@'+customer+',@6,@4,@5,$1,$2,@'+who+') as v'),[selection,row])).rows[0].v.contract
}
async function main(){
 await db.exec(read('../sign927/frozen.sql'))
 await run(read('../sign927/seed.sql'))
 const original=await call(old)
 assert.equal(original.requested_start_date,null)
 assert.equal(original.requested_start_mode,'earliest_possible')
 await db.exec(read('offer_start.sql'))
 await assert.rejects(db.exec(read('offer_start.sql')),/unreviewed_writer/)
 await assert.rejects(call(fixed,77),/contract_permission_denied/)
 await assert.rejects(call(fixed,3,77),/customer_tenant_mismatch/)
 for(const bad of [old,{...fixed,requested_start_mode:null},{...fixed,requested_start_mode:'invalid'},
   {...fixed,requested_start_date:null},{...fixed,requested_start_date:'2099-12-02'},
   {...fixed,calculated_earliest_start_date:old.starts_at},{...fixed,start_date_source:null},
   {...earliest,calculated_earliest_start_date:null},{...earliest,calculated_earliest_start_date:'2099-12-02'}]){
   await assert.rejects(call(bad),/switch_choice_required/)
 }
 for(const sample of [fixed,earliest]){
  const saved=await call(sample)
  for(const key of Object.keys(sample))assert.equal(saved[key],sample[key])
  assert.equal(saved.expected_start_at,sample.starts_at)
  for(const key of ['contract_publication_version_id','contract_product_version_id','price_plan_version_id','legal_bundle_version_id','contract_price_snapshot_id'])assert.ok(saved[key])
 }
 await run("update contract_offers set energy_direction='production'")
 await assert.rejects(call(fixed),/switch_direction_invalid/)
 const solar=await call(old)
 assert.equal(solar.energy_direction,'production')
 assert.equal(solar.requested_start_date,null)
 const counts=(await db.query("select (select count(*)::int from customer_contracts) n,(select count(*)::int from contract_price_snapshots) s")).rows[0]
 assert.deepEqual(counts,{n:4,s:4})
 assert.deepEqual((await db.query("select to_jsonb(c) v from customer_contracts c where id=$1",[original.id])).rows[0].v,original)
 console.log('PASS original remains identical. 2 unsigned choices persist with 5 IDs. Independent production direction unchanged. 13 expected stops. No signature or outbound command.')
}
main().catch(e=>{console.error(e.message,e.detail?.slice(0,100),e.where?.slice(-250));process.exitCode=1}).finally(()=>db.close())
