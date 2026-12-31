from pathlib import Path
import hashlib
src=Path('../linked1070')
def f(name):
 return (src/name).read_text()
s=f('archive.cjs')
assert hashlib.sha256(s.encode()).hexdigest()=='12df69184eb87038fc1e34dd394a796ac3e13ad9f0e96a2ce7d757d064c95958'
a=s.index("const boundary=new Error")
b=s.index("Object.defineProperty(deps,",a)
s=s[:a]+"""
// Only observe the two outbound argument lists. No real mail dependency,
// no simulated successful queue, no provider and no customer messages.
const seenMail=new Map()
let requestCount=0,baseReads=0,signatureHash,priceHash
deps['@/lib/auth/urls']={getBaseAppUrl(){baseReads++;return 'https://example.invalid'}}
deps['@/lib/email/sendCompanyEmail']={async sendCompanyEmail(input){
 const confirmation=requestCount%2===0
 phase=confirmation?'inspect confirmation':'inspect withdrawal'
 const expected=confirmation?'contract.confirmation_sent':'contract.cooling_off_sent'
 const key='online_signature:'+rq+':'+(confirmation?'confirmation':'cooling_off')
 assert.equal(input.eventKey,expected)
 assert.equal(input.templateKey,expected)
 assert.equal(input.idempotencyKey,key)
 assert.equal(input.companyId,co);assert.equal(input.customerId,cu)
 assert.equal(input.to,'testkund@seed1061.invalid');assert.equal(input.legalOrCritical,true)
 assert.equal(input.variables.portal_url,'https://example.invalid')
 assert.equal(input.variables.customer_email,input.to)
 assert(input.variables.cancellation_deadline)
 assert.equal(input.metadata.signature_request_id,rq)
 assert.equal(input.metadata.contract_id,ct)
 assert.equal(input.metadata.signature_snapshot_sha256,signatureHash)
 assert.equal(input.metadata.source,'canonical_online_signature')
 if(confirmation){
   assert.equal(input.metadata.document_sha256,contractHash)
   assert.equal(input.metadata.pricing_snapshot_sha256,priceHash)
   assert.equal(input.metadata.legal_bundle_version_id,bundle)
   assert.equal(input.attachments.length,2)
   for(const [i,disk] of [contractFile,filename].entries()){
     const part=input.attachments[i]
     assert.equal(part.contentType,'application/pdf')
     assert(typeof part.filename==='string' && part.filename.endsWith('.pdf') && !part.filename.includes('/'))
     assert.equal(part.content,fs.readFileSync(disk).toString('base64'))
   }
 }else{
   assert.equal(input.attachments,undefined)
   assert.equal(input.metadata.document_sha256,undefined)
 }
 const fingerprint=sha(JSON.stringify(input))
 if(requestCount<2){
   assert(!seenMail.has(key));seenMail.set(key,fingerprint)
 }else assert.equal(seenMail.get(key),fingerprint)
 requestCount++
 if(!confirmation)stops++
 return {ok:false}
}}
"""+s[b:]
s=s.replace("assert(r.signed_at && r.signed_at===r.used_at)","""assert(r.signed_at && r.signed_at===r.used_at)
 signatureHash=r.signature_snapshot_sha256;priceHash=r.pricing_snapshot_sha256
 assert.match(signatureHash,/^[a-f0-9]{64}$/);assert.match(priceHash,/^[a-f0-9]{64}$/)""")
s=s.replace("try{await online.deliverSignedContractReceipt(r);throw Error('transport_not_stopped')}catch(e){if(e!==boundary)throw e}","""await assert.rejects(online.deliverSignedContractReceipt(r),e=>e.message==='signed_contract_confirmation_and_cooling_off_queue_failed')
  assert.equal(baseReads,i);assert.equal(requestCount,2*i);assert.equal(seenMail.size,2)""")
s=s.replace(" phase='claim'", """ assert.equal(await query("SELECT to_jsonb("+none+" AND "+gate+" AND NOT EXISTS(SELECT FROM public.webhook_subscriptions WHERE status='active') AND (SELECT count(*) FROM public.event_outbox)=1 AND EXISTS(SELECT FROM public.event_outbox WHERE company_id="+lit(co)+" AND destination_type='webhook' AND destination_key='contract.event.recorded' AND status='queued' AND attempts=0 AND sent_at IS NULL));"),true)
 console.log('PASS fake boundary only: 2 confirmation and 2 withdrawal calls, 2 stable keys, identical content per key, 2 vs 0 attachments. Both queue attempts explicitly refused. One unprocessed webhook. No provider.')
 phase='claim'""")
s=s.replace("const fixture=fs.readFileSync('../linked1070/enriched.sql'","const fixture=fs.readFileSync('enriched.sql'")
Path('archive.cjs').write_text(s)
for name in ['enriched.sql','claim.sql','verify.sql','launch.py','run.sh']:
 txt=f(name).replace("las337/linked1070","las337/fakemail1072")
 if name=='run.sh':txt=txt.replace("env -i HOME", "sha256sum --quiet -c inputs.sha256\nenv -i HOME")
 Path(name).write_text(txt)
