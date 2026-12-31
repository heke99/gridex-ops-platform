'use strict'
const fs=require('node:fs'),crypto=require('node:crypto'),assert=require('node:assert/strict')
Object.assign(process.env,{GIT_ALLOW_PROTOCOL:'',GIT_OPTIONAL_LOCKS:'0',GIT_NO_LAZY_FETCH:'1'})
process.chdir(__dirname)
const initial=fs.readFileSync('../plan1064/versions.cjs','utf8')
assert.equal(crypto.createHash('sha256').update(initial).digest('hex'),'26d158a62a0c08d9ff4c12899f3fee0961a2bed1f9821515189ef6a4c6c5047a')
const run=initial.split("check('Original checker from 8a50fbdc4,")[0]
new Function('require',run+`
const hist='scripts/migration-history-manifest.additions.json'
const src=fs.readFileSync('../plan1064/plan.json')
assert.equal(sha(src),'a8450069e102fed146cec2fb85af1c1af98093ba8ebe1bd6d7eab13c1ee11be8')
const prior=JSON.parse(src)
const delta=JSON.parse(fs.readFileSync('delta.json'))
assert.equal(prior.tree,ref)
assert.equal(delta.tree,ref)
assert.equal(prior.previewOnlyTreeWithoutDB01AndExports,delta.basePreview)
const prev=fs.readFileSync('../plan1064/'+hist)
assert.equal(sha(prev),prior.files.find(x=>x.path===hist).sha256)
const history=JSON.parse(prev)
for(const [k,v] of Object.entries(delta.append)) {
 assert(!Object.hasOwn(history.files,k))
 history.files[k]=v
}
const after=Buffer.from(JSON.stringify(history,null,2)+'\\n')
assert.equal(sha(after),delta.changes.find(x=>x.path===hist).sha256)
assert.equal(Object.keys(history.files).length,1063)
data.set(hist,after)
const overlays=[...prior.files.filter(r=>r.via[0]==='forward_sql'),...delta.changes.filter(r=>r.path.startsWith(dir))]
assert.equal(overlays.length,22)
for(const [i,row] of overlays.entries()) {
 assert.equal(Number(path.basename(row.path).slice(0,14)),20270120679277+i)
 assert(!data.has(row.path))
 const body=fs.readFileSync('../'+row.file)
 assert.equal(sha(body),row.sha256)
 assert.equal(history.files[path.basename(row.path)],row.sha256)
 data.set(row.path,body)
}
check('Original checker, 22 forward overlays with 1063 additions')
`)(require)
