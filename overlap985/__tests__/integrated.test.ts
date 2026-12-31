import { execFileSync } from 'node:child_process'
import { X509Certificate } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'

const io = vi.hoisted(() => ({ from: vi.fn(), lookup: vi.fn(), revoked: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: io.from } }))
vi.mock('@/lib/ediel/security/expisoftCertificateDirectory', () => ({ fetchReceiverCertificatesFromExpisoft: io.lookup }))
vi.mock('@/lib/ediel/security/recipientRevocations', () => ({ recipientRevocationRemembered: io.revoked }))
import { recipientCertificateState, recipientPlaintextDecision } from '@/lib/ediel/security/recipientCertificatePlaintext'

const db = new PGlite()
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import forge from 'node-forge'
const text=(name:string)=>readFileSync(name,'utf8')
const day=86400000
const newOwn:X509Certificate[]=[],historic:X509Certificate[]=[]
beforeAll(async()=>{
  const keys = forge.pki.rsa.generateKeyPair(4096), other = forge.pki.rsa.generateKeyPair(2048)
  const name = (legacy: boolean) => [
    { shortName: 'C', value: 'SE' }, { shortName: 'O', value: legacy ? 'Steria AB' : 'Expisoft AB' },
    { shortName: 'CN', value: legacy ? 'EDIEL CA v2' : 'EDIEL CA v3' },
  ]
  function signed(serial: string, signer = keys, legacy = false, start = -1, end = 730) {
    const ca = serial === '01'
    const cert = forge.pki.createCertificate()
    cert.publicKey = ca ? keys.publicKey : other.publicKey
    cert.serialNumber = serial
    cert.validity.notBefore = new Date(Date.now() + start * day)
    cert.validity.notAfter = new Date(Date.now() + end * day)
    cert.setIssuer(name(legacy))
    cert.setSubject(ca ? name(false) : [{ shortName: 'CN', value: 'Synthetic inventory leaf' }])
    cert.setExtensions([{ name: 'basicConstraints', cA: ca }, { name: 'keyUsage', critical: true, keyCertSign: ca, cRLSign: ca, keyEncipherment: !ca }])
    cert.sign(signer.privateKey, forge.md.sha256.create())
    return new X509Certificate(forge.pki.certificateToPem(cert))
  }
  const root = signed('01', keys, false, -365, 3650)
  for(let n=0;n<11;n++){
    newOwn.push(signed(String(40+n)))
    historic.push(signed(String(60+n),other,true,-8,-1))
  }
 await sql(text('../exception975/selected.sql'))
 await sql(text('../exception975/forward.sql'))
 await sql(text('pieces.sql'))
 await sql(text('extra.sql'))
 io.from.mockImplementation(pgliteServiceClient(() => db).from)
 io.lookup.mockResolvedValue({certificatesFound:0})
 io.revoked.mockResolvedValue(false)
},60000)
afterAll(()=>db.close())
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
const [co,actor,route,profile,at,msg,arr,prior,third]=[1,2,3,4,5,6,7,8,9].map(uuid)
const val=async(sql,params=[])=>(await db.query(sql,params)).rows[0]?.v
async function sql(s){try{await db.exec(s)}catch(e){if(e.position) console.error('at',e.position,s.slice(+e.position-35,+e.position+70));throw e}}
let n=0
function eq(a,b){assert.deepEqual(a,b);n++}
const plain=()=>val('select gridex_transport_exception.prodat_plaintext_without_certificate_v1($1,m) v from public.ediel_messages m',[co])
const rowState=()=>val(`select jsonb_build_array(
  (select jsonb_agg(x) from public.platform_actor_certificates x),
  (select jsonb_agg(x) from public.platform_actor_identifiers x),
  (select jsonb_agg(x) from public.ediel_certificates x),
  (select jsonb_agg(x) from public.ediel_messages x),
  (select jsonb_agg(x) from public.ediel_route_profiles x),
  (select jsonb_agg(x) from gridex_certificate_trust.plaintext_no_certificate_alarms x),
  (select jsonb_agg(x) from gridex_ediel_transport.attempts x),
  (select jsonb_agg(x) from gridex_outbound_dispatch.attempts x)) v`)
