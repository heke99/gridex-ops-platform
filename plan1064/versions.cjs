'use strict'
// Invoke the immutable repository checker without checking out thousands of SQL files.
const {execFileSync}=require('node:child_process'),crypto=require('node:crypto'),assert=require('node:assert/strict')
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path')
const git=(args,input)=>execFileSync('git',['--no-lazy-fetch','-C','../save1048',...args],{input,maxBuffer:64000000})
const ref='8a50fbdc4f251caf203ea21c61eefdb85f907fdc'
const sha=data=>crypto.createHash('sha256').update(data).digest('hex')
const script=git(['cat-file','blob',ref+':scripts/check-migration-versions.cjs'])
assert.equal(sha(script),'10e82db6c58e944cd8c01750794392fcba8caf3d7953972f60f87278a4788d35')
const dir='supabase/migrations/', root=process.cwd(), local=f=>path.relative(root,f)
const names=git(['ls-tree','-r',ref,'supabase/migrations/','scripts/']).toString('utf8').trim().split('\n').map(l=>l.split('\t'))
 .filter(([,n])=>n.startsWith(dir)||/^scripts\/migration-history-manifest.*\.json$/.test(n))
const objects=git(['cat-file','--batch'],names.map(([info])=>info.split(' ')[2]+'\n').join(''))
const data=new Map()
let at=0
for(const [info,name] of names){
 const end=objects.indexOf(10,at)
 const [oid,type,bytes]=objects.toString('utf8',at,end).split(' ')
 assert.equal(type,'blob')
 assert.equal(info,'100644 blob '+oid)
 at=end+1; data.set(name,objects.subarray(at,at+Number(bytes)))
 at+=Number(bytes);assert.equal(objects[at++],10)
}
assert.equal(at,objects.length)
const overlay=Object.freeze({
 existsSync:f=>data.has(local(f)),
 readFileSync:(f,encoding)=>{const b=data.get(local(f));assert(b,local(f));return encoding?b.toString(encoding):b},
 readdirSync:f=>{assert.equal(local(f),'supabase/migrations');return [...data.keys()].filter(n=>n.startsWith(dir)).map(n=>n.slice(dir.length)).sort()}
})
function check(title){
 const modules={crypto,path,fs:overlay}
 console.log(title)
 vm.runInNewContext(script.toString('utf8'),{console,Buffer,process:{cwd:()=>root,exit:n=>{throw Error('integrity '+n)}},require:name=>{assert(Object.hasOwn(modules,name));return modules[name]}})
}
check('Original checker from 8a50fbdc4, read-only virtual files from Git tree')
const hist='scripts/migration-history-manifest.additions.json'
const plan=JSON.parse(fs.readFileSync('plan.json','utf8'))
assert.equal(plan.tree,ref)
data.set(hist,fs.readFileSync(hist))
const migrated=plan.files.filter(r=>r.via[0]==='forward_sql')
assert.equal(migrated.length,20)
for(const row of migrated) {
 assert(!data.has(row.path))
 const body=fs.readFileSync('../'+row.file)
 assert.equal(sha(body),row.sha256)
 data.set(row.path,body)
}
assert.equal(Object.keys(JSON.parse(data.get(hist)).files).length,1061)
check('Original checker with 20 byte-exact SQL overlays and 1061 additions')
