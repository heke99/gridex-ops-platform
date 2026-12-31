const ts=require('/tmp/gridex-maintenance870/node_modules/typescript')
const fs=require('node:fs')
const assert=require('node:assert/strict')
const {execFileSync}=require('node:child_process')
const rev='75b659c47d3d8d66a7e65bc20f0a041cb54a0c98'
console.log('TS',ts.version,'AST only. No semantic type checking or runtime tests.')
for(const path of fs.readdirSync('../fixt1053/__tests__')){
 const name='__tests__/'+path
 function collect(src){
  const file=ts.createSourceFile(name,src,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS)
  assert.deepEqual(file.parseDiagnostics,[])
  const arr=[]
  function visit(n){
   if(ts.isCallExpression(n)){
    if(n.expression.getText(file)==='it') arr.push([n.getText(file),1])
    else if(ts.isCallExpression(n.expression)&&n.expression.expression.getText(file)==='it.each'){
     let param=n.expression.arguments[0]
     while(ts.isAsExpression(param))param=param.expression
     assert(ts.isArrayLiteralExpression(param),param.getText(file))
     arr.push([n.getText(file),param.elements.length])
    }
   }
   ts.forEachChild(n,visit)
  }
  visit(file)
  return arr
 }
 const old=collect(execFileSync('git',['--no-lazy-fetch','-C','../issuer973','cat-file','blob',rev+':'+name],{encoding:'utf8'}))
 const prev=collect(fs.readFileSync('../fixt1053/'+name,'utf8'))
 const now=collect(fs.readFileSync('work/'+name,'utf8'))
 assert.deepEqual(now.slice(0,prev.length),prev)
 const count=arr=>arr.reduce((s,n)=>s+n[1],0)
 assert.deepEqual(now.slice(0,old.length),old)
 assert.equal(count(now)-count(old),path.startsWith('ops')?6:23)
 console.log(path,'syntax OK. Original declarations byte-identical:',old.length,'Original cases:',count(old),'Current cases:',count(now))
}
