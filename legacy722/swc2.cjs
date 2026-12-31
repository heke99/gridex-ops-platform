const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),assert=require('node:assert/strict')
const swc=require(path.resolve('node_modules/@next/swc-linux-x64-gnu'))
function exposed(file,base=false){
 const src=base?cp.execFileSync('git',['show','HEAD:'+file],{encoding:'utf8'}):fs.readFileSync(file,'utf8')
 const result=swc.transformSync(src,false,Buffer.from(JSON.stringify({
  filename:path.resolve(file),jsc:{parser:{syntax:'typescript'},target:'es2022'},isModule:true,
  serverActions:{isReactServerLayer:true,isDevelopment:false,useCacheEnabled:false,hashSalt:'isolated-test',cacheKinds:['default','remote','private']}
 })))
 console.log(result.code.slice(0,800))
 const m=result.code.match(/__next_internal_action_entry_do_not_use__\s+(\{[^\n]*?\})\s*\*\//)
 return m?Object.values(JSON.parse(m[1])).sort():[]
}
const old='app/admin/ediel/actors/actions.ts',now='app/admin/ediel/actors/reviewEntry.ts'
assert(exposed(old,true).includes('importPlatformActorsAction'))
assert.deepEqual(exposed(old),[])
assert.deepEqual(exposed(now),['importSupplementaryActorFile','resolvePlatformActorImportIssueAction','saveEdielPartyRegistryEntryAction','verifyImportedGridOwnersAction','verifyPlatformActorForCustomerFlowAction'])
assert.deepEqual(exposed('app/admin/ediel/actors/review/actions.ts'),['approveActorFile','previewActorFile'])
console.log('PASS Next production transform. Old XML apply no longer registered, 5 remaining allowed entry points and 2 review actions.')
