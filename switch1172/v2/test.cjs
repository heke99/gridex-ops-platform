'use strict'
const fs=require('node:fs')
const frozen=fs.readFileSync('../summary1164/export.cjs','utf8')
if(require('node:crypto').createHash('sha256').update(frozen).digest('hex')!=='d5178bc8fa6f3e69c4a461934b0dce67a0710a9efbbc0736bbd25c480138888c')throw Error('unexpected app fixture')
const loader=frozen.split('\n').slice(0,128)
if(!loader[59].includes('const text='))throw Error('loader changed')
loader[59]=" const text=name==='lib/ediel/verifiedGridOwnerRoutes.ts'?require('node:fs').readFileSync(variant,'utf8'):b.toString()"
module.exports=(async()=>{
 const tests=fs.readFileSync('v2/steps.cjs','utf8')
 for(const variant of ['base.ts','v2/verifiedGridOwnerRoutes.ts']){
  await new Function('require','variant',loader.join('\n')+'\n'+tests)(require,variant)
 }
})().catch(err=>{console.error(err);process.exitCode=1})
