const path=require("node:path"),fs=require("node:fs"),hash=require("node:crypto"),cp=require("node:child_process"),assert=require("node:assert/strict")
const root=process.cwd(),ts=require(path.join(root,"node_modules/typescript")),local=path.dirname(__dirname)
const sources=new Map()
for(const [folder,relative,variant] of [
 ...['productionAttestation.ts','productionReadiness.part-2.ts','productionReadiness.part-3.ts'].map(n=>["summary1164","lib/ediel/"+n,n]),
 ["reload1150","app/admin/ediel/actors/review/page.tsx","after.tsx"],
 ["reload1150","lib/actor-registry/registryReviewArchive.ts","after.ts"]
]){
 const src=cp.execFileSync('git',['--no-lazy-fetch','-C',local+'/save1048','show','8a50fbdc4:'+relative])
 const file=path.resolve(relative)
 if(fs.existsSync(file))assert.deepEqual(hash.createHash('sha256').update(src).digest('hex'),hash.createHash('sha256').update(fs.readFileSync(file)).digest('hex'),relative)
 const body=fs.readFileSync(path.join(local,folder,variant),'utf8')
 sources.set(file,body)
 console.log(relative,hash.createHash('sha256').update(body).digest('hex'))
}
const config=ts.readConfigFile('tsconfig.json',ts.sys.readFile)
assert(!config.error)
config.config.include=[]
config.config.files=[...sources.keys()]
config.config.compilerOptions.incremental=false
const parsed=ts.parseJsonConfigFileContent(config.config,ts.sys,root)
assert.equal(parsed.errors.length,0)
const host=ts.createCompilerHost(parsed.options)
const read=host.readFile,exists=host.fileExists
host.readFile=file=>sources.get(path.resolve(file))??read(file)
host.fileExists=file=>sources.has(path.resolve(file))||exists(file)
const program=ts.createProgram(parsed.fileNames,parsed.options,host)
const diags=[...program.getOptionsDiagnostics(),...program.getGlobalDiagnostics()]
for(const [name,body] of sources){
 const file=program.getSourceFile(name);assert(file&&file.text===body)
 const ds=[...program.getSyntacticDiagnostics(file),...program.getSemanticDiagnostics(file)]
 console.log(name.slice(root.length+1),ds.length)
 diags.push(...ds)
}
if(diags.length){
 console.log(ts.formatDiagnostics(diags,{getCanonicalFileName:f=>f,getCurrentDirectory:()=>root,getNewLine:()=>'\n'}))
 process.exitCode=1
}
