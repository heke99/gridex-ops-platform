const assert = require("node:assert/strict")
const path=require("node:path"),fs=require("node:fs"),hash=require("node:crypto"),cp=require("node:child_process")
const root='/tmp/gridex-maintenance870',ts=require(root+'/node_modules/typescript'),gitRoot=path.resolve('../save1048')
const rev='8a50fbdc4f251caf203ea21c61eefdb85f907fdc'
const git=(...args)=>cp.execFileSync('git',['--no-lazy-fetch','-C',gitRoot,...args],{maxBuffer:12*1024*1024})
const src='lib/ediel/verifiedGridOwnerRoutes.ts'
const sha=(body)=>hash.createHash('sha256').update(body).digest('hex')
const tree=new Map(git('ls-tree','-r',rev,'lib','app','components','types','supabase/database.types.ts','docs/ediel','tsconfig.json','package.json').toString().trim().split('\n').map(l=>[l.split('\t')[1],l.split('\t')[0].split(' ')[2]]))
const dirs=new Set()
for (const name of tree.keys()){
 let d=path.dirname(name)
 while(d!=='.'&&!dirs.has(d)){dirs.add(d);d=path.dirname(d)}
}
const row=file=>path.relative(root,path.resolve(root,file)),internal=r=>r&&!r.startsWith('..')&&r!=='node_modules'&&!r.startsWith('node_modules/')
let extra=0,total=0
function content(r){
 let source=fs.existsSync(path.resolve(root,r))?fs.readFileSync(path.resolve(root,r)):null
 const matches=()=>source&&hash.createHash('sha1').update('blob '+source.length+'\0').update(source).digest('hex')===tree.get(r)
 if(!matches()){extra++;source=git('cat-file','blob',tree.get(r))}
 assert(matches())
 total++
 return source.toString()
}
const files=new Map([["lib/routes/routeDecisionEngine.ts","v4/routeDecisionEngine.ts"],["lib/ediel/config.ts", "../toggle1176/config.ts"], ["app/admin/ediel/routes/actions.ts", "../toggle1176/candidate.ts"], ["app/admin/ediel/routes/legacy/page.tsx", "../toggle1176/page.tsx"], ["lib/ediel/outbox/routeContract.ts", "v4/routeContract.ts"], ["lib/ediel/flows/routeDecisionContext.ts", "v4/routeDecisionContext.ts"], ["lib/ediel/verifiedGridOwnerRoutes.ts", "../switch1172/v2/verifiedGridOwnerRoutes.ts"], ["lib/ediel/productionAttestation.ts", "../capsule1168/roles/lib/ediel/productionAttestation.ts"], ["lib/ediel/productionReadiness.part-3.ts", "../capsule1168/roles/lib/ediel/productionReadiness.part-3.ts"], ["lib/ediel/productionReadiness.part-2.ts", "../capsule1168/roles/lib/ediel/productionReadiness.part-2.ts"], ["app/admin/ediel/actors/review/page.tsx", "../capsule1168/receipt/app/admin/ediel/actors/review/page.tsx"], ["lib/actor-registry/registryReviewArchive.ts", "../capsule1168/receipt/lib/actor-registry/registryReviewArchive.ts"]].map(([key,v])=>[key,fs.readFileSync(v,'utf8')]))
const config=JSON.parse(content('tsconfig.json'))
const lock=JSON.parse(git('show',rev+':package-lock.json')).packages
for(const pkg of ['zod','typescript']){
 const v=require(root+'/node_modules/'+pkg+'/package.json').version
 assert.equal(v,lock['node_modules/'+pkg].version)
 console.log(pkg,v)
}
config.include=[]
config.files=Array.from(files.keys())
config.compilerOptions.incremental=false
const parsed=ts.parseJsonConfigFileContent(config,ts.sys,root)
assert.equal(parsed.errors.length,0);assert(parsed.options.strict&&parsed.options.noEmit)
const host=ts.createCompilerHost(parsed.options)
const read=host.readFile,exists=host.fileExists,dir=host.directoryExists
host.getCurrentDirectory=()=>root
host.readFile=file=>{const r=row(file);return files.has(r)?files.get(r):internal(r)?tree.has(r)?content(r):undefined:read(file)}
host.fileExists=file=>{const r=row(file);return internal(r)?tree.has(r):exists(file)}
host.directoryExists=file=>{const r=row(file);return internal(r)?dirs.has(r):dir(file)}
const program=ts.createProgram(parsed.fileNames,parsed.options,host)
const diags=[...program.getOptionsDiagnostics(),...program.getGlobalDiagnostics()]
for(const [fileName,body] of files.entries()){
 const file=program.getSourceFile(path.resolve(root,fileName))
 assert(file&&file.text===body)
 const ds=[...program.getSyntacticDiagnostics(file),...program.getSemanticDiagnostics(file)]
 console.log('target',fileName,sha(body),'git',rev,'git-verified reads',total,'incl Git overlay',extra,'diagnostics',ds.length)
 diags.push(...ds)
}
if(diags.length){
 console.log(ts.formatDiagnostics(diags,{getCanonicalFileName:f=>f,getCurrentDirectory:()=>root,getNewLine:()=>'\n'}))
 process.exitCode=1
}
