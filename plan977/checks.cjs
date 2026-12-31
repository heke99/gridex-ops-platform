const fs=require('node:fs'),crypto=require('node:crypto'),ts=require('typescript'),assert=require('node:assert/strict')
const old=__dirname+'/../xml708/'
const get=name=>JSON.parse(fs.readFileSync(old+name+'.json'))
const cached=new Map()
const tree='3708985c7883a249cb214b342e8a2b6e9577d12c', head='c73cd0bbe99caf09f5c4703756372574031e15e1'
const git=(rev,file)=>require('node:child_process').execFileSync('git',['-C','../issuer973','show',rev+':'+file]).toString('utf8')
let db=0,phase='source'
const noData=new Proxy({},{get(){db++;throw Error('offline')}})
function load(name) {
 if(name==='server-only')return {}
 if(name==='@/lib/supabase/service')return {supabaseService:noData}
 if(!name.startsWith('.')&&!name.startsWith('@/')){assert(['node:crypto','node:util','zod','fast-xml-parser'].includes(name));return require(name)}
 const key=name.split('/').pop()
 if(cached.has(key))return cached.get(key)
 const file='lib/actor-registry/'+key+'.ts',source=git(tree,file)
 assert.equal(git(head,file),source)
 const {outputText}=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}})
 const exports={};new Function('exports','require',outputText)(exports,load);cached.set(key,exports)
 return exports
}
try {
const {buildRegistryFileReview,registryReviewSnapshot}=load('./registryFileReview')
const hash=x=>crypto.createHash('sha256').update(x).digest('hex')
const file=fs.readFileSync(__dirname+'/../xml762/companies_2.xml')
assert.equal(hash(file),get('receipt').sha256)
const actors=load('./parseActorRegistryXml').parseActorRegistryXml(file.toString('utf8'))
const mails=new Map(actors.flatMap(x=>x.routes.map(y=>[hash(y.communicationAddress.trim().toLowerCase()),y.communicationAddress])))
const email=m=>!m||m===hash('')?null:mails.get(m)||'other@example.invalid'
const gridOwners=get('g709').map(({mail,...g})=>({...g,environment:'production',communication_email:email(mail)}))
const keys='messageFamily environment applicationReference subaddress communicationType communicationAddress partyId interchangePartyId partyIdQualifier partyIdResponsible interchangeIdQualifier ediCharset ediSyntax'.split(' ')
const rows=get('app709').map(x=>({actorId:String(x.t),edielId:x.i,name:x.name,legalName:null,market:x.m,countryCode:x.c,orgNumber:x.o,svkId:x.sv,eic:x.e,roles:x.r?x.r.split(','):[],routes:(x.p||[]).map(r=>Object.fromEntries(keys.map((k,i)=>[k,i===5?email(r[i]):r[i]])))}))
const snapshot=registryReviewSnapshot.parse({actors:rows,unidentified:[],snapshotHash:hash(JSON.stringify([rows,gridOwners])),gridOwners})
assert.equal(hash(file),'ce07a2c09f5ad8aa5cc6d73a499cb59d03f376e2536b19b4b4eeaadb80592016')
assert.equal(hash(fs.readFileSync(old+'app709.json')),'1547a8be00aa7177f2007e4a00d5ceddb55963dac8d7710e21b78e37a2a09a36')
assert.equal(hash(fs.readFileSync(old+'g709.json')),'5541f26b7ae88297c8e4c61c53d33ff082e12be88a94e02a774e0b94eb7e5554')
phase='candidate'
const plan=buildRegistryFileReview(actors,snapshot)
const verified=load('./registryFileReview').registryReviewPlan.parse(JSON.parse(JSON.stringify(plan)))
const review=load('./registryPublicationRecords').reviewedElectricityRecords
const archive={bytes:file,sourceSha256:hash(file),snapshotSha256:snapshot.snapshotHash,plan:verified}
const proposal=review(archive,snapshot)
const r=proposal.records,prodat=r.filter(a=>a.routes.some(t=>t.messageFamily==='PRODAT'))
assert.equal(new Set(r.map(a=>a.edielId)).size,r.length)
assert(r.every(a=>a.market==='EL'&&a.countryCode==='SE'&&!a.certificates.length))
assert(r.every(a=>!['91999','91100','50500','50600','50400','36880','40480'].includes(a.edielId)))
assert(!prodat.some(a=>['40100','40900','16405','44300','44600','52300','64920','10000'].includes(a.edielId)))
const {assessProductionGridOwnerSource:check}=load('./productionGridOwnerSource')
const one=i=>check(actors,i,'PRODAT')
const pick=(i,why)=>assert.deepEqual(one(i),{status:'held',reason:why})
for (const i of ['91100','91999'])pick(i,'test_actor')
for (const i of ['50500','50600','50400','36880','40480'])pick(i,'gas_only')
for (const i of ['40100','40900'])pick(i,'grid_owner_role_missing')
for (const i of ['16405','44300','44600','52300'])pick(i,'missing_route')
for (const i of ['64920','10000'])pick(i,'mandate_required')
for (const i of ['53100','53200'])assert.equal(one(i).status,'candidate')
phase='compare'
const prior=require('../xml762/routes.json')
assert.equal(prior.length,175)
const count=arr=>Object.fromEntries(Object.entries(Object.groupBy(arr,x=>x)).map(([k,v])=>[k,v.length]))
const priorResult=prior.map(({i,h,sub})=>{
 const m=one(i)
 if(m.status!=='candidate')return m.reason
 if(hash(m.route.communicationAddress.trim().toLowerCase())!==h)return 'mail'
 if((m.route.subaddress||'').trim().toUpperCase()!==sub) return 'sub'
 return 'same'
})
const families={}
for (const f of ['PRODAT','UTILTS'])families[f]=count(plan.publication.routes.filter(x=>x.family===f).map(x=>x.reason??x.status))
console.log(JSON.stringify({xmlRows:actors.length, prior:count(priorResult), records:r.length, owners:r.filter(a=>a.roles.includes('grid_owner')).length, families}))
phase='holds'
const {buildRegistryPublicationPlan:publish}=load('./registryPublicationPlan')
const own=snapshot.gridOwners.find(x=>x.company_id===null&&x.is_active&&prodat.some(a=>a.edielId===x.ediel_id))
assert(own)
for(const [label,extra] of [['inactive_owner',{is_active:false}],['duplicate_owner',{}]]){
 const freeze={...snapshot,gridOwners:[...snapshot.gridOwners.filter(x=>label!=='inactive_owner'||x!==own),{...own,...extra}]}
 const blocked=publish(actors,freeze).routes.filter(v=>v.edielId===own.ediel_id)
 assert.equal(blocked.length,2)
 assert(blocked.every(v=>v.status==='held'&&v.reason===label&&v.routeSha256===null))
}
assert.throws(()=>review({...archive,sourceSha256:'0'.repeat(64)},snapshot),/source_changed/)
assert.throws(()=>review(archive,{...snapshot,snapshotHash:'1'.repeat(64)}),/source_changed/)
assert.throws(()=>review({...archive,plan:{...verified,gas:99999}},snapshot),/plan_changed/)
const time=load('./registryReviewArchive').reviewAge
assert.equal(time('2026-12-27T15:52:55Z',Date.parse('2027-01-03T15:52:54Z')).warn,false)
assert.equal(time('2026-12-27T15:52:55Z',Date.parse('2027-01-03T15:52:55Z')).warn,true)
assert.equal(db,0)
console.log(JSON.stringify({status:'PASS',actorModules:cached.size,db,adverse:5,age:2}))
} catch(e){console.error('STOP',phase,e.code??e.name,e.stack?.match(/checks.cjs:\d+:\d+/)?.[0]??'');process.exitCode=1}
