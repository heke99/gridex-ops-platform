const fs=require('node:fs'),crypto=require('node:crypto'),ts=require('typescript'),assert=require('node:assert/strict')
const old=__dirname+'/../xml708/'
const get=name=>JSON.parse(fs.readFileSync(old+name+'.json'))
const cached=new Map()
function load(name) {
 if(name==="server-only")return {}
 if(name==="@/lib/supabase/service")return {supabaseService:{rpc(){throw Error("outside")}}};if(name.endsWith("/registrySnapshotDiff"))return {};
 if(!name.startsWith('.')&&!name.startsWith('@/'))return require(name)
 const key=name.split('/').pop()
 if(cached.has(key))return cached.get(key)
 const {outputText}=ts.transpileModule(fs.readFileSync('lib/actor-registry/'+key+'.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}})
 const exports={};new Function('exports','require',outputText)(exports,load);cached.set(key,exports)
 return exports
}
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
const plan=buildRegistryFileReview(actors,snapshot)
const verified=load('./registryFileReview').registryReviewPlan.parse(JSON.parse(JSON.stringify(plan)))
const proposal=load('./registryPublicationRecords').reviewedElectricityRecords({bytes:file,sourceSha256:hash(file),snapshotSha256:snapshot.snapshotHash,plan:verified},snapshot)
const r=proposal.records,prodat=r.filter(a=>a.routes.some(t=>t.messageFamily==='PRODAT'))
assert.equal(new Set(r.map(a=>a.edielId)).size,r.length)
assert(r.every(a=>a.market==='EL'&&a.countryCode==='SE'&&!a.certificates.length))
assert(r.every(a=>!['91999','91100','50500','50600','50400','36880','40480'].includes(a.edielId)))
assert(!prodat.some(a=>['40100','40900','16405','44300','44600','52300','64920','10000'].includes(a.edielId)))
assert.equal(prodat.length,167)
const grid=r.filter(x=>x.roles.includes("grid_owner"))
const fields={orgNumber:"orgNumber",eic:"eic",svkId:"svkId"}
for(const [f,k] of Object.entries(fields)){
 const chosen=r.filter(x=>x[f])
 const changed=chosen.filter(x=>rows.some(y=>y.edielId===x.edielId&&y[k]&&x[f]!==y[k]))
 const cross=chosen.filter(x=>rows.some(y=>y.edielId!==x.edielId&&x[f]===y[k]))
 console.log(f,JSON.stringify({populated:chosen.length,changed:changed.length,cross:cross.length,duplicates:chosen.length-new Set(chosen.map(x=>x[f])).size}))
}
console.log(JSON.stringify({eligible:r.length,loaded:rows.length,owners:grid.length,certificates:r.flatMap(x=>x.certificates).length,gridNew:grid.filter(x=>!rows.some(y=>y.edielId===x.edielId&&y.roles.includes("grid_owner"))).length,nonOwnerNew:r.filter(x=>!grid.includes(x)&&!rows.some(y=>y.edielId===x.edielId)).length}))
const changed=grid.filter(x=>!rows.some(y=>y.edielId===x.edielId&&y.roles.includes("grid_owner")))
console.log('newOwnerIdentifiers',changed.map(x=>x.edielId).join(','))
const org=r.filter(x=>rows.some(y=>y.edielId!==x.edielId&&x.orgNumber===y.orgNumber))
console.log("multipleOrgs",org.length, "crossAlreadySelf",org.filter(x=>rows.some(y=>y.edielId===x.edielId&&x.orgNumber===y.orgNumber)).length,"differentExistingIdInScope",org.filter(x=>r.some(y=>y.edielId!==x.edielId&&x.orgNumber===y.orgNumber)).length)
const ownerIds=new Set(grid.map(x=>x.edielId))
console.log("changed gas status",grid.filter(x=>/\bgas(nät|nat)?\b/i.test([x.name,x.legalName].join(' '))).length,"stillOmittedOwnerRole",rows.filter(x=>x.roles.includes("grid_owner")&&!ownerIds.has(x.edielId)).length,"maxEic",r.filter(x=>x.eic&&rows.some(y=>y.edielId===x.edielId&&!y.eic)).length)
