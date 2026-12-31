async function complaints(when) {
 phase='with actual mail SQL '+when
 assert.equal(await query("SELECT to_jsonb(encode(sha256(convert_to(prosrc,'UTF8')),'hex')='82bfc2847fa85fcc573e1dfbc8f1efb4e03146ca4928147efd6b999566a4f609') FROM pg_proc WHERE oid='gridex_first_mail.lock_mail_v1(uuid,text,uuid)'::regprocedure;"),true)
 const before=pairs.length
 const snapshot="SELECT to_jsonb(encode(sha256(convert_to(jsonb_build_array((select jsonb_agg(to_jsonb(t) order by t.id) from public.tenant_email_outbox t),(select jsonb_agg(to_jsonb(c) order by c.id) from public.communication_logs c))::text,'UTF8')),'hex'));"
 const old=await query(snapshot)
 for(const set of ["complained_at=now()","status='complained'","status='complained',complained_at=now()"]) {
  assert.equal(await query("SAVEPOINT proof; WITH changed AS (UPDATE public.communication_logs SET "+set+" WHERE company_id="+lit(co)+" AND customer_id="+lit(cu)+" RETURNING 1) SELECT count(*) FROM changed;"),2)
  const check=await query(snapshot)
  assert.notEqual(check,old)
  for(const pending of [0,1]){
    const [log]=pairs[pending]
    const holder=pairs.find(x=>x[0]===log&&x[1])
    const rejected=await deps['./sendCompanyEmail'].sendCompanyEmail(witness[pending])
    assert.equal(rejected.ok,false)
    assert.equal(rejected.log.id,log)
    assert(rejected.log.complained_at||rejected.log.status==='complained')
    if(holder)assert.equal(await query("SELECT to_jsonb(gridex_first_mail.lock_mail_v1("+lit(co)+",'customer_email',"+lit(holder[1])+") is null);"),true)
  }
  assert.equal(await query(snapshot),check)
  assert.equal(before,pairs.length)
  assert.equal(await query("rollback to proof; release proof;"+snapshot),old)
 }
 console.log('PASS 79297 + 79298 and app, three complaint signals x both logs, zero app writes and exact SQL rejection',when)
}
