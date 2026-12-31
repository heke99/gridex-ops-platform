const fs=require('node:fs'),assert=require('node:assert/strict')
const mod=require('./scripts/check-ediel-service-role-company-filter.cjs')
const name='lib/ediel/security/issuerInventoryProof.ts'
const src=fs.readFileSync(name,'utf8')
const prior=fs.readFileSync('/tmp/gridex-maintenance870/'+name,'utf8')
const entries=s=>mod.analyzeSource(s,name).map(c=>Object.fromEntries(Object.entries(c).filter(([k])=>!['line','column','start','end'].includes(k))))
const current=entries(src)
console.log(JSON.stringify(current).slice(0,480))
assert.equal(current.length,3);assert.deepEqual(current,entries(prior))
