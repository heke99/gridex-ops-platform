const fs=require('node:fs'),path=require('node:path')
const assert=require('node:assert/strict')
const ts=require('typescript')
const root=path.resolve('work')
const {files,deps}=require('./manifest.json')
const modules=[...files.map(f=>f.path),...Object.keys(deps).filter(f=>f.endsWith('.ts')&&fs.existsSync('work/'+f))]
let seen=false
for(const p of modules){
 const src=ts.createSourceFile(p,fs.readFileSync(path.join(root,p),'utf8'),ts.ScriptTarget.Latest,true,p.endsWith('.tsx')?ts.ScriptKind.TSX:ts.ScriptKind.TS)
 const imports=src.statements.filter(s=>ts.isImportDeclaration(s)||ts.isExportDeclaration(s)).map(s=>s.moduleSpecifier?.text).filter(id=>id?.startsWith('./'))
 for(const id of imports){
  const target=path.resolve(root,path.dirname(p),id)
  const ext=['.ts','.tsx','/index.ts','/index.tsx'].find(ext=>fs.existsSync(target+ext))
  if(ext?.startsWith('/index.')){
   console.log(p,id,'=>',path.relative(root,target+ext))
   if(p==='lib/email/emailOutbox.ts'&&id==='./providers'){
    assert.equal(target+ext,path.join(root,'lib/email/providers/index.ts'))
    assert(fs.readFileSync('work/__tests__/signature-email-dispatch.test.ts','utf8').includes("vi.mock('@/lib/email/providers',"))
    seen=true
   }
  }
 }
}
assert(seen)
console.log('PASS imports',modules.length)
