const ts=require('/tmp/gridex-legacy722/node_modules/typescript')
const assert=require('node:assert/strict')
const {states,helpers}=JSON.parse(require('node:fs').readFileSync(0,'utf8'))
function parse(name, text) {
 const result=ts.createSourceFile(name,text,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS)
 assert.equal(result.parseDiagnostics.length,0,name)
 return result
}
function properties(object,source) {
 const keys=[]
 for(const item of object.properties){
   if(ts.isPropertyAssignment(item)||ts.isShorthandPropertyAssignment(item)) {
     assert(!ts.isComputedPropertyName(item.name),source)
     keys.push(item.name.text)
   } else if(ts.isSpreadAssignment(item)) {
     const x=item.expression
     if(ts.isIdentifier(x)) {
       assert(Object.hasOwn(imported,x.text),x.text)
       keys.push(...imported[x.text])
     } else {
       assert(ts.isCallExpression(x)&&x.expression.getText()==='each',item.getText())
       for(const entry of x.arguments.slice(1)){assert(ts.isStringLiteral(entry));keys.push(entry.text)}
     }
   } else throw Error(item.getText())
 }
 assert.equal(new Set(keys).size,keys.length,source+' duplicate key '+keys.find((k,i)=>keys.indexOf(k)!==i))
 return keys
}
function sorted(values) {return [...values].sort()}
const imported={}
for(const [name,text] of Object.entries(helpers)){
 const file=parse(name,text)
 const obj=file.statements.filter(ts.isVariableStatement).flatMap(x=>[...x.declarationList.declarations]).find(x=>x.name.getText()===name)
 imported[name]=properties(obj.initializer,name)
}
function inspect(group,files) {
 const checks=[],tests=[],sets={}
 for(const [name,text] of Object.entries(files)){
  const file=parse(name,text)
  function visit(n) {
    if(ts.isCallExpression(n)){
     if(n.expression.getText()==='expect') {
       let p=n
       while(ts.isPropertyAccessExpression(p.parent)||ts.isCallExpression(p.parent)&&p.parent.expression===p)p=p.parent
       checks.push(name+' '+p.getText())
     }
     if(n.expression.getText()==='it'||n.expression.getText().startsWith('it.each('))tests.push(name+' '+n.arguments[0].getText())
    }
    if(ts.isObjectLiteralExpression(n)) {
     const keys=n.properties.filter(ts.isPropertyAssignment).filter(p=>!ts.isComputedPropertyName(p.name)).map(p=>p.name.text)
     assert.equal(keys.length,new Set(keys).size,name)
    }
    if(ts.isVariableDeclaration(n)&&['CASES','CROSS_COMPANY','WEAK_CONTROL','WITHOUT_ID'].includes(n.name.getText())) {
     const key=n.name.getText()
     sets[key]=properties(n.initializer,key)
    }
    ts.forEachChild(n,visit)
  }
  visit(file)
 }
 assert.equal(Object.keys(sets).length,4)
 assert.equal(new Set(tests).size,tests.length)
 console.log(group,checks.length,'expect calls',tests.length,'test declarations',Object.entries(sets).map(([k,v])=>k+'='+v.length).join(' '))
 return {expect:checks,tests,...sets}
}
const reports=Object.fromEntries(Object.entries(states).map(([k,v])=>[k,inspect(k,v)]))
for(const key of Object.keys(reports.base)){
 for(const [pre,into] of [['pre','both'],['withrpc','all']]){
   const all=[...reports[pre][key],...reports.a[key]]
   for(const base of reports.base[key]){
      const i=all.indexOf(base)
      assert(i>=0)
      all.splice(i,1)
   }
   assert.deepEqual(sorted(all),sorted(reports[into][key]),key)
 }
}
console.log('Exact union of expect calls, it and it.each titles, CASES including imported keys, and three exception sets.')
