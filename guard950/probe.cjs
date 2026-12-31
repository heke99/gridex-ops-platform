const {PGlite}=require('/tmp/gridex-legacy722/node_modules/@electric-sql/pglite')
const assert=require('node:assert/strict')
const read=require('node:fs').readFileSync
async function main(){
 const db=new PGlite()
 const q=(s,p=[])=>db.query(s,p).then(x=>x.rows[0]?.v)
 const uuid=i=>'00000000-0000-4000-8000-'+String(i).padStart(12,'0')
 let n=0
 const equal=(a,b)=>{assert.deepEqual(a,b);n++}
 const rejected=async fn=>{await db.exec('savepoint check_one')
   await assert.rejects(fn,e=>['23514','P0001','42501'].includes(e.code))
   await db.exec('rollback to check_one;release check_one'); n++}
 try{
   await db.exec('begin;create role anonymous950;'+read('model.sql','utf8'))
   const facts=(i,a=String(70001+i%21),b=String(71001+i%11))=>{
     const id=uuid(Number(a)+301)
     return [{id:uuid(i+1),actor_id:id,ediel_id:b,source:'expisoft_ldap',
       purpose:'encryption',environment:'production',status:i<20?'expired':'valid',
       metadata:{source:'directory_cache_sync',route:{actor_id:id,ediel_id:a,mail:'synthetic@example.invalid'},cacheDiagnostics:{edifactPartyId:b}}},
       {actor_id:id,ediel_id:a,verified:true,identifiers:[a]},
       {actor_party:a,cache_party:b,source_sha256:'a'.repeat(64),exact_source_binding:true}]
   }
   const observe=items=>q('select guard950.observe($1,$2,$3)',items)
   const check=(c,a,b=a,r=a,v=true)=>q('select guard950.hold($1,$2,$3,$4,$5) as v',[c,a,b,r,v])
   const num=()=>q('select count(*)::int v from guard950.observations')
   for(let i=0;i<22;i++){
     const sample=facts(i)
     await observe(sample);await observe(sample)
     equal(await q('select jsonb_build_array(inventory_raw,binding_raw,evidence) v from guard950.observations where row_id=$1',[sample[0].id]),sample)
   }
   equal(await num(),22);equal(await q("select count(distinct inventory_raw->>'actor_id')::int v from guard950.observations"),21);equal(await q('select count(*)::int v from guard950.held_ids'),32)
   for(let i=0;i<22;i++) for(const id of [facts(i)[1].ediel_id,facts(i)[0].ediel_id]){
     for(const c of ['prodat_new_business','automatic_route_application','certificate_application']){
       equal(await check(c,id),'identity_conflict')
       equal(await check(c,'72000',id),'identity_conflict')
       equal(await check(c,'72000','72000',id),'identity_conflict')
     }
   }
   console.log('PASS 22 synthetic observations, 32 unique ids, duplicate events, 3 positions each side')
   for (const c of ['inbound','test','technical_ack','metering_report','metering_request'])
      equal(await check(c,'70001'),'original_checks_only')
   equal(await check('bound_prodat_response','71001'),'response_conflict_requires_review')
   equal(await check('bound_prodat_response','72000'),'original_checks_only')
   equal(await check('prodat_new_business','72000'),'original_checks_only')
   equal(await check('prodat_new_business','72000','72000',null),'review_required')
   equal(await check('wrong','71001'),'review_required')
   equal(await check(null,'71001'),'review_required')
   equal(await check('technical_ack','71001','71001','71001',false),'review_required')
   for(const mutate of [s=>s[0].metadata.route.actor_id=uuid(999),s=>s[0].metadata.cacheDiagnostics.edifactPartyId=null,
      s=>s[1].identifiers.push('72345'),s=>s[1].verified=false,s=>s[2].exact_source_binding=null,
      s=>s[0].metadata.source='another',s=>s[0].environment='test',s=>s[0].ediel_id='70001']){
     let sample=facts(0);mutate(sample);await rejected(()=>observe(sample))
   }
   equal(await num(),22)
   await observe(facts(22,'73000','73001'))
   equal(await num(),23)
   await observe(facts(22,'73002','73001'))
   equal(await num(),24)
   for(const id of ['73000','73001','73002'])equal(await check('prodat_new_business',id),'identity_conflict')
   for(const s of ['update guard950.observations set reason=reason','delete from guard950.observations','truncate guard950.observations','set local role anonymous950;select * from guard950.observations'])
      await rejected(()=>db.exec(s))
   equal(await num(),24)
   await db.exec('rollback')
   equal(await q("select to_regnamespace('guard950') is null v"),true)
   console.log('PASS '+n+' checks, SQL rolled back, no application writes or dispatch')
 } finally {await db.close()}
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
