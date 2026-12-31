'use strict'
// Invoke the immutable repository checker without checking out thousands of SQL files.
const {execFileSync}=require('node:child_process'),crypto=require('node:crypto'),assert=require('node:assert/strict')
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path')
const git=(args,input)=>execFileSync('git',['--no-lazy-fetch','-C','../issuer973',...args],{input,maxBuffer:64000000})
const ref='dfda71d92085248244c6e6764aa66c4e2e03eb20'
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
check('Original checker from dfda71d92, read-only virtual files from Git tree')
const hist='scripts/migration-history-manifest.additions.json'
data.set(hist,fs.readFileSync(hist))
for(const [n,h] of Object.entries(JSON.parse(fs.readFileSync('../renumber1033/append-only.json','utf8')).files)){
 assert(!data.has(dir+n))
 const b=fs.readFileSync('../renumber1033/'+n);assert.equal(sha(b),h);data.set(dir+n,b)
}
check('Original checker with 19 byte-exact SQL overlays and 1060 additions')
