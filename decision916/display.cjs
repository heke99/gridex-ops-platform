 await exec("alter table companies add column name text;alter table grid_owners add column name text;update companies set name='Provhandel AB';update grid_owners set name='Provnät AB';update customers set customer_reference='customer_'||replace(id::text,'-','');update customer_contracts set customer_contract_reference='contract_'||replace(id::text,'-','')")
 await exec(fs.readFileSync('preview.sql','utf8'))
 for (const role of ['anon','authenticated','service_role']) for(const f of ['before_signature(uuid,uuid,uuid,uuid)','accept_display(uuid,uuid,uuid,uuid,text,boolean)']){
  assert.equal(await value("has_function_privilege('"+role+"','proof912."+f+"','execute')"),false)
 }
 // No browser or service key. Test wrappers only, in a disposable local database.
 await exec(`create function public.fixture_card(c uuid,b uuid,u uuid,k uuid) returns jsonb language sql security definer set search_path=pg_catalog as $$ select proof912.before_signature(c,b,u,k) $$;
 create function public.fixture_decide(c uuid,b uuid,u uuid,k uuid,seen text,yes boolean) returns boolean language sql security definer set search_path=pg_catalog as $$ select proof912.accept_display(c,b,u,k,seen,yes) $$;
 revoke all on function public.fixture_card(uuid,uuid,uuid,uuid),public.fixture_decide(uuid,uuid,uuid,uuid,text,boolean) from public;
 grant execute on function public.fixture_card(uuid,uuid,uuid,uuid),public.fixture_decide(uuid,uuid,uuid,uuid,text,boolean) to authenticated;`)
 const show=t=>auth(()=>value("public.fixture_card("+args(t)+")"))
 const a=await show(100),b=await show(200)
 assert.match(a.proof,/^[0-9a-f]{64}$/);assert.notEqual(a.proof,b.proof)
 assert.deepEqual(a.summary,{company:'Provhandel AB',customer:'00000103',contract:'00000104',facility:'0017',network:'Provnät AB',edielId:'99988',requestedStart:'2099-11-01',mode:'specific_date',automatic:true,paused:false})
 assert.deepEqual(Object.keys(a).sort(),['proof','summary'])
 const decision=(proof,yes=true,t=100)=>"set local role authenticated;select public.fixture_decide("+args(t)+",'"+proof+"',"+yes+");reset role"
 const changes=[
  "update companies set name='Annat AB'",
  "update grid_owners set name='Annat Elnät'",
  "update customer_contracts set customer_contract_reference='contract_'||repeat('a',32) where id="+id(104),
  "update customer_contracts set customer_contract_reference='contract_'||repeat('a',24)||'00000104' where id="+id(105),
  "update customers set customer_reference=null",
  "update platform_outbound_state set globally_frozen=true",
  "update companies set outbound_frozen_channels='{ediel}'",
  "update company_memberships set is_active=false",
  "update ediel_production_state set configuration_snapshot_id=gen_random_uuid()",
  "insert into ediel_messages(company_id,environment,direction,message_family,message_code) values("+id(100)+",'production','outbound','PRODAT','Z03')"
 ]
 await exec("begin")
 try{
  for(const sql of changes)await trial(sql,decision(a.proof),/review_|first_z03_review_unavailable|proof_basis_missing/)
  await trial('',decision(b.proof),/review_changed/)
  await trial('',decision(a.proof,false),/review_required/)
  await trial('',decision('a'.repeat(65)),/review_required/)
  await exec("savepoint frozen;update platform_outbound_state set frozen_channels='{ediel}'")
  const paused=await show(100);assert.equal(paused.summary.paused,true)
  await trial('',decision(paused.proof),/review_changed_or_paused/)
  await exec('rollback to frozen')
  await exec(decision(a.proof))
  await trial('',decision(a.proof),/first_z03_review_unavailable/)
  assert.equal(await count('proof912.chosen'),1)
  assert.equal(await count('gridex_first_mail.decisions'),0)
  assert.equal(await count('ediel_outbox'),0)
 }finally{await exec('rollback')}
 await baseline()
 fs.writeFileSync('synthetic.json',JSON.stringify(a.summary))
 console.log('PASS isolated summary, two companies, 15 holds, one synthetic acceptance rolled back, empty Ediel queue')
