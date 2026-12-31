const assert=require('node:assert/strict'),ts=require('typescript'),React=require('react'),html=require('react-dom/server').renderToStaticMarkup
const {execFileSync}=require('node:child_process'),tree='8a50fbdc4f251caf203ea21c61eefdb85f907fdc'
const src=p=>execFileSync('git',['--no-lazy-fetch','-C','../save1048','show',tree+':'+p],{encoding:'utf8'})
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
for(const p of ['rbac/roleKeys','admin/accessModel','admin/navigation','admin/businessNavigation','admin/adminPathAccess','ediel/security/issuerSourceReference'])load('@/lib/'+p)
const ctx={isPlatformAdmin:true,permissions:[],roles:['super_admin'],userId:'synthetic',companyId:null}
const actors='/admin/ediel/actors',xml=actors+'/review',owners='/admin/network-owners',trust='/admin/ediel/certificate-trust',ca=trust+'/platform'
function menu(mode,context=ctx){
 const groups=mods['@/lib/admin/navigation'].getAdminNavigationGroups({...context,mode})
 return mods['@/lib/admin/businessNavigation'].groupBusinessNavigation(groups,mode).flatMap(g=>g.items.map(i=>({...i,group:g.title}))).filter(i=>[actors,owners,trust,ca,xml].includes(i.href))
}
const platform=menu('platform_view'),company=menu('company_view')
assert.deepEqual(platform.map(x=>x.href).sort(),[actors,owners,ca].sort())
assert.deepEqual(company.map(x=>x.href),[trust])
assert.equal(menu('platform_view',{...ctx,isPlatformAdmin:false,roles:['company_admin']}).filter(i=>i.href!==trust).length,0)
for(const page of [actors,owners,xml,trust,ca]){
 const access=mods['@/lib/admin/adminPathAccess']
 assert.equal(access.findAdminPathPattern(page+'?preview=synthetic'),page)
 assert(src('app'+page+'/page.tsx').includes('export default'))
}
for(const r of [...platform,...company])console.log('MENU',r.group,r.label,r.href)
assert(src('app'+actors+'/page.tsx').includes('href="'+xml+'">Ladda upp och granska XML'))
assert(src('app'+owners+'/page.tsx').includes('canReview={access.roles.some(isPlatformSuperAdminRole)}'))
const network=load('network','components/admin/masterdata/ActorRegistryImportPanel.tsx').default
for(const canReview of [false,true])assert.equal(html(network({importRuns:[],canReview})).includes('href="'+xml+'"'),canReview)
let previewState=null,receipt=null,saved=null,drift=false,states=0
const id='11320000-0000-4000-8000-000000000001',next='11320000-0000-4000-8000-000000000002',sha='a'.repeat(64),at='2026-12-27T15:52:55Z'
const item={previewId:id,sourceSha256:sha,snapshotSha256:'b'.repeat(64),planSha256:'c'.repeat(64),generatedAt:at,receivedAt:at,
 reviewPlan:{rows:[],owners:[],flags:[],roleScope:{included:1},publication:{entries:[],routes:[]}}}
