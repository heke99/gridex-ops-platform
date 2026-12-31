import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { confirmInitialMissingValuesReview, persistMissingValuesReply } from '../lib/metering/missingValues/replyRecord'
import { beforeAll, describe, expect, it } from 'vitest'
import { captureManualMailboxReceipt, MANUAL_MAILBOX_RECEIPT } from '../lib/inbound-mail/manualMailboxReceipt'
import { verifyManualMailSender } from '../lib/inbound-mail/manualSenderVerification'
import { type MissingValuesReply,
  type MissingValuesQuestion } from '../lib/metering/missingValues/replies'

const sha = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')
const thread = '<meter-001@supplier.test>'
const sender = 'values@network.test'
const inbox = 'mail@shared.test'
const fingerprint = sha(JSON.stringify(['imap.shared.test',993,'UserBox','INBOX','production',null]))
const scan = { version:1, mailbox_fingerprint:fingerprint, uid_validity:'1', last_scanned_uid:12 }
const period = { periodStart: '2027-02-28T23:00:00Z', periodEnd: '2027-03-31T22:00:00Z' }
const first: MissingValuesQuestion = {
  ...period, environment: 'production', companyId: '00000000-0000-4000-b000-000000000001', gridOwnerId: '00000000-0000-4000-b000-000000000003',
  customerId: '00000000-0000-4000-b000-000000000002', questionId: '00000000-0000-4000-b000-000000000004', facilityId: '735999000000000006', caseNumber: 'GX-MV-'+'A'.repeat(32),
  sentMessageId: thread, mailboxId: '00000000-0000-4000-b000-000000000033', sentAt: '2027-04-04T07:00:00Z', sentTo: sender,
  verifiedContact: sender, open: true, authorized: true,
}
const row = { ...period, facilityId: first.facilityId, complete: true }
// Riktig DKIM-kontroll av syntetiskt brev, lokal nyckel och lokal DNS-fixtur.
const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
const dns = async (name: string, type: string) => {
  if (name !== 'test._domainkey.network.test' || type !== 'TXT') throw Error('unexpected lookup')
  return [['v=DKIM1; k=rsa; p=' + keys.publicKey.export({ type: 'spki', format: 'der' }).toString('base64')]]
}

async function makeLetter(message = 'answer-001', tamper = false, author = sender, question = first, references = [question.sentMessageId], extraBody = ''): Promise<MissingValuesReply> {
  const messageId = '<' + message + '@network.test>'
  const fields = [['From', author], ['To', inbox], ['Subject', 'Re: ['+question.caseNumber+']'],
    ['In-Reply-To', question.sentMessageId], ['References', references.join(' ')], ['Message-ID', messageId]]
  const headers = fields.map(([k,v]) => k+': '+v+'\r\n').join('')
  const body = question.facilityId + ' 2027-02-28T23:00:00Z 2027-03-31T22:00:00Z\r\n' + extraBody
  const h = fields.map(([k]) => k.toLowerCase()).join(':')
  const signing = 'DKIM-Signature: v=1; a=rsa-sha256; c=simple/simple; d=network.test; s=test; h=' + h +
    '; bh=' + createHash('sha256').update(body).digest('base64') + '; b='
  const signature = sign('sha256', Buffer.from(headers + signing), keys.privateKey).toString('base64')
  const raw = Buffer.from(signing + signature + '\r\n' + headers + '\r\n' + (tamper ? 'changed\r\n' : body))
  const receipt = captureManualMailboxReceipt({ internalDate: new Date('2027-04-05T00:00Z'), source: raw,
    mailbox: inbox, mailboxId: first.mailboxId, mailboxFingerprint: fingerprint, uidValidity: '1', uid: 1 })
  const senderVerification = await verifyManualMailSender(raw, { resolver: dns })
  expect(senderVerification.status).toBe(tamper ? 'unverified' : 'verified')
  return {
    sourceCollision: false, inboundId: crypto.randomUUID(), environment: 'production', mailbox: inbox, mailboxCompanyId: null,
    [MANUAL_MAILBOX_RECEIPT]: receipt, senderVerification, fromEmail: author, messageId,
    inReplyTo: question.sentMessageId, references, autoReplyHeaders: {}, sourceFingerprint: sha('source:' + sha(raw)),
    extraction: { rawSha256: sha(raw), complete: true, caseSource: 'subject', caseNumbers: [question.caseNumber],
      kind: 'answer', files: [], rows: [row] },
  }
}


