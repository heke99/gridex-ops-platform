'use strict'
const fs=require('fs'),assert=require('assert/strict'),crypto=require('node:crypto')
const file=(p,h)=>{
 const v=fs.readFileSync(p,'utf8')
 if(h)assert.equal(crypto.createHash('sha256').update(v).digest('hex'),h)
 return v
}
const src=JSON.parse(file('../mail917/frozen.json','4e4fd4abf7355eef45a6f6d909d8af9f479dadcd144a5aef7a301cc6d6e41a4d'))
const {sender,guard,preview}=require('./integrate.cjs')
src.contact=file('lib/customer-contracts/signatureContact.ts')
src.online=sender(src.online)
const sub=(data,start,end)=>{let i=data.indexOf(start),j=data.indexOf(end,i+start.length);assert(i>=0&&j>=0);return data.slice(i,j)}
const id=n=>'00000000-0000-4000-8000-'+(''+n).padStart(12,'0')
const ids=s=>s.replace(/@(\d+)/g,(_,n)=>"'"+id(n)+"'")
async function init(db){
 const {z03}=src
 const test=file('../mail901/__tests__/first-mail-gate.test.ts','45f8817b5b8936ace7140ffd5e707f6818b8e1cd49f8d18e6ff3fc87321fbec9')
 let schema=sub(test,'    create role service_role;',"${readFileSync('supabase/migrations/20270120679255_")
 schema=schema.replace(/\$\{readFileSync\(.+?79209_.+?\}/,()=>z03.slice(0,z03.indexOf('-- Keep automation preferences')))
 schema=schema.replace(/\$\{(company|owner|binding)\}/g,(_,k)=>id({company:1,owner:3,binding:4}[k])).replace(/\$\{uuid\((\d+)\)\}/g,(_,n)=>id(n))
 assert(!schema.includes('${'))
 const f=file('../owner905/fixture.sql','cadc65c101cbd333faa698275097d4cb8d3d704857044af4110f72aa037eaeea')
 const g=file('../mail914/fixture914.sql','1b92604c936aacf1a995abac2849930364b3dbb39917a19145769da53aa4489f')
 const zf=file('../z03912/fixtures.sql','36703948e002c4b8aa23eb5b7dbf87eb9c91a98a02e3ac58e5ba4151ede321be')
 const chain=file('../z03912/chain.sql','36c40220593c91af196de0eec87b7fe334915971efcdca6309d9cafc534f8bbd')
 const add=file('../join904/sql/20270120679286_signed_contract_source_check.sql','579eef51f970ab2115c5ba8e36fbdcf7271bc5964e1e513fc0229acd1f3f98a4')
 for(const sql of [schema,ids("set app.actor=@3;set fixture.active='true';set fixture.claim='authenticated';"),
   f.slice(0,f.indexOf('insert into public.tenant_email_outbox')),
   file('../owner905/candidate.sql','6d2433111788cfaaa6de771314d20127d8eb0e84e5437fa9760e7d731bfd894b'),
   ids(g.slice(0,g.indexOf('do $fixture$'))),ids(file('../mail917/support.sql','25c01a4630565c69c6998e39d9844cecc6db950b1e101ead1b980118a5865984')),
   file('../mail914/protected.sql','4daff4e8a6e2971cad3fa2001989656d7b9bafd7b6ebad16943cfe003a9a9858'),
   zf.slice(0,zf.indexOf('alter table public.supplier_switch_requests'))+zf.slice(zf.indexOf('update public.customers set')),
   sub(add,'CREATE FUNCTION gridex_contract_source_intake.facts_v1(','CREATE FUNCTION gridex_contract_source_intake.check_v1('),
   sub(z03,'create function gridex_first_z03.source_v1(','create function public.gridex_first_z03_status_v1('),
   sub(z03,'create function gridex_first_z03.allows_v1(','-- Turning automation on'),
   chain.slice(0,chain.indexOf('create table proof912.signed'))+sub(chain,'create function proof912.basis(','create function proof912.review(')+'commit;',
   file('../mail917/command.sql','a39db59a4c0e170f256c1b0bd3b36fcc205ed7c2e5c4f8f7731f6ce2f911dbe5'),
   sub(z03,'create function gridex_first_z03.before_contract_v1()','create trigger first_z03_before_wait')]){
     await db.exec(sql)
   }
}
async function install(db,privateGate){
 const candidate=privateGate?file('../mail901/supabase/migrations/20270120679255_first_mail_gate.sql','c94102dbb9bedaa003393bbbbac22a09552b9bb14d4ccd9d29ee8a0df885e5b9'):src.gate55
 const files=[guard(candidate)]
 if(privateGate)files.push(preview(file('../owner905/owner-mail-preview.sql','fecee102e2314089b6283ea7cdc66a908c2eb544f60afd05b5a8e0e98d902039')),file('../mail914/signature-preview.sql','29eee3814e220ea741339650d3efd4003b383608d3b581e97cae0ca0f6be55c7'))
 await db.exec('begin')
 await db.exec(file('normalizer-fixture.sql','9b08769dd5cb8184a7a1506c7e21a2951bb2f3e06edcab30a2be5611485e6cb0'))
 for(const sql of files){
   assert(/\nbegin;/i.test(sql)&&/commit;\s*$/i.test(sql))
   await db.exec(sql.replace(/\nbegin;/i,'\n').replace(/commit;\s*$/i,''))
   if(sql===files[0])await db.exec(file('contact.sql'))
 }
}
module.exports={file,id,ids,src,init,install}
src.urls=file('lib/auth/urls.ts')
src.originCheck=file('lib/customer-contracts/signingOrigin.ts')
src.signingOrigin=file('lib/auth/signingOrigin.ts')
