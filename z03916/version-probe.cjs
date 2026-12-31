 // Probe after installing the unmodified model. Nothing here is an application migration.
 const ids=['contract_publication_version_id','contract_product_version_id','price_plan_version_id','legal_bundle_version_id','contract_price_snapshot_id']
 const versions=['terms_version',...ids]
 const business=versions.map((n,i)=>"update customer_contracts set "+n+'='+(i?id(950+i):"'v1'")+target)
 const setVersions="update customer_contracts set "+ids.map((n,i)=>n+"="+id(930+i)).join(',')+target
 await exec('begin')
 try{
   await exec(setVersions)
   await exec(approve(await read(100)))
   for (const change of business)await trial(change,signSQL())
   console.log("BOUNDARY 912 alone does not bind terms_version or the five separate product/offer/price/legal/snapshot fields after decision. Other app guards not run.")
 }finally{await exec('rollback')}
 const rawChain=fs.readFileSync('chain.sql','utf8')
 assert.equal(sha(rawChain),'36c40220593c91af196de0eec87b7fe334915971efcdca6309d9cafc534f8bbd')
 const extended=rawChain.slice(rawChain.indexOf('create function proof912.basis('),rawChain.indexOf('create function proof912.review('))
   .replace('create function','create or replace function')
   .replace('gridex/first-z03/owner/1','gridex/first-z03/owner/2')
   .replace('r.id,r.contract_version,','r.id,r.contract_version,'+versions.map(n=>'r.'+n).join(',')+',')
   .replace('or r.starts_at is null','or '+ids.map(n=>'r.'+n+' is null').join(' or ')+' or r.starts_at is null')
 assert.ok(extended.includes('r.contract_price_snapshot_id is null'))
 await exec(extended)
 await assert.rejects(read(100),/proof_basis_missing/)
 await exec(setVersions)
 await exec(setVersions.replace(id(104),id(204)))
 states.push(...business)
 console.log("PASS isolated 916 requires all five bindings before review. Signing must not generate them later.")
