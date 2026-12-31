import { createHash, X509Certificate } from 'node:crypto'
import forge from 'node-forge'
import { beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type { EdielIssuerCandidate } from '@/lib/ediel/security/issuerCandidates'
import { readV3InventoryProof } from '@/lib/ediel/security/issuerInventoryProof'

const from = vi.hoisted(() => vi.fn())
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from } }))

const actors = 'actor_electricity_scope_classification_v', ids = 'platform_actor_identifiers'
const inventory = 'platform_actor_certificates'
const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const sha = (cert: X509Certificate) => createHash('sha256').update(cert.raw).digest('hex')
const day = 86_400_000
type Row = Record<string, unknown>
let rows: Record<string, Row[]>, columns: string[], passes: number
let candidate: EdielIssuerCandidate
let third: X509Certificate, first: X509Certificate, second: X509Certificate, wrong: X509Certificate, old: X509Certificate
let expired: X509Certificate, future: X509Certificate

beforeAll(() => {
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
  first = signed('02')
  second = signed('03')
  third = signed('08')
  oldExpired = signed('09',other,true,-8,-1)
  wrong = signed('04', other)
  old = signed('05', other, true)
  expired = signed('06', keys, false, -10, -1)
  future = signed('07', keys, false, 1, 5)
  candidate = {
    version: 'v3', certificatePem: root.toString(), rootDerBase64: root.raw.toString('base64'), sha256: sha(root),
    subject: root.subject, issuer: root.issuer, validFrom: new Date(root.validFrom).toISOString(),
    validTo: new Date(root.validTo).toISOString(), source: 'synthetic', crlUrl: 'synthetic', crlSha256: 'a'.repeat(64),
    crlThisUpdate: new Date(Date.now() - day).toISOString(), crlNextUpdate: new Date(Date.now() + day).toISOString(),
  }
}, 60_000)

function item(n: number, actor: number, cert: X509Certificate) {
  return { id: id(n), actor_id: id(actor), ediel_id: String(98000 + actor), environment: 'production',
    purpose: 'encryption', certificate_type: 'smime', status: 'valid', raw_certificate_pem: cert.toString(), issuer: cert.issuer,
    fingerprint_sha256: sha(cert).toUpperCase(), valid_from: cert.validFrom, valid_to: cert.validTo }
}