const db = new PGlite()
const verified = async () => ({verifiedContact: sender, authorized:true})
async function store(m:MissingValuesReply) {
  const receipt=m[MANUAL_MAILBOX_RECEIPT]!
  const payload = { source_fingerprint_version:2, source_fingerprint:m.sourceFingerprint,
    sender_verification:m.senderVerification, manual_automation:{mailboxReceipt:{...receipt,sourceFingerprint:m.sourceFingerprint}} }
  await db.query(`insert into public.manual_inbound_messages
    (id,mailbox,received_at,extracted_payload,from_email,provider_message_id,in_reply_to,reference_message_ids)
    values ($1,$2,$3,$4,$5,$6,$7,$8)`,[m.inboundId,inbox,receipt.receivedAt,payload,m.fromEmail,m.messageId,m.inReplyTo,JSON.stringify(m.references)])
  return m
}
const count = async (table:string) => (await db.query<{n:number}>('select count(*)::int as n from gridex_missing_values.'+table)).rows[0].n
async function addQuestion(question:MissingValuesQuestion) {
 const pointId=crypto.randomUUID(), siteId=crypto.randomUUID()
 await db.query('insert into public.customer_sites values ($1,$2,$3,$4,$5)',
   [siteId,question.companyId,question.customerId,question.facilityId,question.gridOwnerId])
 await db.query('insert into public.metering_points values ($1,$2,$3,$4,$4,$5,$6,$5)',
   [pointId,question.companyId,question.customerId,siteId,question.facilityId,question.gridOwnerId])
 await db.query(`insert into gridex_missing_values.question
   (id,company_id,customer_id,environment,point_id,grid_owner_id,case_number,facility_id,period_start,period_end)
   values ($1,$2,$3,'production',$9,$4,$5,$6,$7,$8)`,
   [question.questionId,question.companyId,question.customerId,question.gridOwnerId,question.caseNumber,question.facilityId,question.periodStart,question.periodEnd,pointId])
 await db.query(`insert into gridex_missing_values.delivery
   (question_id,step,operation_key,decision_id,sent_at,mailbox_id,message_id,recipient)
   values ($1,'email',$2,gen_random_uuid(),$3,$4,$5,$6)`,[question.questionId,question.questionId+'/email',question.sentAt,question.mailboxId,question.sentMessageId,sender])
}
beforeAll(async()=>{
 await db.exec(`create table public.manual_inbound_messages(
  id uuid primary key,mailbox text, received_at timestamptz,from_email text,provider_message_id text,
  company_id uuid,customer_id uuid,grid_owner_id uuid,mailbox_company_id uuid, in_reply_to text,
  request_id uuid,customer_site_id uuid,metering_point_id uuid,reference_message_ids jsonb,
  resolution_status text default 'unmatched',processing_state text default 'received',
  extracted_payload jsonb,correlation_evidence jsonb default '{}');
 create table public.manual_communication_mailboxes(id uuid primary key, company_id uuid, environment text,
   from_email text, imap_username text, is_active boolean, is_verified boolean, imap_host text,
   imap_port integer, imap_folder text, metadata jsonb);
 create table public.metering_points(id uuid primary key, company_id uuid, customer_id uuid, site_id uuid,
   customer_site_id uuid, normalized_metering_point_id text, grid_owner_id uuid, site_facility_id text);
 create table public.customer_sites(id uuid primary key, company_id uuid, customer_id uuid, normalized_facility_id text, grid_owner_id uuid);
 create function public.gridex_normalize_facility_id(text) returns text language sql as $$select $1$$;`)
 await db.exec(readFileSync('local/missing-values-inbox.sql','utf8'))
 await db.query("insert into public.manual_communication_mailboxes values ($1,null,'production',$2,' UserBox ',true,true,' Imap.Shared.test ',null,null,$3)",
   [first.mailboxId,inbox,JSON.stringify({ manual_imap_scan:scan })])
 await addQuestion(first)
},30000)
describe('Saknade mätvärden, beständig koppling i PostgreSQL',()=>{
 it('ett kvitto vid två anrop, omleverans av samma MIME och omstart',async()=>{
   const m=await store(await makeLetter())
   const record=()=>persistMissingValuesReply(db,m,verified)
   const r=await Promise.all([record(),record()])
   expect(r.map(x=>x.status).sort()).toEqual(['duplicate','manual'])
   expect(r.find(x=>x.status==='manual')).toMatchObject({reason:'initial_review',matches:[{companyId:first.companyId,customerId:first.customerId}]})
   const again=await store({...m,inboundId:crypto.randomUUID()})
   expect((await persistMissingValuesReply(db,again,verified)).status).toBe('duplicate')
   expect(await count('claim')).toBe(2)
   expect(await count('review')).toBe(1)
   expect(await count('answer_row')).toBe(1)
 })
 it('fel bolag kan inte få raden eller intyga annat bolags svar',async()=>{
   const m=await store(await makeLetter('other-tenant'))
   await db.query('update manual_inbound_messages set company_id=gen_random_uuid() where id=$1',[m.inboundId])
   expect(await persistMissingValuesReply(db,m,verified)).toMatchObject({status:'manual',matches:[]})
   await expect(db.exec(`insert into gridex_missing_values.verified_answer
     select inbound_id,row_index,gen_random_uuid(),environment,now(),gen_random_uuid() from gridex_missing_values.answer_row`)).rejects.toMatchObject({code:'23503'})
   expect(await count('verified_answer')).toBe(0)
 })
 it('avbruten transaktion lämnar frågan öppen och förbrukar ingen unik nyckel',async()=>{
   const m=await store(await makeLetter('abort'))
   const pre=await count('claim')
   await db.exec("alter table gridex_missing_values.review add constraint simulated_fault check(false) not valid")
   await expect(persistMissingValuesReply(db,m,verified)).rejects.toMatchObject({code:'23514'})
   expect(await count('claim')).toBe(pre)
   await db.exec("alter table gridex_missing_values.review drop constraint simulated_fault")
   expect(await persistMissingValuesReply(db,m,verified)).toMatchObject({status:'manual',reason:'initial_review'})
 })
 it('kräver färsk behörighet och rätt original',async()=>{
   const m=await store(await makeLetter('revoked'))
   await expect(persistMissingValuesReply(db,{...m,sourceFingerprint:sha('other')},verified)).rejects.toThrow('mail_evidence_changed')
   expect(await persistMissingValuesReply(db,m,async()=>null)).toMatchObject({status:'manual',matches:[]})
 })
 it('tjugo separat granskade produktionsbrev före första automatiska koppling',async()=>{
   const approve=async()=>db.exec(`insert into gridex_missing_values.verified_answer
     select inbound_id,row_index,company_id,environment,now(),gen_random_uuid()
     from gridex_missing_values.answer_row on conflict do nothing`)
   await approve()
   expect(await count('verified_answer')).toBe(2)
   const third=await store(await makeLetter('third'))
   expect(await persistMissingValuesReply(db,third,verified)).toMatchObject({status:'manual',reason:'initial_review'})
   await approve()
   for(let i=4;i<=20;i++){
     const next=await store(await makeLetter('early-'+i))
     expect(await persistMissingValuesReply(db,next,verified)).toMatchObject({status:'manual',reason:'initial_review'})
     await approve()
     expect(await count('complete_initial_review')).toBe(i)
   }
   const next=await store(await makeLetter('twenty-first'))
   expect(await persistMissingValuesReply(db,next,verified)).toMatchObject({status:'matched',matches:[{companyId:first.companyId}]})
 })
})

