const ts = require('typescript'), fs = require('node:fs'),path=require('node:path')
const root='/tmp/gridex-bild536'
const {files,deps}=require('../sign1059/manifest.json')
const targets=[...files.map(r=>r.path),...Object.keys(deps).filter(f=>f.startsWith('lib/')&&f.endsWith('.ts')&&fs.existsSync('../sign1059/work/'+f)),'lib/customer-contracts/receiptPayment.ts']
const local=new Map(targets.map(f=>[root+'/'+f,path.resolve(fs.existsSync('work/'+f)?'work/'+f:'../sign1059/work/'+f)]))
const opts=ts.convertCompilerOptionsFromJson(JSON.parse(fs.readFileSync(root+'/tsconfig.json','utf8')).compilerOptions,root)
if(opts.errors.length) throw Error(opts.errors[0].messageText)
const options={...opts.options,pathsBasePath:root,noEmit:true,incremental:false,types:['node','react']}
const host=ts.createCompilerHost(options)
for(const name of ['readFile','fileExists','getSourceFile']) {
 const orig=host[name].bind(host)
 if(name==='getSourceFile')host[name]=(p,...args)=> local.has(p)?ts.createSourceFile(p,fs.readFileSync(local.get(p),'utf8'),options.target,true):orig(p,...args)
 else host[name]=(p,...args)=>orig(local.get(p)??p,...args)
}
const pg=ts.createProgram([...local.keys()],options,host)
let bad=0
for(const [p,f] of local){
 const sf=pg.getSourceFile(p)
 if (!sf||sf.text!==fs.readFileSync(f,'utf8'))throw Error(p)
 for(const d of [...pg.getSyntacticDiagnostics(sf),...pg.getSemanticDiagnostics(sf)]){
  bad++
  const at=d.start==null?null:sf.getLineAndCharacterOfPosition(d.start)
  console.log(path.relative(root,p),at?.line+1,d.code,ts.flattenDiagnosticMessageText(d.messageText,' ').slice(0,350))
 }
}
console.log(local.size,'files checked',bad,'errors')
process.exitCode=Number(!!bad)
