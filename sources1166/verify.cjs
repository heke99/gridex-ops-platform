'use strict'
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const cp=require('node:child_process'),crypto=require('node:crypto')
const sha=x=>crypto.createHash('sha256').update(x).digest('hex')
const tree='8a50fbdc4f251caf203ea21c61eefdb85f907fdc'
const stage=process.argv[2]
assert(['normal','other','negative'].includes(stage))
const sourcePins=Object.fromEntries(fs.readFileSync('frozen.sha256','utf8').trim().split('\n').map(l=>[l.slice(66),l.slice(0,64)]))
const originals={
 'productionAttestation.ts':'b23f8cab67c32a310ece21d897bdeddac3c781c2ef8cbbb19250105b6df85d1e',
 'productionReadiness.part-2.ts':'50bfbd795c3a91c4706fcd65b8903f9be677861571c7e85f6da01edc29d818f8',
 'productionReadiness.part-3.ts':'5cca4d2b2ddf6d02657ffe49a7e11792151013733b6e5f73ea3f9396e412c5bf'
}
const effective={
 'productionAttestation.ts':'8820212d427b14f963c930f2abc4b0cd3f20f4f50287a562c3ed53128d561b8e',
 'productionReadiness.part-2.ts':'641c2155439135432b6af9316c06a46051eab887e40ad8d3222f55fa28b81533',
 'productionReadiness.part-3.ts':'9f3a869290b6c34bea6a0cb5ab753795aa7214a5b1ecf3504c8d6aa16c89873a'
}
const gitNames={},blobs={},compiled={},localReads=[],requested={}
const pinned=(filename,enc)=>{
 assert(Object.hasOwn(sourcePins,filename),filename)
 const b=fs.readFileSync(filename)
 assert.equal(sha(b),sourcePins[filename],filename)
 return enc?b.toString(enc):b
}
const source=pinned('../summary1164/export.cjs','utf8')
assert.equal(sha(source),'d5178bc8fa6f3e69c4a461934b0dce67a0710a9efbbc0736bbd25c480138888c')
const running=stage==='negative'?pinned('../summary1164/negatives.cjs','utf8'):stage==='normal'?source:source.replace("sub:reverse?null:'SCH'","sub:reverse?'SCH':null")
if(stage==='other')assert.equal(running.replace("sub:reverse?'SCH':null","sub:reverse?null:'SCH'"),source)
let output=false
const interceptedFiles={
 readFileSync(n,enc){
   if(Object.hasOwn(effective,n)){
     const code=pinned('../summary1164/'+n,enc)
     assert.equal(sha(code),effective[n]);assert.equal(enc,'utf8')
     localReads.push(n)
     return code
   }
   if(n==='export.cjs'||n==='predicates.sql')return pinned('../summary1164/'+n,enc)
   assert.equal(n,'../choice1160/v3/productionAttestation.ts')
   assert.equal(enc,undefined)
   return pinned(n)
 },
 writeFileSync(n,b,o){
   assert.equal(n,'export.json')
   assert.equal(o.flag,'wx')
   assert(!output&&stage!=='negative')
   const xs=JSON.parse(b)
   assert.equal(xs.length,2)
   for(const [i,g] of xs.entries()){
     const sub=i===Number(stage==='other')?'SCH':null
     const events=g.events,checks=g.checks
     assert.equal(checks.length,4)
     assert.equal(events.length,2)
     assert.equal(g.readinessId,checks[3].id)
     assert.equal(g.lastId,events[1].id)
     const ordered=[checks[0],events[0],checks[1],checks[2],events[1],checks[3]]
     assert(ordered.slice(1).every((x,k)=>x.created_at>ordered[k].created_at))
     for(const [j,event] of events.entries()){
       const v=event.metadata.previewMetadata
       assert.equal(v.receiverSubAddress,sub)
       assert.equal(v.selection.messageCode,i===j?'Z01':'Z13')
       assert.equal(v.selection.routeProfileId,v.productionProdatRouteProfileId)
       assert.equal(v.productionRouteProfileId,v.selection.routeProfileId)
       assert.equal(v.wouldSend,false)
       assert.equal(v.wouldBeBlocked,false)
       assert.equal(v.dryRunOnly,true)
       for(const check of checks.slice(j*2,j*2+2)){
         const sm=check.readiness_snapshot.summary
         assert.equal(sm.tenantId,g.companyId)
         assert.equal(sm.actorRole,i===j?'supplier':'energy_service_company')
         assert.equal(sm.receiverSubAddress,sub)
         assert.equal(sm.activeProductionProdatRouteProfileId,v.selection.routeProfileId)
       }
     }
   }
   fs.writeFileSync(stage+'.json',b,o)
   output=true
 }
}
const exposedCP={execFileSync(binary,argv,options){
 assert.equal(binary,'git')
 assert.deepEqual(argv.slice(0,3),['--no-lazy-fetch','-C','../save1048'])
 const cmd=argv.slice(3)
 if(cmd[0]==='ls-tree'){
  assert.deepEqual(cmd,['ls-tree','-r',tree,'lib','docs/ediel'])
  const data=cp.execFileSync(binary,argv,options)
  for(const l of data.toString().trim().split('\n')){
    const [head,n]=l.split('\t')
    gitNames[n]=head.split(' ')[2]
  }
  return data
 }
 assert.equal(cmd.length,3);assert.equal(cmd[0],'cat-file');assert.equal(cmd[1],'blob')
 assert(/^[a-f0-9]{40}$/.test(cmd[2]))
 const data=cp.execFileSync(binary,argv,options)
 if(blobs[cmd[2]])assert.equal(sha(data),blobs[cmd[2]])
 blobs[cmd[2]]=sha(data)
 return data
}}
function filteredRequire(name){
 if(name==='node:fs')return interceptedFiles
 if(name==='node:child_process')return exposedCP
 if(name==='node:module')return {createRequire(prefix){
   const runtime=require('node:module').createRequire(prefix)
   return key=>{
     const src=runtime(key)
     if(key!=='typescript')return src
     return new Proxy({}, {get(_,k){
       if(k!=='transpileModule')return src[k]
       return (text,options)=>{
         const file=options.fileName
         if(!file){
           requested.extract=sha(text)
         }else{
           const orig=blobs[gitNames[file]]
           assert(orig,file)
           const n=path.basename(file)
           const changed=file==='lib/ediel/'+n&&Object.hasOwn(effective,n)
           assert.equal(sha(text),changed?effective[n]:orig,file)
           if(changed){
             assert.equal(orig,originals[n])
             assert.equal(localReads.filter(r=>r===n).length,1)
             assert.equal(requested[file],undefined)
             requested[file]={original:orig,private:sha(text)}
           }
         }
         const result=src.transpileModule(text,options)
         compiled[file??'extract']={input:sha(text),output:sha(result.outputText)}
         return result
       }
     }})
   }
 }}
 return require(name)
}
process.on('beforeExit',()=>{
 if(process.exitCode)return
 assert.equal(output,stage!=='negative')
 assert.deepEqual(localReads.sort(),Object.keys(effective).sort())
 const used=Object.fromEntries(Object.entries(gitNames).filter(([n,h])=>blobs[h]).map(([n,h])=>[n,blobs[h]]))
 const manifest={tree,localReads,requested,compiled,blobs}
 const body=JSON.stringify(manifest,null,2)
 if(stage==='normal')fs.writeFileSync('loaded.json',body,{flag:'wx'})
 else {
  const prior=JSON.parse(fs.readFileSync('loaded.json','utf8'))
  assert.deepEqual(manifest,prior)
 }
 console.log('PASS',stage,'source',sha(running),'loaded',sha(body),Object.keys(blobs).length,'objects',Object.keys(compiled).length,'transpiles')
 console.log('PASS only private app inputs',localReads)
})
new Function('require',running)(filteredRequire)