const readReview=async (u,k)=>{assert.equal(u,ctx.userId);assert.equal(k,id);return {item,drift,age:{hours:1,warn:false}}}
const readFileDecision=async ()=>{if(saved===undefined)throw Error('denied');return saved}
Object.assign(mods,{
 react:{...React,useActionState:()=>[states++===0?previewState:receipt,stop,false]},
 'next/navigation':{redirect:path=>{throw Error(path)}},
 '@/lib/admin/guards':{requirePlatformAdminAccess:async()=>ctx,requireAdminPageAccess:async()=>ctx,requirePlatformAdminActionAccess:async()=>ctx},
 '@/lib/actor-registry/registryReviewArchive':{readReview,readFileDecision,archiveReview:async(u,b)=>{assert.equal(u,ctx.userId);assert.equal(b.toString(),'<mock/>');return id},maxReviewBytes:16777216,approveReviewedFile:stop},
 './previewChangesAction':{previewChangesAction:stop},'./confirmChangesAction':{confirmChangesAction:stop}
})
const pag=(name,dir,p)=>load(name,'app'+dir+'/'+p+'.tsx')
load('./actions','app'+xml+'/actions.ts')
pag('./LegacyAutoHolds',xml,'LegacyAutoHolds')
pag('./ElectricityChangesPreview',xml,'ElectricityChangesPreview')
const page=pag('review',xml,'page').default
const view=async(preview=id)=>{states=0;return html(await page({searchParams:Promise.resolve({preview})}))}
const can='Godkänn filen och genomför registerändringarna',sim='Visa simulerade registerändringar',done='Registerändringarna är sparade.'
async function verify(){
 load('@/lib/admin/navigationMatch')
 mods['@/app/admin/navigation-mode/actions']={updateAdminNavigationPreference:stop}
 mods['next/navigation'].usePathname=()=>xml
 mods['next/navigation'].useRouter=()=>({prefetch:stop,push:stop})
 const sidebar=load('sidebar','components/admin/AdminSidebar.tsx')
 for(const [preferredMode,items] of [['company_view',company],['platform_view',platform]]){
   const menu=html(React.createElement(sidebar.default||sidebar.AdminSidebar,{...ctx,preferredMode}))
   for(const {href} of items){
     assert(menu.includes('href="'+href+'"'))
     assert(menu.includes('value="'+href+'"'))
   }
   console.log('PASS rendered desktop + mobile menu',preferredMode)
 }
 const form=new FormData()
 form.set('source',new File(['<mock/>'],'companies.xml'))
 await assert.rejects(mods['./actions'].previewActorFile(form),e=>e.message===xml+'?preview='+id)
 const entry=await view(null)
 assert(!entry.includes(sim)&&entry.includes('Spara och jämför'))
 assert((await view()).includes(sim));assert(!(await view()).includes(can))
 const result={previewId:id,sourceSha256:sha,effects:[],approval:{reference:'synthetic',legacy:[],previous:[],hasPrevious:false}}
 previewState={requestedId:id,result:{...result,previewId:next}}
 const other=await view()
 assert(other.includes(xml+'?preview='+next)&&!other.includes(can))
 previewState={requestedId:id,result}
 const displayed=await view()
 assert(displayed.includes(can)&&displayed.includes('name="reviewed"'))
 previewState=null
 const reload=await view()
 assert(reload.includes(sim)&&!reload.includes(can))
 console.log('PASS synthetic XML upload redirect, entry, matching simulation, updated preview, reload resets decision form')
 previewState={requestedId:id,result};receipt={receipt:'synthetic-registry-receipt'}
 const applied=await view()
 assert(applied.includes(done)&&applied.includes(receipt.receipt))
 saved={approvedAt:at,decisionId:'synthetic-file-receipt'}
 receipt=null;previewState=null
 for(drift of [false,true]){
   const after=await view()
   assert(after.includes(saved.decisionId)&&!after.includes('synthetic-registry-receipt')&&!after.includes(done))
   assert.equal(after.includes(sim),!drift)
   assert.equal(after.includes('Registret har ändrats. Ladda upp filen igen'),drift)
   console.log('REPRO after publication reload: file receipt only, source drift',drift,'simulation available',!drift)
 }
 drift=false;saved=undefined
 const unreadable=await view()
 assert(unreadable.includes('Filbeslutet kan inte bekräftas')&&!unreadable.includes(sim))
 ctx.roles=['platform_admin']
 await assert.rejects(view(),e=>e.message===actors)
 ctx.roles=['super_admin']
 console.log('PASS unreadable decision and non-superadmin cannot simulate')
}
verify().then(issuerPath).catch(e=>{console.error(e);process.exitCode=1})
async function issuerPath(){
 const source=src('lib/ediel/security/issuerReview.ts').match(/source:'(Expisoft AB, offentlig rot[^']+)'/)[1]
 const issuer={reviewId:'v3:'+sha,name:'Expisoft AB · EDIEL CA v3',root:{subject:'synthetic',issuer:'synthetic',sha256:sha,
    source:'https://mock.invalid/cert',validFrom:'2000-01-01',validTo:'2099-12-31'},intermediates:[],crlSources:['https://mock.invalid/list'],
    original:{source,sha256:sha,count:2,heldCopies:1},blockedReason:null,decision:null}
 let current=null
 Object.assign(mods,{
  '@/lib/ediel/security/trustAdmin':{readTrustAdminOverview:async()=>null},
  '@/lib/ediel/security/crl/crlAlarmText':{},'./actions':{},
  '@/lib/ediel/security/issuerReview':{platformIssuerOverview:async user=>{assert.equal(user,ctx.userId);return [
    {name:issuer.name,issuer,previous:[]},{name:'Steria AB · EDIEL CA v2',issuer:null,previous:[]}] }},
  './issuer-actions':{approveIssuerAction:stop,revokeIssuerAction:stop},
  'node:crypto':require('node:crypto'),
  '@/lib/ediel/security/platformTrustAdmin':{platformTrustOverview:async()=>null},
  './RecipientCheckPanel':()=>null,'./PublicationForm':stop
 })
 const bridge=pag('bridge',trust,'page').default
 for(const companyId of [null,'example']){
   ctx.companyId=companyId
   assert(html(await bridge()).includes('href="'+ca+'"'))
 }
 ctx.companyId=null
 pag('./IssuerReview',ca,'IssuerReview')
 const panel=pag('panel',ca,'IssuerPanel').default
 mods['./IssuerPanel']=()=>current
 const page=pag('platform',ca,'page').default
 async function render(){
   current=await panel()
   return html(await page({searchParams:Promise.resolve({})}))
 }
 const decision='Godkänn utfärdaren för alla bolag'
 for(const reload of [false,true]){
   const ready=await render()
   assert(ready.includes('Steria AB · EDIEL CA v2')&&ready.includes('Roten eller spärrlistan kunde inte kontrolleras'))
   assert(ready.includes('Kontrollerad mot originalleveransen')&&ready.includes('Fingeravtrycken stämmer.'))
   const button=ready.match(/<button[^>]*>Godkänn utfärdaren för alla bolag<\/button>/g)
   assert.equal(button?.length,1)
   assert(!/\sdisabled(?:[=> ]|$)/.test(button[0]))
   assert(!/<fieldset[^>]*\sdisabled(?:[=> ]|$)/.test(ready))
   console.log('PASS mock v3 verified + v2 unavailable, one enabled v3 decision, reload',reload)
 }
 issuer.original=null;issuer.blockedReason='synthetic P12 mismatch'
 assert(!(await render()).includes(decision))
 issuer.blockedReason=null;issuer.decision={id:'mock-receipt',approvedAt:at,approvedBy:'Synthetic',fingerprint:sha,source,revocation:null}
 const prior=await render()
 assert(prior.includes('Beslutet fattades av Synthetic')&&prior.includes(sha)&&prior.includes(source)&&!prior.includes(decision))
 issuer.decision.revocation={revokedAt:at,revokedBy:'Synthetic'}
 const revoked=await render()
 assert(revoked.includes('Återkallad av Synthetic')&&!revoked.includes(decision))
 console.log('PASS no v3 action with blocked source, existing receipt or revocation; no actual approval or platform call')
}
