from pathlib import Path
src=Path('../z03912/proof.cjs').read_text()
src=src.replace("const schema=file(base+'schema.sql','92465a10206da8e96cbac840bad2147c34be515a3ec1b5bf021e68e9fceeafbd')","const schema=fs.readFileSync(0,'utf8')\nassert.equal(sha(schema),'483deb67a66844685d03335a2b7177dbf2fbeacf264a4d220c087283558ffd4c')")
src=src.replace("schema.indexOf(start)+420", "schema.indexOf(start)+1800")
src=src.replace("const helpers=",Path('setup.cjs').read_text()+"\nconst helpers=")
src=src.replace("await exec(fs.readFileSync('base.sql','utf8'))","await install916()")
src=src.replace("alter table public.customer_contracts add column requested_start_date date; ","")
src=src.replace(",'1',"," ,'default',").replace("'update customer_contracts set contract_version=2'",'"update customer_contracts set contract_version=\'v2\'"')
src=src.replace(' await exec(functions)',''' await exec(functions)
 await exec(appFixture)
 assert.equal(await count("customer_contracts where contract_version='v1' and signed_version is null and signature_snapshot='{}' and signature_snapshot_sha256 is null"),4)
 console.log('PASS '+extra.length+' fields from schema 75b659c47. contract_version text v1, signed_version text null, signature_snapshot jsonb {}.')
 ''')
a=src.index(' const signSQL=')
b=src.index(' const fixture=',a)
src=src[:a]+''' const signSQL=(version=appVersion,custom=null,web=false)=>`update customer_contracts r set status='signed',signed_at=v.at,signed_version=${version},signature_snapshot=${custom||'v.sig'},signature_snapshot_sha256=encode(sha256(convert_to(v.sig::text,'UTF8')),'hex') from (select statement_timestamp() as at,${web?"jsonb_build_object('schema','gridex_website_contract_signature_v2','company_id',x.company_id,'customer_id',x.customer_id,'contract_id',x.id,'application_id',"+id(911)+",'switch_basis',gridex_contract_source_intake.bound_v1(x,'Z03'))":"fixture916(x,statement_timestamp())"} sig from customer_contracts x where x.id=${id(104)}) v where r.id=${id(104)}`
 const verifySigned=async(version,web=false)=>{
   const {rows:[r]}=await db.query("select contract_version,signed_version,signature_snapshot::text as snapshot,signature_snapshot_sha256 as hash,signature_snapshot->>'schema' as kind from customer_contracts"+target)
   assert.equal(r.contract_version,version)
   assert.equal(r.signed_version,version)
   assert.equal(r.kind,web?'gridex_website_contract_signature_v2':'gridex_online_contract_signature_v2')
   assert.equal(r.hash,sha(r.snapshot))
   assert.notEqual(r.hash,sha(JSON.stringify(JSON.parse(r.snapshot))))
   assert.match(r.hash,/^[a-f0-9]{64}$/)
 }
''' +src[b:]
src=src.replace(" const observed=await read(100)",''' // Alternate versions must work and must not be inherited across changes.
 for (const [terms,web] of [["null",false],["'SE-2027.a'",false],["'separate terms'",true]]) {
    await exec("begin")
    try{
     await exec("update customer_contracts set contract_version='SE-2027.a',terms_version="+terms+target)
     await exec(approve(await read(100)))
     await exec(signSQL(web?webVersion:appVersion,null,web))
     await verifySigned('SE-2027.a',web)
    }finally{await exec('rollback')}
 }
 console.log("PASS custom text contract version online with null/equal terms and website with separate terms. Node SHA-256 concurs on PG UTF8 jsonb::text.")
 const observed=await read(100)''')
src=src.replace("  await exec(signSQL())",'''  await trial("update customer_contracts set terms_version='separate terms'"+target,signSQL(),/proof_signature_changed/)
  await trial("",signSQL().replace("encode(sha256(convert_to(v.sig::text,'UTF8')),'hex')","repeat('f',64)"),/proof_signature_changed/)
  await trial("",signSQL().replace("encode(sha256(convert_to(v.sig::text,'UTF8')),'hex')","upper(encode(sha256(convert_to(v.sig::text,'UTF8')),'hex'))"),/proof_signature_changed/)
  await exec(signSQL())
  await verifySigned('v1')''')
src=src.replace(' // Alternate versions',Path('version-probe.cjs').read_text()+' // Alternate versions')
Path('proof.cjs').write_text(src)
