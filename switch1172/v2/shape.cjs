'use strict'
const fs=require('node:fs')
const frozen=fs.readFileSync('../summary1164/export.cjs','utf8')
if(require('node:crypto').createHash('sha256').update(frozen).digest('hex')!=='d5178bc8fa6f3e69c4a461934b0dce67a0710a9efbbc0736bbd25c480138888c')throw Error('unexpected app fixture')
const loader=frozen.split('\n').slice(0,128)
if(!loader[59].includes('const text='))throw Error('loader changed')
loader[59]=" const text=name==='lib/ediel/verifiedGridOwnerRoutes.ts'?require('node:fs').readFileSync(variant,'utf8'):b.toString()"
const text=fs.readFileSync('../switch1171/mini-candidate.json','utf8')
if(require('node:crypto').createHash('sha256').update(text).digest('hex')!=='6e1f3043246b513c02a8baff84f4862aa375353eca09ba3061fc94223fedf561')throw Error('wrong SQL fixture')
const prep=loader.join('\n')
.replace('network@example.invalid','recipient@switch.invalid')
.replace('00000000-0000-4000-8000-000000000001','11710000-0000-4000-8000-000000000001')
.replace('const uid=n=>company.slice(0,-4)+String(n).padStart(4,\'0\')',`const uid=n=>company.slice(0,-4)+String(({2:3,78:2,90:5,91:4,81:6,10:10,11:20,30:11,20:12,40:13,31:21,21:22,41:23})[n]??n+200).padStart(4,'0')`)
.replaceAll('88881','45678').replaceAll('88882','12345').replace("'c'.repeat(64)","'e'.repeat(64)")
const steps=fs.readFileSync('v2/steps.cjs','utf8').split('function addSeparate()')[0]
.replace('trial@example.invalid','sender@switch.invalid')
const code=`
return (async()=>{
 setup(null)
 target=JSON.parse(row)
 assert.equal(uid(10),target.setting)
 assert.equal(uid(90),target.registry)
 assert.equal(owner.id,target.owner)
 assert.equal(uid(81),Object.keys(target.receiverScopes)[0])
 assert.equal(mailbox,target.mailbox)
 assert.equal(target.sender,'45678')
 const res=await sync(options)
 assert.equal(writes,1)
 assert.equal(res.opened,1)
 assert.deepEqual(last,exactZ03)
 assert.equal(JSON.stringify(target),row)
 console.log('PASS synthetic v2.sql read result 6e1f3043 -> exact same p_candidate, certificate, sender, company, receiver, DDQ, Z03, contrl_and_aperak, mocked outward call')
})()`
new Function('require','variant','row',prep+'\n'+steps+'\n'+code)(require,'v2/verifiedGridOwnerRoutes.ts',text).catch(err=>{console.error(err);process.exitCode=1})
