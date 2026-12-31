'use strict'
const fs=require('node:fs'),assert=require('node:assert/strict')
const {PGlite}=require('../mail889/node_modules/@electric-sql/pglite')
const db=new PGlite(),read=p=>fs.readFileSync(p,'utf8')
const uid=n=>'00000000-0000-4000-8000-'+(''+n).padStart(12,'0')
const ids=s=>s.replace(/@(\d+)/g,(_,n)=>"'"+uid(n)+"'")
const run=s=>db.exec(ids(s))
const receipt=async()=>(await db.query("select public.gridex_get_customer_contract_signature_receipt_v1('offline-example') as v")).rows[0].v
async function main(){
 await db.exec(read('../sign927/frozen.sql'))
 await run(read('../sign927/seed.sql'))
 await run(`
 create schema gridex_production_settings;
 create function gridex_production_settings.order_terms_v1(uuid,timestamptz) returns jsonb language sql as $$select '{"unchanged":true}'::jsonb$$;
 create function public.ediel_require_contract_records_available_v1(uuid,uuid) returns void language plpgsql as $$begin if $2<>@72 then raise exception 'unavailable';end if;end$$;
 create table customer_contract_signature_requests(id uuid,token_hash text,company_id uuid,customer_id uuid,customer_contract_id uuid,revoked_at timestamptz,used_at timestamptz,expires_at timestamptz,channel text,recipient_email text,metadata jsonb);
 create table legal_bundle_version_documents(id uuid,legal_bundle_version_id uuid,module_key text,title text,template_version text,content_sha256 text,rendered_body text,sort_order int);
 insert into customer_contracts(id,company_id,customer_id,contract_type,energy_direction,starts_at) values(@72,@1,@2,'variable_spot','consumption','2099-12-01');
 insert into customer_contract_signature_requests(id,token_hash,company_id,customer_id,customer_contract_id,expires_at) values(@73,'offline-example',@1,@2,@72,now()+interval '1 day');
 `)
 await db.exec(read('original-read.sql'))
 const prior=await receipt()
 await db.exec(read('receipt.sql'))
 assert.deepEqual(await receipt(),prior)
 await run("update customer_contracts set start_date_source='internal_offer_switch',expected_start_at=starts_at,requested_start_date=starts_at,requested_start_mode='specific_date'")
 const fixed=await receipt()
 const expected={source:'internal_offer_switch',direction:'consumption',day:'2099-12-01',expected:'2099-12-01',mode:'specific_date',calculated:null}
 assert.deepEqual(fixed,{...prior,switch_start:expected})
 await run("update customer_contracts set requested_start_mode='earliest_possible',calculated_earliest_start_date=starts_at")
 assert.deepEqual(await receipt(),{...prior,switch_start:{...expected,mode:'earliest_possible',calculated:expected.day}})
 await run("update customer_contract_signature_requests set customer_id=@999")
 await assert.rejects(receipt(),/signature_exact_locked_chain_invalid/)
 await run("update customer_contract_signature_requests set customer_id=@2,revoked_at=now()")
 await assert.rejects(receipt(),/signature_link_revoked/)
 await assert.rejects(db.exec(read('receipt.sql')),/unreviewed_signature_receipt/)
 console.log("PASS actual locked receipt RPC projects the two switch choices. Original payload unchanged. Foreign customer, revoked link and repeated SQL refused. No signer.")
}
main().catch(e=>{console.error(e.message,e.detail?.slice(0,100),e.where?.slice(-250));process.exitCode=1}).finally(()=>db.close())