const acl=()=>val(`select jsonb_agg(jsonb_build_array(oid,proowner,proacl,prosecdef,provolatile,proconfig) order by oid) v
 from pg_proc where pronamespace='gridex_transport_exception'::regnamespace and proname<>'directory_inventory_ended_v1'`)
const attempts=['gridex_ediel_transport','gridex_outbound_dispatch']
const mime='ediel-singlepart-base64'
const binding={mimeMode:mime,transportException:null}
async function stage(action,scoped=false,encrypted=false){
 const i={action,companyId:co,messageId:msg,environment:'production',actorUserId:actor,attemptId:at}
 if(action==='prepare') i.binding=encrypted?{mimeMode:'ediel-smime-enveloped'}:binding
 if(action==='enter') i.binding={mimeMode:'ediel-smime-enveloped'} // only the stored envelope counts
 const r=scoped?{scoped:true,proceed:true}:{proceed:true}
 await val('select gridex_transport_exception.stage_v1($1,$2)',[i,r]);n++
}
async function deny(f,reason='transport_exception_actual_approved_plaintext_source_required'){
 await sql('savepoint denied')
 await assert.rejects(f,e=>e.message===reason);n++
 await sql('rollback to denied;release denied')
}
async function fixture(id='70101',expired=false){
 await sql(`
 insert into public.ediel_messages values('${msg}','${co}','outbound','production','PRODAT','Z03','${route}','${profile}',null,
   '${id}','${id}','${id}','${id}','new@example.invalid');
 insert into public.communication_routes(id,company_id,counterparty_ediel_id) values('${route}','${co}','${id}');
 insert into public.ediel_route_profiles(id,company_id,communication_route_id,tls_required,transport_security_mode,receiver_ediel_id,encryption_mode)
 values('${profile}','${co}','${route}',true,'unencrypted','${id}','none');
 insert into gridex_certificate_trust.directory_searches values('new@example.invalid','not_found',now(),null);
 insert into public.ediel_outbox values('${uuid(10)}','${co}','${msg}','sending','${at}',now());
 `)
 if(expired)await sql(`insert into public.ediel_certificates(id,status,owner_ediel_id,company_id,environment,purpose,usage,valid_to,fingerprint_sha256)
 values('${uuid(11)}','expired','${id}','${co}','production','encryption','outbound_recipient',now()-interval '1 day',repeat('1',64));`)
 await val("select gridex_certificate_trust.plaintext_alarm_record_v1($1,'production',$2,$3)",[co,msg,id])
 for(const lane of attempts)await db.query(`insert into ${lane}.attempts(id,message_id,company_id,environment,actor_user_id,owner,binding)
 values($1,$2,$3,'production',$4,'{"kind":"direct"}'::jsonb,$5)`,[at,msg,co,actor,binding])
}
const eid=(i:number)=>String(98000+i), aid=(i:number)=>uuid(100+i)
async function insert(i:number, owner:number, cert:X509Certificate){
 const expired=historic.includes(cert), manual=i===owner&&!expired
 const md={source:manual?'manual_or_scheduled_expisoft_lookup':'directory_cache_sync',
  route:{actor_id:aid(i),ediel_id:eid(i),communication_address:'old@example.invalid'},cacheDiagnostics:{edifactPartyId:eid(owner)}}
 await db.query(`insert into public.platform_actor_certificates(actor_id,ediel_id,status,valid_from,valid_to,metadata,source,raw_certificate_pem,fingerprint_sha256,serial_number,issuer)
 values($1,$2,$3,$4,$5,$6,'expisoft_ldap',$7,$8,$9,$10)`,
 [aid(i),eid(owner),expired?'expired':'valid',cert.validFrom,cert.validTo,md,cert.toString(),cert.fingerprint256,cert.serialNumber,cert.issuer])
}
async function setup(active:number){
 await sql('truncate platform_actor_certificates,platform_actor_identifiers,actor_electricity_scope_classification_v')
 for(let i=1;i<=32;i++){
  await db.query('insert into actor_electricity_scope_classification_v values($1,$2,$3,$3,false,false)',[aid(i),eid(i),i<=11])
  await db.query("insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified) values($1,'EdielId',$2,true)",[aid(i),eid(i)])
  if(i<=11){await insert(i,i,newOwn[i-1]);await insert(i,i,historic[i-1])}
 }
 for(let i=0;i<22;i++)await insert(12+i%21,1+i%11,(i<active?newOwn:historic)[i%11])
 const refresh=await val('select public.gridex_refresh_actor_certificate_statuses() v')
 eq(refresh.certificates_refreshed,44)
 eq(refresh.missing_certificate_placeholders_created,0)
 eq(await val("select count(*)::int v from platform_actor_certificates where status='valid'"),11+active)
}
async function holds(i:number,held=true){
 eq(await recipientPlaintextDecision({companyId:co,receiverEdielId:eid(i),receiverSubaddress:null,routeCertificateId:null,smtpEmail:'new@example.invalid'}),held?'held':'plaintext')
 await trial(async()=>{
  await fixture(eid(i))
  eq(await plain(),!held)
  for(const s of [false,true])for(const a of ['prepare','enter']){
   if(held)await deny(()=>stage(a,s));else await stage(a,s)
  }
 })
}
async function trial(test){await sql('begin');try{await test()}finally{await sql('rollback')}}
import {planPublishedLookups,reportPublishedLookups} from '@/lib/ediel/security/publishedRecipientBatch'
const other=uuid(301)
const cases=[
 ['shared',null,'valid','production',0,true,true],
 ['tenant',co,'valid','production',0,true,false],
 ['expired shared',null,'expired','production',0,true,false],
 ['expired tenant',co,'expired','production',0,true,false],
 ['another tenant',other,'valid','production',0,false,false],
 ['different receiver',null,'valid','production',1,false,false],
 ['test only',null,'valid','test',0,false,false],
]
it.each(cases)('existing recipient %s',async(name,company,status,env,offset,exists,shared)=>{
 await sql('truncate public.ediel_certificates')
 await setup(1)
 for(const i of [1,2]){
  const j=i+offset, cert=(status==='expired'?historic:newOwn)[j-1]
  await db.query(`insert into public.ediel_certificates(id,company_id,status,environment,usage,purpose,scope,owner_ediel_id,public_certificate_pem,certificate_fingerprint,fingerprint_sha256,valid_from,certificate_valid_from,valid_to,certificate_valid_to,metadata)
 values($1,$2,$3,$4,'outbound_recipient','encryption',$5,$6,$7,$8,$8,$9,$9,$10,$10,'{}')`,
  [uuid(500+j),company,status,env,company===null?'platform_shared':'company',eid(j),cert.toString(),cert.fingerprint256,cert.validFrom,cert.validTo])
  const prior=await rowState()
  const item=await val('select item_for_company($1,$2,$3,$4) v',[co,aid(i),eid(i),route])
  eq(item.inventory,exists?'existing':i===1?'inventory':'refresh')
  eq(item.leaves,(!exists&&i===2)?1:0)
  eq(item.route.registration,exists?'present':'absent')
  const batch={companyId:co,planId:item.route.planId,routes:[item.route]}
  const report=reportPublishedLookups(batch,[],Date.now())
  eq(report.rows[0].reason,exists?'existing':'pending')
  eq(report.approved,false);eq(report.registered,false);eq(report.sendAuthorized,false)
  eq(planPublishedLookups(batch).length,exists?0:1)
  for(const name of ['lookup','projection'])eq(await val('select '+name+'_permitted_to_continue($1,$2) v',[co,eid(i)]),exists?null:true)
  const fp=await val('select prefilter($1,$2) v',[co,eid(i)])
  eq(fp,shared?[cert.fingerprint256.replaceAll(':','').toLowerCase()]:null)
  await holds(i)
  await holds(i===1?12:13)
  eq(await rowState(),prior)
  await sql('truncate public.ediel_certificates')
 }
},60000)
