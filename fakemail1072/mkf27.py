from pathlib import Path
src=Path('partial.cjs').read_text()
src=src.replace("const sourceHashes={}","""const sourceHashes={}
assert(['before','after'].includes(process.env.F27_PIN))
const pin=JSON.parse(fs.readFileSync('f27-'+process.env.F27_PIN+'.json'))
const failures=[]
const demand=(v,msg)=>{if(!v&&!failures.includes(msg))failures.push(msg)}""")
src=src.replace(" const src=(r?.source",""" if(name==='email/sendCompanyEmail'&&pin.override){
  const msg=fs.readFileSync(pin.override)
  assert.equal(sha(msg),pin.app)
  sourceHashes[p]=sha(msg)
  return msg.toString()
 }
 const src=(r?.source""")
src=src.replace("const pairs=[];let injected=0","const pairs=[];let injected=0,original,seal")
src=src.replace("    if(requestCount===2){","    if(requestCount===1)original=structuredClone({l,m})\n    if(requestCount===2){")
src=src.replace(' assert.equal(result.ok,requestCount!==2)\n assert.equal(Boolean(result.duplicate),requestCount>4)',""" if(confirmation&&requestCount>2){
  demand(result.ok===false&&result.error==='email_delivery_blocked','app did not preserve blocked result')
 }else{
  assert.equal(result.ok,requestCount!==2)
  assert.equal(Boolean(result.duplicate),requestCount>4)
 }""")
src=src.replace("if(process.argv[2]==='check'){", """assert.equal(sourceHashes['lib/email/sendCompanyEmail.ts'],pin.app)
if(process.argv[2]==='check'){""")
src=src.replace(" p=spawn(psql,", """ phase='independent read-only SQL version'
 const inspect="BEGIN READ ONLY; SET LOCAL statement_timeout='5s'; SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='public.gridex_queue_company_email_v1(uuid,jsonb,jsonb,text)'::regprocedure AND current_setting('server_version_num')::integer/10000=17 AND current_setting('data_directory')="+lit(dir+'/data')+" AND current_setting('listen_addresses')='' AND inet_server_addr() IS NULL AND inet_client_addr() IS NULL AND current_database()='snapshot1062' AND NOT prosecdef;ROLLBACK;"
 const actual=execFileSync(psql,['-X','-qAt','-w','-v','ON_ERROR_STOP=1','-P','pager=off','-h',dir,'-p','55007','-U','postgres','-d','snapshot1062','-c',inspect],{timeout:8000,encoding:'utf8'}).trim()
 assert.equal(actual,pin.sql)
 console.log('F27',process.env.F27_PIN,'SQL',actual,'app',pin.app)
 p=spawn(psql,""")
a=src.index('  }else{\n   const delivered=await online.deliverSignedContractReceipt(r)')
b=src.index('  assert.notEqual(pairs[0][2],pairs[1][2])',a)
src=src[:a]+"""   seal=await audit()
   await checkRPC(original.l,original.m)
   assert.equal(await audit(),seal)
  }else{
   const outcome=await online.deliverSignedContractReceipt(r).then(()=> 'queued',e=>e.message)
   assert(['queued','signed_contract_confirmation_queue_failed'].includes(outcome))
   demand(outcome==='signed_contract_confirmation_queue_failed','confirmation block was not reported')
   demand(pairs.length===3,'more than one confirmation row')
   demand((await audit())===seal,'blocked confirmation row or log revision changed')
   const last=pairs.at(-1)
   assert.equal(pairs[1][0],last[0]);assert.equal(pairs[1][2],last[2]);assert(last[1])
  }
"""+src[b:]
src=src.replace(' for(const i of [1,2,3]){', """ async function audit(){
  const [l,m]=pairs[0]
  const hash=await query("SELECT to_jsonb(encode(sha256(convert_to(jsonb_build_array(to_jsonb(t),to_jsonb(c))::text,'UTF8')),'hex')) FROM public.tenant_email_outbox t JOIN public.communication_logs c ON t.communication_log_id=c.id AND t.company_id=c.company_id AND t.customer_id=c.customer_id WHERE t.id="+lit(m)+" AND c.id="+lit(l)+" AND t.company_id="+lit(co)+" AND t.customer_id="+lit(cu)+" AND t.status='blocked_tenant_state' AND t.blocked_reason='synthetic_probe' AND t.blocked_at IS NOT NULL;")
  assert.match(hash,/^[0-9a-f]{64}$/);return hash
 }
 async function checkRPC(l,m){
  phase='stale writer, blocked current revision'
  const fresh=crypto.randomUUID()
  const rewrite={...m,id:fresh,provider_idempotency_key:'tenant-email:'+co+':'+fresh}
  const before={...l,expected_revision:m.id,expected_failed_at:null}
  const fail={...before,status:'failed',error_message:'synthetic_write_error',failed_at:new Date().toISOString()}
  for(const [log,out,label] of [[before,rewrite,'new revision'],[fail,null,'failure without outbox']]){
   const rpc="public.gridex_queue_company_email_v1("+lit(co)+","+lit(log)+","+(out?lit(out):"NULL")+",'queued')"
   const noUpdate=await query("SAVEPOINT protected_mail; SET LOCAL ROLE service_role; SELECT to_jsonb("+rpc+" IS NULL); RESET ROLE; ROLLBACK TO protected_mail; RELEASE protected_mail;")
   console.log('direct RPC',label,'rejected',noUpdate)
   demand(noUpdate===true,'RPC accepted '+label)
  }
 }
 for(const i of [1,2,3]){""")
src=src.replace("(i===1?1:3)","(pairs.length-1)")
src=src.replace("j===0&&i!==1?pairs[2][1]:m","j===0&&pairs.length===4?pairs[2][1]:m")
src=src.replace("j%2===0?2:0","l===pairs[0][0]?2:0")
a=src.index(" console.log('REPRO F27")
b=src.index(" phase='claim'",a)
src=src[:a]+""" console.log('F27 final rows',pairs.length-1,'2 logs, missing withdrawal now queued, original confirmation still blocked')
"""+src[b:]
src=src.replace(" console.log('PASS rollback including synthetic storage catalog. Local-only test, no cloud storage or transport.')",""" console.log('PASS rollback including synthetic storage catalog. Local-only test, no cloud storage or transport.')
 if(failures.length)console.log('FAIL F27',failures)
 phase='F27 guard assertions'
 assert.deepEqual(failures,[])
 console.log('PASS F27 exact original blocked row, reason, lock, timestamps and log unchanged. One queued withdrawal following failure. Further retry created no extra row.')""")
Path('f27.cjs').write_text(src)
