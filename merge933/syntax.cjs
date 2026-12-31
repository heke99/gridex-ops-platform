const ts=require('/tmp/gridex-legacy722/node_modules/typescript')
const fs=require('node:fs'),assert=require('node:assert/strict')
for (const name of process.argv.slice(2)){
 const file=ts.createSourceFile(name,fs.readFileSync(name,'utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TS)
 assert.equal(file.parseDiagnostics.length,0,name)
 let count=0
 function verify(node){
   if (ts.isObjectLiteralExpression(node)){
     const seen=new Set()
     for (const prop of node.properties){
       if(!ts.isPropertyAssignment(prop)||ts.isComputedPropertyName(prop.name))continue
       const key=prop.name.text
       assert(!seen.has(key),name+' duplicate '+key)
       seen.add(key);count++
     }
   }
   ts.forEachChild(node,verify)
 }
 verify(file)
 console.log('Parsed',name,count,'literal assignment names checked for duplicates')
}