describe('Varje koppling prövas mot låsta källor', () => {
  it.each([
    "customer_site_id=gen_random_uuid()", "metering_point_id=gen_random_uuid()",
    "resolution_status='ambiguous'", "processing_state='needs_review'", "processing_state='applied'",
    "request_id=gen_random_uuid()", "reference_message_ids='[]'", "provider_message_id=null",
    "correlation_evidence='{\"customer_identity_review_reasons\":[\"conflict\"]}'",
    "correlation_evidence='{\"source_review_reasons\":[\"incomplete\"]}'",
    "extracted_payload=extracted_payload||'{\"mime_requires_review\":true}'",
    "extracted_payload=extracted_payload||'{\"sender_verification\":{\"status\":\"unverified\"}}'",
  ])('olöst från originalet ger ingen länk, fall %#', async change => {
    const m = await store(await makeLetter(crypto.randomUUID()))
    await db.query('update manual_inbound_messages set '+change+' where id=$1', [m.inboundId])
    const links = await count('answer_row')
    expect(await persistMissingValuesReply(db,m,verified)).toMatchObject({ status:'manual', matches:[] })
    expect(await count('answer_row')).toBe(links)
  })

  it('brev i testmiljön får inte användas som ett produktionssvar', async () => {
    const m = await store(await makeLetter('wrong-environment'))
    await db.exec("update manual_communication_mailboxes set environment='test'")
    try {
      expect(await persistMissingValuesReply(db,m,verified)).toMatchObject({ status:'manual', matches:[] })
    } finally {
      await db.exec("update manual_communication_mailboxes set environment='production'")
    }
  })

  it('ändrad kund på mätpunkten kräver manuell utredning', async () => {
    const m = await store(await makeLetter('point-reallocated'))
    await db.exec('update metering_points set customer_id=gen_random_uuid()')
    try {
      expect(await persistMissingValuesReply(db,m,verified)).toMatchObject({ status:'manual', matches:[] })
    } finally {
      await db.query('update metering_points set customer_id=$1',[first.customerId])
    }
  })

  it('samma bilaga i samtidiga olika brev från samma nätägare ger en enda koppling', async () => {
    const other = { ...first, companyId:crypto.randomUUID(), customerId:crypto.randomUUID(),
      caseNumber:'GX-MV-'+'B'.repeat(32), questionId:crypto.randomUUID(), sentMessageId:'<other@example.test>' }
    await addQuestion(other)
    const file = Buffer.from('syntetisk mätfil')
    async function withFile(q:MissingValuesQuestion) {
      const m = await makeLetter(q===first?'parallel-a':'parallel-b',false,sender,q,[q.sentMessageId],file.toString('base64')+'\r\n')
      m.extraction.files = [{ sha256:sha(file), safety:'clean' }]
      m.extraction.rows = [{ ...row, fileSha256:sha(file) }]
      return store(m)
    }
    const a=await withFile(first), b=await withFile(other)
    const old = await count('answer_row')
    const results=await Promise.all([a,b].map(m=>persistMissingValuesReply(db,m,verified)))
    const winner=results.findIndex(r=>r.matches.length === 1)
    expect([0,1]).toContain(winner)
    const selected=[first,other][winner]
    expect(results[winner].matches).toMatchObject([{companyId:selected.companyId,customerId:selected.customerId}])
    expect(results[1-winner]).toMatchObject({ status:'manual', reason:'repeated_file', matches:[] })
    expect(await count('answer_row')).toBe(old+1)
    const id=[a,b][winner].inboundId
    const invalid=[other,first][winner]
    await expect(db.query('insert into gridex_missing_values.answer_row values ($1,$2,99,$3,$4,$5,$6)',
      [id,'production',invalid.questionId,invalid.companyId,invalid.gridOwnerId,invalid.customerId]))
      .rejects.toMatchObject({code:'23503'})
    for (const m of [a,b]) expect((await persistMissingValuesReply(db,m,verified)).status).toBe('duplicate')
  })

  it('bara rätt brevkedja till samma fråga godtas när påminnelse finns', async () => {
    const next = { ...first, sentMessageId:'<reminder@example.test>' }
    await db.query("insert into gridex_missing_values.delivery values ($1,'reminder',$2,gen_random_uuid(),$3,$4,$5,$6)",
      [first.questionId,first.caseNumber+'/reminder','2027-04-04T22:00:00Z',first.mailboxId,next.sentMessageId,sender])
    const m=await store(await makeLetter('after-reminder',false,sender,next,[thread,next.sentMessageId]))
    expect(await persistMissingValuesReply(db,m,verified)).toMatchObject({status:'matched',matches:[{questionId:first.questionId}]})
    const original=await store(await makeLetter('to-original'))
    expect(await persistMissingValuesReply(db,original,verified)).toMatchObject({status:'matched',matches:[{questionId:first.questionId}]})
    const conflict=await store(await makeLetter('other-thread',false,sender,next,['<other@example.test>',next.sentMessageId]))
    expect(await persistMissingValuesReply(db,conflict,verified)).toMatchObject({status:'manual',matches:[]})
  })

  it('första tjugo räknar hela brev, aldrig delrader, sena godkännanden eller andra bolag',async()=>{
    const q1 = { ...first, companyId:crypto.randomUUID(), customerId:crypto.randomUUID(), questionId:crypto.randomUUID(),
      sentMessageId:'<multi@example.test>', caseNumber:'GX-MV-'+'C'.repeat(32) }
    const q2 = { ...q1, customerId:crypto.randomUUID(), questionId:crypto.randomUUID(), facilityId:'735999888000000130' }
    await addQuestion(q1)
    await addQuestion(q2)
    async function submit(name:string, partial=false) {
      const m=await makeLetter(name,false,sender,q1,[q1.sentMessageId],partial?'':q2.facilityId+'\r\n')
      if (!partial) m.extraction.rows=[row,{...row,facilityId:q2.facilityId}]
      const recorded=await persistMissingValuesReply(db,await store(m),verified)
      return {id:m.inboundId,recorded}
    }
    async function approve(id:string, onlyFirst=false) {
      await db.query('insert into gridex_missing_values.verified_answer '+
        'select inbound_id,row_index,company_id,environment,clock_timestamp(),gen_random_uuid() '+
        'from gridex_missing_values.answer_row where inbound_id=$1 and row_index<=$2 on conflict do nothing',[id,onlyFirst?0:1])
    }
    const reviewed=async()=>(await db.query<{n:number}>('select count(*)::int as n '+
      'from gridex_missing_values.complete_initial_review where company_id=$1',[q1.companyId])).rows[0].n
    const partial=await submit('multi-partial',true)
    expect(partial.recorded).toMatchObject({status:'manual',reason:'partial'})
    await approve(partial.id)
    expect(await reviewed()).toBe(0)
    const firstAnswer=await submit('multiple-1')
    expect(firstAnswer.recorded).toMatchObject({status:'manual',reason:'initial_review'})
    expect(firstAnswer.recorded.matches).toHaveLength(2)
    await approve(firstAnswer.id,true)
    expect(await reviewed()).toBe(0)
    for (let i=2;i<=21;i++) {
      const answer=await submit('multiple-'+i)
      expect(answer.recorded).toMatchObject({status:'manual',reason:'initial_review'})
      await approve(answer.id)
    }
    expect(await reviewed()).toBe(19)
    expect((await submit('multiple-22')).recorded).toMatchObject({status:'manual',reason:'initial_review'})
    await approve(firstAnswer.id)
    expect(await reviewed()).toBe(20)
    expect((await submit('multiple-23')).recorded.status).toBe('matched')
  })

  it('granskning kräver behörig människa och precis de visade raderna i rätt bolag',async()=>{
    const subject={ ...first, companyId:crypto.randomUUID(), customerId:crypto.randomUUID(), questionId:crypto.randomUUID(),
      sentMessageId:'<review@example.test>', caseNumber:'GX-MV-'+'D'.repeat(32) }
    await addQuestion(subject)
    const m=await store(await makeLetter('review-human',false,sender,subject))
    expect(await persistMissingValuesReply(db,m,verified)).toMatchObject({status:'manual',reason:'initial_review'})
    const data=(await db.query<{row:number;questionId:string;customerId:string;gridOwnerId:string;pointId:string}>(
      'select 0 as row,id::text as "questionId",customer_id::text as "customerId",grid_owner_id::text as "gridOwnerId",'+
      'point_id::text as "pointId" from gridex_missing_values.question where id=$1',[subject.questionId])).rows
    const rows=data.map(r=>({...r,facilityId:subject.facilityId,caseNumber:subject.caseNumber,
      periodStart:'2027-02-28T23:00:00.000000Z',periodEnd:'2027-03-31T22:00:00.000000Z'}))
    const shown={rows,companyId:subject.companyId,inboundId:m.inboundId,rawSha256:m.extraction.rawSha256}
    const before=await count('verified_answer')
    const reviewer=crypto.randomUUID()
    const original=await db.query<{initial_rows:unknown}>('select initial_rows from gridex_missing_values.receipt where inbound_id=$1',[m.inboundId])
    expect(original.rows[0].initial_rows).toEqual(shown.rows)
    await expect(db.query("update gridex_missing_values.receipt set initial_rows=jsonb_set(initial_rows,'{0,facilityId}',to_jsonb('changed'::text)) where inbound_id=$1",[m.inboundId])).rejects.toMatchObject({code:'23514'})
    await expect(confirmInitialMissingValuesReview(db,shown,async()=>null)).rejects.toThrow('review_not_authorized')
    for(const stale of [{rows:[]},{companyId:first.companyId},{rawSha256:sha('changed')},
      {rows:[{...rows[0],customerId:first.customerId}]},{rows:[{...rows[0],facilityId:'other'}]},
      {rows:[{...rows[0],periodEnd:'2027-03-31T22:00:00.000001Z'}]},{rows:[{...rows[0],caseNumber:first.caseNumber}]}]) {
      await expect(confirmInitialMissingValuesReview(db,{...shown,...stale},async()=>reviewer)).rejects.toThrow()
    }
    expect(await count('verified_answer')).toBe(before)
    await confirmInitialMissingValuesReview(db,shown,async()=>reviewer)
    await confirmInitialMissingValuesReview(db,shown,async()=>reviewer)
    expect(await count('verified_answer')).toBe(before+1)
  })
})

