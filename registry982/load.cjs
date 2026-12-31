const fs=require('node:fs'),ts=require('typescript')
const name=__dirname+'/../isolated919/__tests__/helpers/fullCanonicalSchemaDatabase.ts'
let code=fs.readFileSync(name,'utf8')
code+='\nexport {UNHOSTED_OBJECTS,webhookSummaryFunction}'
const m={}
new Function('exports','require',ts.transpileModule(code,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText)(m,require)
let output=m.PLATFORM_STUBS_EXPORT+'\nset check_function_bodies = off;\n'+m.webhookSummaryFunction()+'\n'
for(const section of m.canonicalSchemaForPglite().split(/\n(?=--\n-- Name: )/)){
 const name=/^-- Name: (.*); Type: (.*); Schema:/m.exec(section)
 const label=name?name[2]+' '+name[1]:section.slice(0,80)
 if(!m.UNHOSTED_OBJECTS.some(p=>p.test(label)))output+=section+'\n'
}
process.stdout.write(output)
