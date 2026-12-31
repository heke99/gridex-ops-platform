const ts=require('/tmp/gridex-maintenance870/node_modules/typescript')
const fs=require('node:fs')
const assert=require('node:assert/strict')
const name='__tests__/first-mail-gate.test.ts'
const src=fs.readFileSync(name,'utf8')
const file=ts.createSourceFile(name,src,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS)
assert.deepEqual(file.parseDiagnostics,[])
const tests=file.statements.filter(s=>ts.isExpressionStatement(s)&&s.expression.getText(file).startsWith('it'))
assert.equal(tests.length,8)
let count=0
for(const s of tests){
 const call=s.expression
 assert(ts.isCallExpression(call))
 if(call.expression.getText(file)==='it'){count++;continue}
 const each=call.expression
 assert(ts.isCallExpression(each)&&each.expression.getText(file)==='it.each')
 const param=each.arguments[0]
 if(ts.isArrayLiteralExpression(param))count+=param.elements.length
 else{
  assert(param.getText(file)==='invalidInvitations')
  const rows=file.statements.filter(ts.isVariableStatement).flatMap(s=>s.declarationList.declarations).find(v=>v.name.getText(file)==='invalidInvitations')
  count+=rows.initializer.elements.length
 }
}
assert.equal(count,28)
console.log('TS',ts.version,'AST only, syntax OK. 8 test declarations expand to',count,'cases. No semantic type checking or runtime execution.')