import { afterAll,afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { createClient } from '@supabase/supabase-js'
import assert from 'node:assert/strict'
let oldExpired:X509Certificate
const newOwn:X509Certificate[]=[],historic:X509Certificate[]=[]
const db=new PGlite()
const origin='https://postgrest.synthetic.invalid'
const read=()=>readV3InventoryProof(candidate)
const projections:Record<string,string>={
  [inventory]:'id,actor_id,ediel_id,environment,purpose,certificate_type,status,valid_from,valid_to,updated_at,serial_number,source,fingerprint_sha256,raw_certificate_pem,issuer',
  [actors]:'platform_market_actor_id,ediel_id,is_electricity_grid_owner_scope,has_grid_owner_role,is_gas_actor,is_dummy_or_test_actor',
  [ids]:'id,actor_id,identifier_type,identifier_value,is_verified,valid_from,valid_to',
}
let active=0,peak=0,total=0
let faults:string[]=[]
let seen:URLSearchParams[]=[]
let beforeQuery:(key:string,q:URLSearchParams)=>Promise<void>=async()=>{}
let intercept:(key:string,out:Row[])=>Row[]=(_k,o)=>o
const locked=Object.freeze(async (input:string|URL|Request,init?:RequestInit)=>{
 const url=new URL(String(input)), q=url.searchParams
 try{
   assert.equal(url.origin,origin)
   assert.equal(init?.method,'GET')
   assert.equal(new Headers(init?.headers).get('prefer'),'count=exact')
   assert.equal(url.username+url.password+url.hash,'')
   const table=url.pathname.split('/').pop()!
   assert.equal(url.pathname,'/rest/v1/'+table)
   assert.ok([ids,inventory,actors].includes(table))
   const select=q.get('select')
   const check=table===inventory && select==='id'
   assert.equal(select,check?'id':projections[table])
   const filters:string[]=[],params:unknown[]=[]
   const bind=(v:unknown)=>'$'+params.push(v)
   if(check){
     const key=q.get('id')!.slice(3)
     const paths=q.getAll('metadata')
     assert.ok(paths.length===1||paths.length===2)
     const meta=JSON.parse(paths[0].slice(3))
     assert.equal(paths.length,meta.source==='directory_cache_sync'?2:1)
     assert.equal(q.get('metadata->routeId'),'is.null')
     assert.equal(q.get('metadata->ownerEdielId'),'is.null')
     assert.equal(q.get('metadata->cacheDiagnostics'),paths.length===1?'is.null':null)
     assert.equal(q.get('environment'),'eq.production')
     assert.equal(q.get('purpose'),'eq.encryption')
     assert.equal(q.get('source'),'eq.expisoft_ldap')
     for(const f of ['id','actor_id','ediel_id','fingerprint_sha256','updated_at'])assert.ok(q.get(f)?.startsWith('eq.'))
     assert.equal(q.get('updated_at')!.includes(' '),false)
     seen.push(q)
     await beforeQuery(key,q)
   }else{
     assert.equal(q.get('order'),table===actors?'platform_market_actor_id.asc':'id.asc')
     assert.equal(q.get('offset'),'0')
     assert.equal(q.get('limit'),'500')
   }
   for(const [k,v] of q){
     if(['offset','limit','select','order'].includes(k))continue
     if(k==='or'){
       assert.equal(table,ids);assert.equal(v,'(identifier_type.ilike.edielid,identifier_type.ilike.ediel_id,identifier_type.ilike.ediel)')
       filters.push("(identifier_type ilike 'edielid' or identifier_type ilike 'ediel_id' or identifier_type ilike 'ediel')")
     }else if(v.startsWith('not.in.')){
       assert.equal(k,'ediel_id');assert.equal(v,'not.in.(91100,91109,91999,65999,123456)')
       filters.push("ediel_id not in ('91100','91109','91999','65999','123456')")
     }else if(k==='metadata'){
       assert.ok(v.startsWith('cs.'));JSON.parse(v.slice(3))
       filters.push("metadata @> "+bind(v.slice(3))+'::jsonb')
     }else if(k.startsWith('metadata->')){
       assert.ok(['ownerEdielId','routeId','cacheDiagnostics'].includes(k.slice(10)))
       assert.equal(v,'is.null')
       filters.push("(metadata->"+bind(k.slice(10))+"::text) IS NULL")
     }else{
       assert.ok(['is_electricity_grid_owner_scope','id','actor_id','ediel_id','fingerprint_sha256','updated_at','environment','purpose','source'].includes(k))
       assert.ok(v.startsWith('eq.'))
       if(k==='is_electricity_grid_owner_scope'){assert.equal(v,'eq.true');filters.push(k+'='+bind(true))}
       else if(k==='updated_at') filters.push(k+'='+bind(v.slice(3))+'::text::timestamptz')
       else filters.push(k+'='+bind(v.slice(3)))
     }
   }
   if(check){active++;peak=Math.max(active,peak)}
   try{
    // Trigger overlapping requests while one SQL engine serializes statements.
    if(check)await new Promise(resolve=>setTimeout(resolve,2))
    const statement='select to_jsonb(x) as row from (select '+select+' from public.'+table+' where '+filters.join(' and ')+(check?'':' order by '+(table===actors?'platform_market_actor_id':'id')+' limit 500 offset 0')+') x'
    const result=await db.query<{row:Row}>(statement,params)
    const actual=result.rows.map(x=>x.row)
    const out=check?intercept(q.get('id')!.slice(3),actual):actual
    total++
    return new Response(JSON.stringify(out),{status:200,headers:{'Content-Type':'application/json','Content-Range':(actual.length?'0-'+(actual.length-1):'*')+'/'+actual.length}})
   }finally{if(check)active--}
 }catch(e){faults.push(String(e));return new Response('{}',{status:400})}
})
const service=createClient(origin,'synthetic-only',{global:{fetch:locked},auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}})
function row(n:number,actor:number,party:number,cert:X509Certificate,mode='directory_cache_sync'){
 const route={actor_id:id(actor),ediel_id:String(98000+actor),company_id:null,environment:'production'}
 const metadata={source:mode,route,...(mode==='directory_cache_sync'?{cacheDiagnostics:{edifactPartyId:String(98000+party)}}:{})}
 return {...item(n,actor,cert),ediel_id:String(98000+party),status:(cert===oldExpired||historic.includes(cert))?'expired':'valid',serial_number:cert.serialNumber,
    source:'expisoft_ldap',metadata,updated_at:'2026-12-27T15:52:55.123456+00:00'}
}
async function insert(value:ReturnType<typeof row>){
 const names=Object.keys(value)
 await db.query('insert into public.platform_actor_certificates('+names.join(',')+') values('+names.map((_,n)=>'$'+(n+1)).join(',')+')',Object.values(value).map(v=>typeof v==='object'?JSON.stringify(v):v))
}
beforeAll(async()=>{
 vi.stubGlobal('fetch',()=>{throw Error('global fetch prohibited')})
 await db.exec(readFileSync('schema.sql','utf8')+`

 set timezone='UTC';
 `)
},60000)
async function register(n:number,role='Netowner'){
 await db.query("insert into platform_market_actors(id,name) values($1,$2)",[id(n),'Synthetic '+n])
 await db.query("insert into platform_actor_roles(actor_id,actor_role) values($1,$2)",[id(n),role])
}
beforeEach(async()=>{
 await db.exec('begin')
 from.mockReset().mockImplementation(table=>service.from(table))
 peak=active=total=0
 faults=[];seen=[];beforeQuery=async()=>{};intercept=(_k,rows)=>rows
 for(let n=1;n<=2;n++)await register(n)
 for(let n=1;n<=23;n++)await db.query('insert into platform_actor_identifiers(id,actor_id,identifier_type,identifier_value,is_verified) values($1,$2,$3,$4,true)',[id(200+n),id(n),n%2?'Ediel':'EdielId',String(98000+n)])
 await insert(row(21,1,1,first,'manual_or_scheduled_expisoft_lookup'))
 await insert(row(22,2,2,oldExpired))
 await insert(row(23,3,1,first))
})
afterEach(async()=>{
 for(let iter=0;iter<100&&active>0;iter++)await new Promise(resolve=>setTimeout(resolve,4))
 await db.exec('rollback')
 expect(faults).toEqual([])
 expect(active).toBe(0)
})
afterAll(async()=>{await db.close();vi.unstubAllGlobals()})
it('uses actual supabase-js with typed filters on both passes',async()=>{
 expect(await read()).toMatchObject({count:1,heldCopies:1,digest:expect.stringMatching(/^[a-f0-9]{64}$/)})
 expect(seen).toHaveLength(4)
 expect(seen.map(q=>q.getAll('metadata').length).sort()).toEqual([1,1,2,2])
 expect(seen.every(q=>q.get('updated_at')==='eq.2026-12-27T15:52:55.123456+00:00')).toBe(true)
 expect(peak).toBe(2)
})
it('confirms 22 copies, 21 actors, 11 owners across six concurrent lookups',async()=>{
 const targets=[2,24,25,26,27,28,29,30,31,32]
 for (const n of targets.slice(1)){
   await register(n)
   await db.query('insert into platform_actor_identifiers(id,actor_id,identifier_type,identifier_value,is_verified) values($1,$2,$3,$4,true)',[id(200+n),id(n),'ediel_id',String(98000+n)])
   await insert(row(50+n,n,n,oldExpired))
 }
 for(let n=3;n<=23;n++)await insert(row(100+n,n,targets[(n-3)%10],oldExpired))
 const baseline=await read()
 expect(baseline).toMatchObject({count:1,heldCopies:22})
 expect(peak).toBe(6)
 expect(seen).toHaveLength(86)
 expect(total).toBe(92)
 expect(new Set(seen.map(q=>q.get('id'))).size).toBe(33)
 console.log('typed origin requests',seen.length,'total client requests',total,'peak per review',peak)
})
it('keeps digests stable when two reviews overlap',async()=>{
 const [a,b]=await Promise.all([read(),read()])
 expect(a).toMatchObject({count:1,heldCopies:1})
 expect(b).toEqual(a)
 expect(peak).toBeGreaterThan(2)
 expect(seen).toHaveLength(8)
})
it.each([
 ['number in route',"{route,ediel_id}",98003],['number in diagnostic','{cacheDiagnostics,edifactPartyId}',98001],
 ['wrong route','{route,ediel_id}','98002'],['wrong actor','{route,actor_id}',id(2)],
 ['wrong target','{cacheDiagnostics,edifactPartyId}','98002'],['null diagnostic','{cacheDiagnostics,edifactPartyId}',null],
 ['wrong company','{route,company_id}',id(1)],['text null','{route,company_id}','null'],['wrong environment','{route,environment}','test'],
 ['wrong source','{source}','manual_or_scheduled_expisoft_lookup'],['mixed owner field','{ownerEdielId}','98002'],['unexpected explicit null','{routeId}',null],
] as const)('rejects mismatched jsonb %s',async(_label,path,value)=>{
 await db.query('update platform_actor_certificates set metadata=jsonb_set(metadata,$1::text::text[],$2::jsonb) where id=$3',[path,JSON.stringify(value),id(23)])
 expect(await read()).toBeNull()
 expect(seen.some(q=>q.get('id')==='eq.'+id(23))).toBe(true)
})
it('rejects missing company key separately from JSON null',async()=>{
 await db.query("update platform_actor_certificates set metadata=metadata #- '{route,company_id}' where id=$1",[id(23)])
 expect(await read()).toBeNull()
})
it('rejects manual origin with cache diagnostics',async()=>{
 await db.query("update platform_actor_certificates set metadata=metadata || '{\"cacheDiagnostics\":{\"edifactPartyId\":\"98001\"}}'::jsonb where id=$1",[id(21)])
 expect(await read()).toBeNull()
})
it.each([21,23])('holds a microsecond update between selection and confirmation %d',async n=>{
 let changed=false
 beforeQuery=async key=>{
   if(key===id(n)&&!changed){
     changed=true
     await db.query("update platform_actor_certificates set updated_at=updated_at+interval '1 microsecond' where id=$1",[key])
   }
 }
 expect(await read()).toBeNull()
 expect(changed).toBe(true)
 expect(seen.some(q=>q.get('id')==='eq.'+id(n)&&q.get('updated_at')==='eq.2026-12-27T15:52:55.123456+00:00')).toBe(true)
})
it.each([21,23])('rejects valid response for different id %d arriving concurrently',async n=>{
 let replacements=0
 intercept=(key,actual)=>{
    if(key===id(n)&&actual.length===1){replacements++;return [{id:id(n===21?23:21)}]}
    return actual
 }
 expect(await read()).toBeNull()
 expect(replacements).toBe(1)
 expect(peak).toBe(2)
})
it('holds a missing second read even when the first one was complete',async()=>{
 let asks=0
 intercept=(key,actual)=>key===id(23)&&++asks===2?[]:actual
 expect(await read()).toBeNull()
 expect(asks).toBe(2)
})
it.each([1,3])('requires verified current identifier for party %d',async n=>{
 const identifier=id(n)
 for(const set of ['is_verified=false','valid_from=current_date+2','valid_to=current_date-2']){
   await db.query('update platform_actor_identifiers set '+set+' where actor_id=$1',[identifier])
   expect(await read()).toBeNull()
   await db.query('update platform_actor_identifiers set is_verified=true,valid_from=null,valid_to=null where actor_id=$1',[identifier])
 }
 await db.query("update platform_actor_identifiers set valid_from=(now() at time zone 'Europe/Stockholm')::date, valid_to=(now() at time zone 'Europe/Stockholm')::date where actor_id=$1",[identifier])
 expect(await read()).toMatchObject({count:1,heldCopies:1})
})
it.each([1,3])('binds even an in-range date change between complete reads for party %d',async n=>{
 let changed=false
 beforeQuery=async key=>{
   if(key===id(21)&&!changed){
     changed=true
     await db.query("update platform_actor_identifiers set valid_to=current_date+30 where actor_id=$1",[id(n)])
   }
 }
 expect(await read()).toBeNull()
 expect(changed).toBe(true)
 expect(seen).toHaveLength(4)
})
async function realistic(activeCount=1){
 await db.exec('truncate platform_actor_roles,platform_actor_identifiers,platform_actor_certificates,platform_market_actors')
 for(let n=1;n<=32;n++){
   await register(n,n<=11?'Netowner':'Supplier')
   await db.query("insert into platform_actor_identifiers(id,actor_id,identifier_type,identifier_value,is_verified) values($1,$2,'EdielId',$3,true)",[id(200+n),id(n),String(98000+n)])
 }
 for(let n=1;n<=11;n++){
   await insert(row(1000+n,n,n,newOwn[n-1],'manual_or_scheduled_expisoft_lookup'))
   await insert(row(2000+n,n,n,historic[n-1]))
 }
 for(let i=0;i<22;i++){
   const n=i%11+1
   await insert(row(3000+i,12+(i%21),n,i<activeCount?newOwn[n-1]:historic[n-1]))
 }
}
async function project(n:number,role=n<=11?'Netowner':'Supplier',name='Synthetic EL '+n,cert?:X509Certificate){
 const item={name,legalName:name,edielId:String(98000+n),roles:[role],countryCode:'SE'}
 const certInput=cert?{fingerprintSha256:sha(cert).toUpperCase(),serialNumber:cert.serialNumber,pem:cert.toString(),
   issuer:cert.issuer,environment:'production',purpose:'encryption',validFrom:cert.validFrom,validTo:cert.validTo}:null
 await db.query("select pg_temp.similar_xml($1,$2,$3,'EL',$4)",[id(n),JSON.stringify(item),role,certInput&&JSON.stringify(certInput)])
}
it.each([[11,110,116],[1,90,96]] as const)('models 11 active v3 owners, 22 copies of which %i current, 32 verified EdielId before/after matched registration',async(activeCount,expectedOrigins,expectedTotal)=>{
 await realistic(activeCount)
 const baseline=await read()
 expect(baseline).toMatchObject({count:11,heldCopies:22})
 expect(peak).toBe(6)
 expect(seen).toHaveLength(expectedOrigins)
 expect(new Set(seen.map(q=>q.get("id"))).size).toBe(22+11+activeCount)
 expect(total).toBe(expectedTotal)
 console.log('realistic 32 verified and 22 copies, typed origin requests',seen.length,'total',total,'peak per review',peak)
 for(let n=1;n<=32;n++)await project(n,undefined,undefined,n<=11?newOwn[n-1]:undefined)
 const counters=await db.query("select count(*)::int as n,count(*) filter(where identifier_type='EdielId' and is_verified and valid_to is null and valid_from is null)::int as active from platform_actor_identifiers")
 expect(counters.rows).toEqual([{n:32,active:32}])
 expect(await read()).toEqual(baseline)
 await db.exec("insert into platform_actor_routes(actor_id,message_family,environment,status,registry_market,communication_address) select actor_id,'PRODAT','production','needs_review','EL','changed@example.invalid' from platform_actor_identifiers")
 expect(await read()).toEqual(baseline)
})
it('keeps state-only, route and publication flags independent from the electricity role view',async()=>{
 await realistic()
 const base=await read()
 expect(base).toMatchObject({count:11,heldCopies:22})
 await db.query("update platform_market_actors set status='blocked',not_seen_in_latest_import=true,registry_import_status='held' where id=$1",[id(1)])
 expect(await read()).toEqual(base)
 await db.query("update platform_actor_roles set is_active=false where actor_id=$1",[id(1)])
 const fresh=await read()
 expect(fresh).toMatchObject({count:10,heldCopies:20})
 expect(fresh?.digest).not.toEqual(base?.digest)
})
it('observes changes to name and GAS route classification in the exact SQL view',async()=>{
 await realistic()
 const baseline=await read()
 await project(1,'Netowner','Synthetic Gas')
 expect(await read()).toMatchObject({count:10,heldCopies:20})
 await project(1)
 expect(await read()).toEqual(baseline)
 await db.query("insert into platform_actor_routes(actor_id,message_family,environment,status,registry_market,subaddress) values($1,'PRODAT','production','blocked','GAS','GAS')",[id(1)])
 expect(await read()).toMatchObject({count:10,heldCopies:20})
})
it('new Netowner on the current displaced row prevents approval',async()=>{
 await realistic();await project(12,'Netowner')
 expect(await read()).toBeNull()
})
it('a new Netowner only holding a v2 expired copy is excluded from historical copy count',async()=>{
 await realistic();await project(13,'Netowner')
 expect(await read()).toMatchObject({count:11,heldCopies:21})
})
it('different identifier spelling creates ambiguity in isolated upsert and v3 refuses it',async()=>{
 await realistic()
 await db.query("update platform_actor_identifiers set identifier_type='ediel_id' where actor_id=$1",[id(1)])
 expect(await read()).toMatchObject({count:11,heldCopies:22})
 await project(1)
 expect(await read()).toBeNull()
})
it('an additional current unverified XML leaf on an existing owner holds the proof',async()=>{
 await realistic()
 await project(1,undefined,undefined,third)
 expect(await read()).toBeNull()
})
