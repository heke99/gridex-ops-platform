from pathlib import Path
import hashlib
root=Path('../z03916')
manifest=(root/'files.sha256').read_bytes()
assert hashlib.sha256(manifest).hexdigest()=='9dd1f066ade241937075266ed591331da4cb6a753f78f8bfa6ad07818a04537f'
s=(root/'proof.cjs').read_text()
assert (hashlib.sha256(s.encode()).hexdigest()+'  proof.cjs') in manifest.decode()
s=s.replace("const tags=['contract_version'", "const tags=['calculated_earliest_start_date','expected_start_at','start_date_source','contract_version'")
insert="""
 // Original 916 never accepted a calculated day in requested_start_date.
 const earliest="update customer_contracts set requested_start_mode='earliest_possible',calculated_earliest_start_date=starts_at"+target
 const setup="update customer_contracts set start_date_source='internal_offer_switch',expected_start_at=starts_at"
 await exec(setup)
 await exec('begin')
 try {await exec(earliest);await exec('set local role authenticated');await assert.rejects(value('public.fixture_see('+args(100)+')'),/proof_basis_missing/)}finally{await exec('rollback')}
 const rawPredicate="(r.requested_start_mode='specific_date' and r.requested_start_date=r.starts_at\\n       or r.requested_start_mode='earliest_possible' and r.requested_start_date is null)"
 const currentPredicate=`(r.start_date_source='internal_offer_switch' and isfinite(r.starts_at)
       and r.expected_start_at=r.starts_at and r.requested_start_date=r.starts_at
       and ((r.requested_start_mode='specific_date' and r.calculated_earliest_start_date is null)
         or (r.requested_start_mode='earliest_possible' and r.calculated_earliest_start_date=r.starts_at)))`
 const guarded=extended.replace(rawPredicate,currentPredicate)
   .replace('gridex/first-z03/owner/2','gridex/first-z03/owner/3')
   .replace('r.requested_start_mode,r.requested_start_date,','r.start_date_source,r.expected_start_at,r.calculated_earliest_start_date,r.requested_start_mode,r.requested_start_date,')
 assert.ok(guarded.includes(currentPredicate)&&guarded.includes('r.start_date_source,r.expected_start_at,r.calculated_earliest_start_date,'))
 await exec(guarded)
 states.push("update customer_contracts set start_date_source=null"+target,
   "update customer_contracts set expected_start_at=starts_at+1"+target,
   "update customer_contracts set calculated_earliest_start_date=starts_at"+target,
   earliest)
 const missing="update customers set customer_type='private',personal_number=null,org_number=null,full_name='Prov' where id="+id(103)
 for(const change of [missing,earliest+";update customer_contracts set requested_start_date=null"+target,
   earliest+";update customer_contracts set calculated_earliest_start_date=starts_at+1"+target,
   "update customer_contracts set start_date_source=null"+target]){
    await exec('begin')
    try{await exec(change);await exec('set local role authenticated');await assert.rejects(value('public.fixture_see('+args(100)+')'),/proof_basis_missing|first_z03_review_unavailable/)}finally{await exec('rollback')}
 }
 console.log('PASS unverified private identity, missing provenance, missing requested day and unrelated floor held.')
 await exec('begin')
 try{
    await exec(earliest)
    const observed=await read(100)
    await exec(approve(observed))
    await trial("update customer_contracts set requested_start_mode='specific_date',calculated_earliest_start_date=null"+target,signSQL(),/proof_signature_changed/)
    await trial("update customer_contracts set calculated_earliest_start_date=null"+target,signSQL(),/proof_signature_changed/)
    await trial(missing,signSQL(),/proof_signature_changed|first_z03_owner_consent_required/)
    await exec(signSQL())
    await verifySigned('v1')
    console.log("PASS earliest switch with server day held immutable in reviewed source, no early-start consent inferred")
 }finally{await exec('rollback')}
"""
assert s.count(' // Alternate versions')==1
s=s.replace(' // Alternate versions',insert+' // Alternate versions')
Path('proof.cjs').write_text(s)