describe('Ny kontroll under lås vid mänsklig granskning', () => {
  it.each([
    ['mail', 'customer_id=gen_random_uuid()'], ['mail','company_id=gen_random_uuid()'],
    ['mail','customer_site_id=gen_random_uuid()'], ['mail','metering_point_id=gen_random_uuid()'],
    ['mail','grid_owner_id=gen_random_uuid()'], ['mail','request_id=gen_random_uuid()'],
    ['mail',"processing_state='needs_review'"], ['mail',"resolution_status='ambiguous'"],
    ['mail',"correlation_evidence='{\"source_collision\":true}'"],
    ['mail',"extracted_payload=extracted_payload||'{\"mime_requires_review\":true}'"],
    ['mail',"reference_message_ids='[]'"], ['mail',"from_email='changed@example.test'"],
    ['mail',"extracted_payload=extracted_payload||'{\"sender_verification\":{\"status\":\"unverified\"}}'"],
    ['question',"period_start=period_start+interval '1 microsecond'"],
    ['question',"period_end=period_end+interval '1 microsecond'"],
    ['question',"facility_id='735999888000000130'"], ['question','closed_at=now()'],
    ['delivery',"recipient='changed@example.test'"], ['delivery',"operation_key='reassigned'"],
    ['delivery','decision_id=gen_random_uuid()'], ['point','customer_id=gen_random_uuid()'],
  ])('stoppar ändring i %s, fall %# även med samma meddelande-id och råhash',async (target,change)=>{
    const random=crypto.randomUUID()
    const subject={ ...first, companyId:crypto.randomUUID(), customerId:crypto.randomUUID(), questionId:crypto.randomUUID(),
      sentMessageId:'<'+random+'@example.test>',
      caseNumber:'GX-MV-'+random.replaceAll('-','').replace(/\d/g,x=>'ghijklmnop'[Number(x)]).toUpperCase() }
    await addQuestion(subject)
    const m=await store(await makeLetter(random,false,sender,subject))
    expect(await persistMissingValuesReply(db,m,verified)).toMatchObject({status:'manual',reason:'initial_review'})
    const [{pointId}]=(await db.query<{pointId:string}>('select point_id::text as "pointId" from gridex_missing_values.question where id=$1',
      [subject.questionId])).rows
    const displayed={rows:[{row:0,questionId:subject.questionId,customerId:subject.customerId,
      gridOwnerId:subject.gridOwnerId,pointId,facilityId:subject.facilityId,caseNumber:subject.caseNumber,
      periodStart:'2027-02-28T23:00:00.000000Z',periodEnd:'2027-03-31T22:00:00.000000Z'}],
      companyId:subject.companyId,inboundId:m.inboundId,rawSha256:m.extraction.rawSha256}
    const before=await count('verified_answer')
    if (target==='mail') await db.query('update manual_inbound_messages set '+change+' where id=$1',[m.inboundId])
    if (target==='question') await db.query('update gridex_missing_values.question set '+change+' where id=$1',[subject.questionId])
    if (target==='point') await db.query('update metering_points set '+change+' where id=$1',[pointId])
    if (target==='delivery') await db.query('update gridex_missing_values.delivery set '+change+' where question_id=$1',[subject.questionId])
    let authorized = false
    const authorize = async () => { authorized=true; return crypto.randomUUID() }
    await expect(confirmInitialMissingValuesReview(db,displayed,authorize)).rejects.toThrow(/^review_(source|rows)_changed$/)
    expect(authorized).toBe(false)
    expect(await count('verified_answer')).toBe(before)
    // Även om sidan laddats om efter ändringen ska den första kopplingen vara bindande.
    if (target==='question' && change.startsWith('period_end')) {
      displayed.rows[0].periodEnd='2027-03-31T22:00:00.000001Z'
      await expect(confirmInitialMissingValuesReview(db,displayed,authorize)).rejects.toThrow('review_rows_changed')
      expect(authorized).toBe(false)
      expect(await count('verified_answer')).toBe(before)
    }
  })
})

