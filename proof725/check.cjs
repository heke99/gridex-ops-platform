const fs=require('node:fs'),crypto=require('node:crypto'),assert=require('node:assert/strict'),path=require('node:path')
const source=path.resolve('lib/actor-registry')
const ts=require(path.resolve('node_modules/typescript'))
const {createRequire}=require('node:module')
const rq=createRequire(path.join(source,'parseActorRegistryXml.ts'))
const read=x=>fs.readFileSync(path.join(__dirname,'../xml708',x))
const hash=x=>crypto.createHash('sha256').update(x).digest('hex')
const file=read('original.xml'), receipt=JSON.parse(read('receipt.json'))
assert.equal(hash(file),'ce07a2c09f5ad8aa5cc6d73a499cb59d03f376e2536b19b4b4eeaadb80592016')
assert.equal(receipt.sha256,hash(file))
const cache={}
function imp(name){
 if(name==='fast-xml-parser')return rq(name)
 const key=name.replace(/^\.\//,'')
 if(!['parseActorRegistryXml','productionGridOwnerSource','normalizeActor'].includes(key))throw Error('scope')
 if(!cache[key]){
  const {outputText,diagnostics}=ts.transpileModule(fs.readFileSync(path.join(source,key+'.ts'),'utf8'),{reportDiagnostics:true,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}})
  if(diagnostics?.length)throw Error('compile')
  cache[key]=new Function('exports','require',outputText+'\nreturn exports')({},imp)
 }
 return cache[key]
}
const actors=imp('./parseActorRegistryXml').parseActorRegistryXml(file.toString('utf8'))
const {assessProductionGridOwnerSource:assess}=imp('./productionGridOwnerSource')
const owners=actors.filter(a=>a.market==='EL'&&a.roles.includes('grid_owner'))
assert.equal(owners.length,175)
const ids=new Set(owners.map(a=>a.edielId));assert.equal(ids.size,175)
const stats=records=>Object.fromEntries([...new Set(records)].sort().map(key=>[key,records.filter(x=>x===key).length]))
const current=JSON.parse(read('route708.json'))
const rows=[]
for(const a of owners){
 const id=a.edielId,p=assess(actors,id,'PRODAT'),u=assess(actors,id,'UTILTS')
 const r=current.filter(x=>x.i===id)
 const match= p.status==='held'?p.reason:r.length===0?'new_or_missing':r.length>1?'multiple_profiles':
    r[0].mail!==hash(p.route.communicationAddress.trim().toLowerCase())?'different_email':
    (r[0].sub??'')!==(p.route.subaddress??'')?'different_subaddress':'source_matches_only'
 rows.push({id,p:p.reason||p.status,u:u.reason||u.status,match,sub:p.status==='candidate'&&!!p.route.subaddress})
}
const held=['91999','123456','50600','40480'].map(id=>[id,assess(actors,id,'PRODAT').reason])
assert(held.every(x=>!!x[1]))
const checked=current.map(x=>rows.find(y=>y.id===x.i)?.match||assess(actors,x.i,'PRODAT').reason||'other')
const report={source:hash(file),owners:owners.length,distinct:ids.size,old:current.length,p:stats(rows.map(x=>x.p)),u:stats(rows.map(x=>x.u)),withSub:rows.filter(x=>x.sub).length,matched:stats(checked),against175new:stats(rows.map(x=>x.match)),tests:held,asked:rows.filter(x=>['32800','30200','40400','30600','41700','42300','11800','51600','14300','38600','38800','39200','40800'].includes(x.id)).map(x=>[x.id,x.match])}
console.log(JSON.stringify(report))
fs.writeFileSync(path.join(__dirname,'scope.json'),JSON.stringify({rows,report}),{flag:'wx',mode:0o600})

