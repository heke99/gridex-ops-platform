const ts = require('/tmp/gridex-bild536/node_modules/typescript')
const path = require('node:path')
const config=ts.readConfigFile('types.json', ts.sys.readFile)
if(config.error)throw Error('type config unreadable')
const c=ts.parseJsonConfigFileContent(config.config,ts.sys,process.cwd())
if(c.errors.length)throw Error('type config invalid')
const files = [...c.fileNames,path.resolve('work/app/admin/system-health/page.tsx')]
const p=ts.createProgram(files,c.options)
const diagnostics=[...p.getOptionsDiagnostics(),...p.getGlobalDiagnostics()]
for(const filename of files){
 const f=p.getSourceFile(filename)
 if(!f)throw Error('No file: '+filename)
 diagnostics.push(...p.getSyntacticDiagnostics(f),...p.getSemanticDiagnostics(f))
 console.log(path.relative(process.cwd(),filename))
}
if(diagnostics.length){
 console.error(ts.formatDiagnostics(diagnostics,{getCanonicalFileName:f=>f,getCurrentDirectory:()=>process.cwd(), getNewLine:()=>'\n'}))
 process.exit(1)
}
console.log('PASS 4/4 targeted, '+p.getSourceFiles().length+' files loaded, no emit')
