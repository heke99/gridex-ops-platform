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
assert.equal(hash(file),'ce07a2c09f5ad8aa5cc6d73a499cb59d03f376e2536b19b4b4eeaadb80592016')
const actors=load('./parseActorRegistryXml').parseActorRegistryXml(file.toString('utf8'))
const snapshot=registryReviewSnapshot.parse(JSON.parse(fs.readFileSync(0,'utf8')))
const plan=buildRegistryFileReview(actors,snapshot)
const verified=load('./registryFileReview').registryReviewPlan.parse(JSON.parse(JSON.stringify(plan)))
const proposal=load('./registryPublicationRecords').reviewedElectricityRecords({bytes:file,sourceSha256:hash(file),snapshotSha256:snapshot.snapshotHash,plan:verified},snapshot)
const records=proposal.records
assert(records.every(a=>a.market==='EL'&&a.countryCode==='SE'&&!a.certificates.length))
assert(records.every(a=>!['91999','91100','50500','50600','50400','36880','40480'].includes(a.edielId)))
process.stdout.write(JSON.stringify({plan:verified,records}))
