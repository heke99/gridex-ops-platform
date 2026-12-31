const ts=require('typescript');
const config=ts.readConfigFile('focused.json',ts.sys.readFile)
if(config.error)throw Error(config.error.messageText)
const parsed=ts.parseJsonConfigFileContent(config.config,ts.sys,process.cwd())
if(parsed.errors.length)throw Error(JSON.stringify(parsed.errors))
const program=ts.createProgram(parsed.fileNames,parsed.options)
const diagnostics=[...program.getOptionsDiagnostics(),...program.getGlobalDiagnostics()]
for(const name of parsed.fileNames){
 const file=program.getSourceFile(name)
 if(!file)throw Error(name)
 if(file.isDeclarationFile)continue
 const errors=[...program.getSyntacticDiagnostics(file),...program.getSemanticDiagnostics(file)]
 console.log(name.slice(process.cwd().length+1),errors.length)
 diagnostics.push(...errors)
}
if(diagnostics.length){
 console.log(ts.formatDiagnostics(diagnostics,{getCanonicalFileName:f=>f,getCurrentDirectory:()=>process.cwd(),getNewLine:()=>'\n'}))
 process.exitCode=1
}
