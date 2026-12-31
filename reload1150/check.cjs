const assert=require('node:assert/strict'),ts=require('typescript'),React=require('react'),html=require('react-dom/server').renderToStaticMarkup
const src=p=>require('node:fs').readFileSync(p,'utf8')
const stop=()=>{throw Error('No action allowed')}
global.fetch=stop
const mods={'next/link':({href,children})=>React.createElement('a',{href},children),'react/jsx-runtime':require('react/jsx-runtime')}
function load(name,path=name.replace('@/','')+'.ts'){
 const {outputText,diagnostics}=ts.transpileModule(src(path),{fileName:path,reportDiagnostics:true,compilerOptions:{esModuleInterop:true,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}})
 assert.equal(diagnostics.length,0)
 const out={}
 new Function('require','exports',outputText)(p=>{assert(Object.hasOwn(mods,p),'Unexpected dependency '+p);return mods[p]},out)
 return mods[name]=out
}
const {z}=require('zod')
const uid=n=>'11500000-0000-4000-8000-'+String(n).padStart(12,'0')
const [owner,other,previewId,decisionId,receiptId]=[1,2,3,4,5].map(uid)
const sourceSha256='a'.repeat(64), snapshotSha256='b'.repeat(64), planSha256='c'.repeat(64)
const generatedAt='2026-12-27T15:52:55Z',receivedAt='2026-12-28T15:52:55Z',approvedAt='2026-12-28T16:52:55Z'
const meta={previewId,sourceSha256,snapshotSha256,planSha256,generatedAt}
const initial={...meta,receivedAt,reviewPlan:{rows:[],owners:[],flags:[],roleScope:{included:1},publication:{entries:[],routes:[]}}}
const file={...meta,decisionId,approvedAt,status:'file_approved',published:false}
const extra={previewId,decisionId,sourceSha256,receiptId}
const committed={...file,registerReadback:extra}
const read='ediel_read_registry_preview_v1',snap='ediel_registry_review_snapshot_v1',receipt='ediel_registry_file_decision_v1'
let args, hits=[], forbidden=[]
const service={rpc:async(name,parameters)=>{
  hits.push([name,parameters])
  if(![read,snap,receipt].includes(name)) {forbidden.push(name);stop()}
  if(parameters.p_actor_user_id!==owner || (name!==snap && parameters.p_preview_id!==previewId) || args.error===name)return {error:'denied'}
  if(name===read)return {data:initial}
  if(name===snap)return {data:{snapshotHash:args.drift?'e'.repeat(64):snapshotSha256}}
  return {data:args.raw}
}}
Object.assign(mods,{
 'server-only':{},'node:crypto':require('node:crypto'),zod:{z},
 '@/lib/supabase/service':{supabaseService:service},
 './parseActorRegistryXml':{parseActorRegistryXml:stop},
 './registryFileReview':{digest:z.string().regex(/^[a-f0-9]{64}$/),registryReviewPlan:z.unknown(),registryReviewSnapshot:z.unknown()},
 '@/lib/admin/guards':{requirePlatformAdminAccess:async()=>({roles:[args.role],userId:args.user})},
 'next/navigation':{redirect:path=>{throw Error('rejected '+path)}},
 './actions':{approveActorFile:stop,previewActorFile:stop},
 './ElectricityChangesPreview':{ElectricityChangesPreview:()=>React.createElement('span',null,'PREVIEW_AVAILABLE')},
})
load('@/lib/rbac/roleKeys','roleKeys.ts')
load('@/lib/actor-registry/registryReviewArchive','after.ts')
const page=load('page','after.tsx').default
let count=0
async function render(raw,options={}) {
 args={user:owner,role:'super_admin',drift:false,...options,raw}
 hits=[]
 const view=html(await page({searchParams:Promise.resolve({preview:args.id||previewId,error:args.urlError,
    userId:other,receiptId:uid(88),decisionId:uid(99),published:'true'})}))
 assert.ok(!view.includes(uid(88))&&!view.includes(uid(99))&&!view.includes(other))
 const expected=[[read,{p_actor_user_id:args.user,p_preview_id:args.id||previewId}],[snap,{p_actor_user_id:args.user}],[receipt,{p_actor_user_id:args.user,p_preview_id:args.id||previewId}]]
 assert.deepEqual(hits,expected.slice(0,args.user===other||args.id||args.error===read?1:args.error===snap?2:3))
 assert.deepEqual(forbidden,[])
 count++
 return view
}
const ok='Registerändringarna är sparade.', token='Registerkvitto ', retry='PREVIEW_AVAILABLE'
function negative(s,allowPreview=false) {
 assert(!s.includes(ok)&&!s.includes(token)&&!s.includes(receiptId))
 assert.equal(s.includes(retry),allowPreview)
}
async function run(){
 for(const drift of [false,true])for(const urlError of [undefined,'decision']){
   const view=await render(committed,{drift,urlError})
   assert(view.includes(ok)&&view.includes(token+receiptId)&&view.includes(decisionId))
   assert(!view.includes(retry)&&!view.includes('Ladda upp filen igen')&&!view.includes('Det gick inte att bekräfta beslutet'))
   assert.equal(await render(committed,{drift,urlError}),view)
 }
 negative(await render(null),true)
 negative(await render(file),true)
 negative(await render(file,{drift:true}))
 for(const drift of [false,true]){
   const h=await render({...file,registerReadback:{...extra,receiptId:null}},{drift})
   negative(h); assert(h.includes('Registerändringen kan inte bekräftas här'))
 }
 for(const error of [read,snap,receipt])negative(await render(committed,{error}))
 for(const opt of [{id:uid(77)},{user:other}]) {
   const s=await render(committed,opt)
   negative(s);assert(!s.includes(decisionId)&&!s.includes(sourceSha256))
 }
 for(const role of ['platform_admin','company_admin']){
   await assert.rejects(render(committed,{role}),/rejected/)
   assert.deepEqual(hits,[]); count++
 }
 for(const changed of [{published:true},{previewId:uid(12)},{sourceSha256:'d'.repeat(64)},{snapshotSha256:'d'.repeat(64)},
  {planSha256:'e'.repeat(64)},{decisionId:uid(6)},{generatedAt:receivedAt},{approvedAt:generatedAt},{status:'approved'}])
    negative(await render({...committed,...changed}))
 for(const changed of [{receiptId:'wrong'},{receiptId:undefined},{previewId:uid(43)},{decisionId:uid(66)},{sourceSha256:'f'.repeat(64)},
   {actorUserId:other},{published:true}])
    negative(await render({...file,registerReadback:{...extra,...changed}}))
 console.log('PASS',count,'isolated page reads incl retries and denied states, 0 write calls. Mock RPC only. No SQL or PG.')
}
run().catch(e=>{console.error(e);process.exitCode=1})
