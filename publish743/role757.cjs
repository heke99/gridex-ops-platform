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
for(const a of actors.filter(a=>['50500','50600','91999','32800'].includes(a.edielId))) console.log(a.edielId,a.market,a.roles,a.routes.filter(r=>r.environment==='production').map(r=>r.messageFamily).join(','))
