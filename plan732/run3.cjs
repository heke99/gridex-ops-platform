const fs=require('node:fs'),crypto=require('node:crypto'),ts=require('typescript'),assert=require('node:assert/strict')
const old=__dirname+'/../xml708/'
const get=name=>JSON.parse(fs.readFileSync(old+name+'.json'))
const cached=new Map()
function load(name) {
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
const file=fs.readFileSync(old+'original.xml')
assert.equal(hash(file),get('receipt').sha256)
const actors=load('./parseActorRegistryXml').parseActorRegistryXml(file.toString('utf8'))
const mails=new Map(actors.flatMap(x=>x.routes.map(y=>[hash(y.communicationAddress.trim().toLowerCase()),y.communicationAddress])))
const email=m=>!m||m===hash('')?null:mails.get(m)||'other@example.invalid'
const gridOwners=get('g709').map(({mail,...g})=>({...g,environment:'production',communication_email:email(mail)}))
const keys='messageFamily environment applicationReference subaddress communicationType communicationAddress partyId interchangePartyId partyIdQualifier partyIdResponsible interchangeIdQualifier ediCharset ediSyntax'.split(' ')
const rows=get('app709').map(x=>({actorId:String(x.t),edielId:x.i,name:x.name,legalName:null,market:x.m,countryCode:x.c,orgNumber:x.o,svkId:x.sv,eic:x.e,roles:x.r?x.r.split(','):[],routes:(x.p||[]).map(r=>Object.fromEntries(keys.map((k,i)=>[k,i===5?email(r[i]):r[i]])))}))
const snapshot=registryReviewSnapshot.parse({actors:rows,unidentified:[],snapshotHash:hash(JSON.stringify([rows,gridOwners])),gridOwners})
const p=buildRegistryFileReview(actors,snapshot)
const importer=load('./importActorRegistry')
assert.equal(importer.decodeRegistryUpload(file,'companies_xml'),new TextDecoder('utf-8',{fatal:true}).decode(file))
assert.equal(hash(file),'ce07a2c09f5ad8aa5cc6d73a499cb59d03f376e2536b19b4b4eeaadb80592016')
const {normalizeEdielId,normalizeOrgNumber}=load('./normalizeActor')
const {actors:candidates,scope}=importer.scopeActorRegistryImport(actors)
const electricity=candidates.filter(x=>x.market==='EL')
const state={}
for (const actor of electricity){
 const edielId=normalizeEdielId(actor.edielId)
 const org=normalizeOrgNumber(actor.orgNumber)
 const before=rows.filter(x=>x.edielId===edielId)
 const reason=tag=>{state[tag]=(state[tag]||0)+1}
 if (actor.raw.heldAmbiguousSecondaryIdentifiers) reason('secondary')
 if (actor.raw.importRoleScope) reason('roleSubset')
 if (actor.certificates.length)reason('hasCert')
 if (!actor.countryCode || !actor.market || !edielId || !(org||actor.raw.declaredOrgNumber)) { reason('noOrgCheck');continue }
 if(new Set(before.map(x=>x.actorId)).size>1){reason('ambiguousId');continue}
 const resolved=importer.xmlRegistryOrgNumber(org,actor.raw.declaredOrgNumber,before[0]?.orgNumber)
 if(resolved.conflict){reason('conflict');continue}
 reason(before[0]?.orgNumber?'matches':'noExistingOrg')
}
const scopedIds=new Set(electricity.map(a=>a.edielId))
const patch=p.rows.filter(r=>r.after.length&&!scopedIds.has(r.id))
const {isProductionTestActor}=load('./productionGridOwnerSource')
const test=electricity.filter(x=>isProductionTestActor(x.edielId,x.name)||isProductionTestActor(x.edielId,x.legalName)).length
const testRows=electricity.filter(x=>isProductionTestActor(x.edielId,x.name)||isProductionTestActor(x.edielId,x.legalName)).map(x=>[x.edielId,x.roles])
const roles=xs=>Object.fromEntries(['grid_owner','balance_responsible','electricity_supplier'].map(role=>[role,xs.filter(a=>a.roles.includes(role)).length]))
assert.equal(actors.length,720);assert.equal(electricity.length,413);assert.equal(test,3);assert.equal(patch.length,261)
for (const [id] of testRows)assert.ok(p.rows.find(r=>r.id===id&&r.holds.includes('Testpost')))
console.log(JSON.stringify({testRows,el:roles(electricity),gas:roles(candidates.filter(a=>a.market==='GAS')),missingSecondary:electricity.filter(a=>a.raw.heldAmbiguousSecondaryIdentifiers).map(a=>[a.edielId,Object.keys(a.raw.heldAmbiguousSecondaryIdentifiers)]),multiMarket:[...new Set(electricity.map(a=>a.edielId))].filter(id=>actors.some(a=>a.edielId===id&&a.market==='GAS')).length}))
