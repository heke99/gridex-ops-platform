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
const src=head+'\nfunction makeRegistry(){return (function(load){'+make+'\nreturn r})(key=>load("@/lib/actor-registry/"+key.split("/").pop()))}\nreturn makeRegistry()'
const actors=new Function('require','file','get','crypto',src)(require,file,name=>JSON.parse(data[name]),crypto)
const res=actors.flatMap(a=>a.routes.map(t=>{assert(a.roles.includes('grid_owner')); assert(/^\d{5}$/.test(a.edielId));return [a.edielId,t.messageFamily,t.interchangePartyId===a.edielId,!!t.subaddress]}))
assert.equal(res.filter(a=>a[1]==='PRODAT').length,167)
assert.equal(res.filter(a=>a[1]==='UTILTS').length,172)
assert.equal(res.length,339)
fs.writeFileSync(__dirname+'/public-ids.json', JSON.stringify(res),{flag:'wx'})
console.log(res.length,res.filter(a=>!a[2]).length,res.filter(a=>a[1]==='UTILTS'&&a[3]).length)
