'use strict'
const fs=require('node:fs'), crypto=require('node:crypto'), assert=require('node:assert/strict')
const hash=b=>crypto.createHash('sha256').update(b).digest('hex')
const pin=(name,h)=>{const b=fs.readFileSync(name);assert.equal(hash(b),h);return b}
const route=pin('route.cjs','73a34a2dc52456bb6b4aa3cec58b561d26bbab5698a68241fe352b1a37789322').toString()
const more=fs.readFileSync('more.cjs','utf8')
const extract=pin('../wire885/get893.cjs','4e1cabcd6c94b4d807b3d732932caf6b3d759656a01f78a2253bde93804b053d').toString()
const data={
 'receipt':pin('../xml708/receipt.json','c6979a4c6cf2b9abc1ffae78f90b34c758e13150e8c2370f56fc64d8c3ea47ab'),
 'app709':pin('../xml708/app709.json','1547a8be00aa7177f2007e4a00d5ceddb55963dac8d7710e21b78e37a2a09a36'),
 'g709':pin('../xml708/g709.json','5541f26b7ae88297c8e4c61c53d33ff082e12be88a94e02a774e0b94eb7e5554')
}
const file=pin('../xml762/companies_2.xml','ce07a2c09f5ad8aa5cc6d73a499cb59d03f376e2536b19b4b4eeaadb80592016')
const head=route.slice(0,route.indexOf('check().catch(')).replace("['nodemailer/lib/addressparser']","['zod','fast-xml-parser','nodemailer/lib/addressparser']")
const make=extract.slice(extract.indexOf('const {buildRegistryFileReview'),extract.indexOf('console.log({n:targets.length')).replace(/^const file=.*$/m,'')
const ext=more.slice(more.indexOf('async function extend()')).replace(' if(!process.argv[2])return','').replace("require('node:fs').readFileSync(process.argv[2])", "Buffer.from(JSON.stringify(build()))")
const src=head+'\nfunction build(){return (function(load){'+make+'\nreturn targets})(key=>load("@/lib/actor-registry/"+key.split("/").pop()))}\n'+ext+'\nextend().catch(e=>{console.error("STOP without private data",e.code??e.name, String(e.stack??"").split("\\n").filter(x=>x.startsWith("    at ")).slice(0,2));process.exitCode=1})'
new Function('require','file','get','crypto',src)(require,file,name=>JSON.parse(data[name]),crypto)