describe('Samma adress kan tillhöra ett omkonfigurerat IMAP-konto',()=>{
  it.each([
    "imap_host='new.shared.test'", "imap_port=143", "imap_username='userbox'", "imap_folder='Archive'",
    "metadata='{}'", "metadata=jsonb_set(metadata,'{manual_imap_scan,uid_validity}',to_jsonb('2'::text))",
    "metadata=jsonb_set(metadata,'{manual_imap_scan,mailbox_fingerprint}',to_jsonb('changed'::text))",
    "metadata=jsonb_set(metadata,'{manual_imap_scan,last_scanned_uid}','0')",
    "company_id=gen_random_uuid()", "environment='test'", "is_active=false", "is_verified=false",
  ])('stoppar både koppling och godkännande efter omkonfigurering, fall %#',async change=>{
    const ref=crypto.randomUUID()
    const question={ ...first, companyId:crypto.randomUUID(), customerId:crypto.randomUUID(), questionId:crypto.randomUUID(),
      sentMessageId:'<'+ref+'@example.test>',
      caseNumber:'GX-MV-'+ref.replaceAll('-','').replace(/\d/g,x=>'ghijklmnop'[Number(x)]).toUpperCase() }
    await addQuestion(question)
    const m=await store(await makeLetter(ref,false,sender,question))
    expect(await persistMissingValuesReply(db,m,verified)).toMatchObject({status:'manual',reason:'initial_review'})
    const [{initial_rows:rows}]=(await db.query<{initial_rows:import('../lib/metering/missingValues/replyRecord').ReviewRow[]}>(
      'select initial_rows from gridex_missing_values.receipt where inbound_id=$1',[m.inboundId])).rows
    const shown={rows,companyId:question.companyId,inboundId:m.inboundId,rawSha256:m.extraction.rawSha256}
    const another=await store(await makeLetter(crypto.randomUUID(),false,sender,question))
    const before=await count('verified_answer')
    let called=false
    await db.exec('update manual_communication_mailboxes set '+change)
    try {
      await expect(confirmInitialMissingValuesReview(db,shown,async()=>{ called=true; return crypto.randomUUID() }))
        .rejects.toThrow('review_source_changed')
      expect(called).toBe(false)
      expect(await count('verified_answer')).toBe(before)
      expect(await persistMissingValuesReply(db,another,verified)).toMatchObject({status:'manual',matches:[]})
    } finally {
      await db.query("update manual_communication_mailboxes set company_id=null, environment='production', "+
        "imap_host='imap.shared.test', imap_port=993, imap_username='UserBox', imap_folder='INBOX', "+
        "metadata=$1,is_active=true,is_verified=true",
      [JSON.stringify({manual_imap_scan:{...scan,last_scanned_uid:200}})])
    }
    await confirmInitialMissingValuesReview(db,shown,async()=>crypto.randomUUID())
    expect(await count('verified_answer')).toBe(before+1)
  })
})

it('separerar två bolag med samma nätägare, testmiljö och omtag vid svar 20',async()=>{
  const question=(tag:string) => ({...first,companyId:crypto.randomUUID(),customerId:crypto.randomUUID(),
    questionId:crypto.randomUUID(),caseNumber:'GX-MV-'+tag.repeat(32),sentMessageId:'<twenty-'+tag+'@network.test>'})
  const a=question('N'), b=question('P')
  expect(a.gridOwnerId).toBe(b.gridOwnerId)
  await addQuestion(a)
  await addQuestion(b)
  const tally=async(q:MissingValuesQuestion)=>(await db.query<{n:number}>(`select count(*)::int as n
    from gridex_missing_values.complete_initial_review where company_id=$1`,[q.companyId])).rows[0].n
  const approver=crypto.randomUUID()
  const approve=async(m:MissingValuesReply)=>{
    const rows=(await db.query<{initial_rows:import('../lib/metering/missingValues/replyRecord').ReviewRow[]}>(
      'select initial_rows from gridex_missing_values.receipt where inbound_id=$1',[m.inboundId])).rows[0].initial_rows
    return confirmInitialMissingValuesReview(db,{companyId:a.companyId,inboundId:m.inboundId,rawSha256:m.extraction.rawSha256,rows},async()=>approver)
  }
  const receive=async(q:MissingValuesQuestion, id:string)=>{
    const m=await store(await makeLetter('company-reply-'+id,false,sender,q))
    return {m,result:await persistMissingValuesReply(db,m,verified)}
  }
  const waiting={status:'manual',reason:'initial_review'}
  const noPrematureMatch=async(q:MissingValuesQuestion)=>{
    await expect(db.query(`insert into gridex_missing_values.receipt
      (inbound_id,environment,source_digest,decision,company_id,grid_owner_id,expected_rows,answer_ordinal)
      values(gen_random_uuid(),'production',$1,'matched',$2,$3,1,100)`,[sha('premature'),q.companyId,q.gridOwnerId]))
      .rejects.toThrow('missing_values_reviews_incomplete')
  }
  // Twenty complete test reviews for B must count as zero in production.
  await db.query(`insert into gridex_missing_values.question
    select gen_random_uuid(), company_id,grid_owner_id,customer_id,'test',point_id,facility_id,case_number,
    period_start,period_end,null from gridex_missing_values.question where id=$1`,[b.questionId])
  await db.query(`insert into gridex_missing_values.receipt
    (inbound_id,environment,source_digest,decision,reason,company_id,grid_owner_id,expected_rows,answer_ordinal,initial_rows,review_digest)
    select gen_random_uuid(),'test',lpad(n::text,64,'0'),'manual','initial_review',$1,$2,1,n,'[{}]'::jsonb,repeat('b',64)
    from generate_series(1,20) n`,[b.companyId,b.gridOwnerId])
  await db.exec(`insert into gridex_missing_values.review(inbound_id,reason)
    select inbound_id,reason from gridex_missing_values.receipt where environment='test' and reason='initial_review';
    insert into gridex_missing_values.answer_row
    select r.inbound_id,'test',0,q.id,q.company_id,q.grid_owner_id,q.customer_id
    from gridex_missing_values.receipt r join gridex_missing_values.question q using(company_id,environment)
    where r.environment='test' and r.reason='initial_review';
    insert into gridex_missing_values.verified_answer
    select inbound_id,row_index,company_id,environment,clock_timestamp(),gen_random_uuid()
    from gridex_missing_values.answer_row where environment='test';`)
  expect(await tally(b)).toBe(0)
  await noPrematureMatch(b)
  for(let n=1;n<20;n++){
    const {m,result}=await receive(a,'a-'+n)
    expect(result).toMatchObject(waiting)
    await approve(m)
  }
  expect(await tally(a)).toBe(19)
  const last=await receive(a,'a-20')
  expect(last.result).toMatchObject(waiting)
  expect((await persistMissingValuesReply(db,last.m,verified)).status).toBe('duplicate')
  const repeated=await store({...last.m,inboundId:crypto.randomUUID()})
  expect((await persistMissingValuesReply(db,repeated,verified)).status).toBe('duplicate')
  await noPrematureMatch(a)
  expect(await tally(a)).toBe(19)
  await approve(last.m)
  const receipt=async()=>(await db.query('select * from gridex_missing_values.verified_answer where inbound_id=$1',[last.m.inboundId])).rows
  const proof=await receipt()
  expect(proof).toHaveLength(1)
  await approve(last.m)
  expect(await receipt()).toStrictEqual(proof)
  expect(await tally(a)).toBe(20)
  expect((await receive(a,'a-21')).result).toMatchObject({status:'matched',matches:[{companyId:a.companyId}]})
  const other=await receive(b,'b-1')
  expect(other.result).toMatchObject({...waiting,matches:[{companyId:b.companyId}]})
  expect(await tally(b)).toBe(0)
  await noPrematureMatch(b)
})
