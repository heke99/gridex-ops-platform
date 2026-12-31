import {reconcileLockedReply,type ReconciliationInput} from '../lib/metering/missingValues/reconciliation'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createRequire } from 'node:module'
import { MissingValuesReview } from '@/app/admin/operations/missing-values/MissingValuesReview'
const {chromium}: typeof import('playwright') = createRequire(process.cwd()+'/package.json')('playwright')

import {parseMimeSource} from '@/lib/inbound-mail/manualMailboxPoller'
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
async function addQuestion(question:MissingValuesQuestion,missingProof=false) {
 const pointId=crypto.randomUUID(), siteId=crypto.randomUUID(), contractId=crypto.randomUUID()
 await db.query("insert into public.grid_owners values ($1,null,'98989') on conflict do nothing",[question.gridOwnerId])
 await db.query('insert into public.customer_sites values ($1,$2,$3,$4,$5)',
   [siteId,question.companyId,question.customerId,question.facilityId,question.gridOwnerId])
 await db.query('insert into public.metering_points values ($1,$2,$3,$4,$4,$5,$6,$5,\'active\',false,\'consumption\',\'98989\')',
   [pointId,question.companyId,question.customerId,siteId,question.facilityId,question.gridOwnerId])
 await db.query(`insert into public.customer_contracts values
   ($1,$2,$3,'active','2026-04-01 09:00+00','2027-03-01','2027-03-31','consumption','{"interval_resolution":"hour"}',$4,$5,$5,'contract-version','signed-version')`,
   [question.companyId,question.customerId,pointId,contractId,siteId])
 await db.query(`insert into public.customer_supply_periods values(
   gen_random_uuid(),$1,$2,$3,$4,'ediel_qualified_source',$5,$6,5,$7,gen_random_uuid(),$8,$4)`,
   [question.companyId,question.customerId,pointId,contractId,question.periodStart,question.periodEnd,!missingProof,sha('source')])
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
   customer_site_id uuid, normalized_metering_point_id text, grid_owner_id uuid, site_facility_id text,
   status text, is_test_data boolean, product_direction text,grid_owner_ediel_id text);
 create table public.grid_owners(id uuid primary key,company_id uuid,ediel_id text);
 create table public.customer_contracts(company_id uuid, customer_id uuid, metering_point_id uuid, status text,
   signed_at timestamptz, starts_at date, ends_at date, energy_direction text, price_snapshot jsonb,
   id uuid primary key,site_id uuid,customer_site_id uuid,contract_version text,signed_version text);
 create table public.customer_supply_periods(id uuid primary key,company_id uuid,customer_id uuid,
   metering_point_id uuid,contract_id uuid,source text,market_start_at timestamptz,market_end_at timestamptz,
   market_state_version bigint, qualified boolean,origin uuid,hash text,customer_contract_id uuid);
 create schema gridex_received_sources;
 -- Isolated substitute for the existing verified billing basis, no Ediel or network involved.
 create function gridex_received_sources.billing_supply_basis_v1(company uuid,period uuid,a timestamptz,b timestamptz)
 returns jsonb language sql as $$
   select jsonb_build_object('qualified',s.qualified,'activated',true,'periodId',s.id,'companyId',s.company_id,
     'customerId',s.customer_id,'meteringPointId',s.metering_point_id,'siteId',p.site_id,'dsoEdielId',p.grid_owner_ediel_id,
     'marketStateVersion',s.market_state_version,'marketStartAt',s.market_start_at,'marketEndAt',s.market_end_at,
     'legalActorId','TEST-ACTOR','sourceMessageId',s.origin,'payloadHash',s.hash)
   from public.customer_supply_periods s join public.metering_points p on p.id=s.metering_point_id
   where s.id=period and s.company_id=company and s.market_start_at<=a and s.market_end_at>=b
 $$;
 create table public.customer_sites(id uuid primary key, company_id uuid, customer_id uuid, normalized_facility_id text, grid_owner_id uuid);
 create function public.gridex_normalize_facility_id(text) returns text language sql as $$select $1$$;`)
 await db.exec(readFileSync('local/missing-values-inbox.sql','utf8'))
 await db.exec(readFileSync('local/missing-values-series.sql','utf8'))
 await db.query("insert into public.manual_communication_mailboxes values ($1,null,'production',$2,' UserBox ',true,true,' Imap.Shared.test ',null,null,$3)",
   [first.mailboxId,inbox,JSON.stringify({ manual_imap_scan:scan })])
 await addQuestion(first)
},30000)

import {showRefusal,refuseInitialReply,confirmInitialForm,confirmInitialReply, showInitialReply, type SeriesReviewPort} from '../lib/metering/missingValues/reviewSeries'


describe('Manuell kontroll av mottagna värden',()=>{
 const actor=crypto.randomUUID()
 const start=Date.parse(period.periodStart)
 const iso=(h:number)=>new Date(start+h*3600000).toISOString()
 const readings=Array.from({length:743},(_,i)=>({row:i+1,start:iso(i),end:iso(i+1),kWh:'0.3'}))
 async function prepare(subject=first){
   const msg=await store(await makeLetter('value-review-'+crypto.randomUUID(),false,sender,subject,[subject.sentMessageId],crypto.randomUUID()+'\r\n'+readings.map(x=>[x.start,x.end,x.kWh].join(' ')).join('\r\n')+'\r\n'))
   expect(await persistMissingValuesReply(db,msg,verified)).toMatchObject({status:'manual',reason:'initial_review'})
   const ref={inboundId:msg.inboundId,companyId:subject.companyId}
   const repo:SeriesReviewPort={
     currentSuperadmin:async()=>actor,
     authorize:async()=>actor,
     hasViewed:async()=>true,
     display:async(_tx,_ref,rows)=>({companyName:'Fiktiv elhandel',rawSha256:msg.extraction.rawSha256,
       original:{from:sender,subject:'Testvärden',receivedAt:'2027-04-05T00:00:00Z',
         text:readings.map(x=>[x.start,x.end,x.kWh].join(' ')).join('\n')},
       details:rows.map(r=>({row:r,customerName:'Testkund',gridOwnerName:'Testnät'}))}),
     source:async(tx,target,r)=>{
       const q={...r,companyId:subject.companyId,environment:'production' as const,direction:'consumption' as const,resolution:'hour' as const}
       const {rows}=await tx.query<{ordinal:number}>('select answer_ordinal ordinal from gridex_missing_values.receipt where inbound_id=$1',[target.inboundId])
       return {request:q,authorized:true,unambiguous:true,complete:true,maxKWhPerInterval:'4',ediel:null,
         email:{scope:q,inboundId:msg.inboundId,messageSha256:msg.extraction.rawSha256,fileSha256:null,verified:true,
          safe:true,initialReviewRequired:true,productionReplyOrdinal:rows[0].ordinal,review:null,content:{format:'text',readings}}}
     },
   }
   return {msg,repo,ref}
 }
 it('visar alla 743 timmar över sommartidsbytet, omprövar underlaget och räknar bara en gång',async()=>{
   const {repo,ref}=await prepare()
   const shown=await showInitialReply(db,ref,repo)
   expect(shown.rows[0].values).toHaveLength(743)
   expect(shown).not.toHaveProperty('billingBasis')
   expect(await count('verified_answer')).toBe(0)
   expect(await count('series_review')).toBe(0)
   const confirm=(p:SeriesReviewPort)=>confirmInitialReply(db,ref,shown.digest,p)
   await expect(confirm({...repo,authorize:async()=>null})).rejects.toThrow()
   await expect(confirm({...repo,hasViewed:async()=>false})).rejects.toThrow()
   await expect(confirm({...repo,currentSuperadmin:async()=>crypto.randomUUID()})).rejects.toThrow()
   for(const issue of ['customer','mail','period','amount','gap','unsafe','ambiguous','scope','ediel']){
     await expect(confirm({...repo,source:async(...args)=>{
       const q=await repo.source(...args)
       if(issue==='customer')q.request.customerId=crypto.randomUUID()
       if(issue==='period')q.request.periodStart=iso(1)
       if(issue==='mail')q.email!.messageSha256=sha('changed')
       if(issue==='amount')q.email!.content={format:'text',readings:readings.map((r,i)=>i===1?{...r,kWh:'0.4'}:r)}
       if(issue==='gap')q.email!.content={format:'text',readings:readings.slice(1)}
       if(issue==='unsafe')q.email!.safe=false
       if(issue==='ambiguous')q.unambiguous=false
       if(issue==='scope')q.authorized=false
       if(issue==='ediel')q.ediel={verified:true,readings:[]}
       return q
     }})).rejects.toThrow()
   }
   let calls=0
   await expect(confirm({...repo,currentSuperadmin:async()=>++calls===1?actor:null})).rejects.toThrow()
   expect(await count('verified_answer')).toBe(0)
   expect(await count('series_review')).toBe(0)
   await expect(confirm({...repo,display:async()=>null})).rejects.toThrow()
   await expect(confirm({...repo,display:async(...a)=>({...((await repo.display(...a))!),companyName:'Ändrad'})})).rejects.toThrow()
   const form=new FormData()
   form.set('reviewToken',shown.digest)
   await expect(confirmInitialForm(db,ref,form,repo)).rejects.toThrow()
   form.set('reviewed','yes')
   form.append('reviewToken',shown.digest)
   await expect(confirmInitialForm(db,ref,form,repo)).rejects.toThrow()
   form.set('reviewToken',shown.digest)
   await expect(confirmInitialForm(db,ref,form,repo)).resolves.toEqual({reviewed:1})
   await expect(confirm(repo)).rejects.toThrow()
   expect(await count('verified_answer')).toBe(1)
   expect(await count('series_review')).toBe(1)
   expect(await count('complete_initial_review')).toBe(1)
 })
 it('ett godkännande av kopplingen ensamt släpper aldrig på kontrollen',async()=>{
   const {ref,msg}=await prepare()
   const r=await db.query<{initial_rows:Parameters<typeof confirmInitialMissingValuesReview>[1]['rows']}>(
     'select initial_rows from gridex_missing_values.receipt where inbound_id=$1',[msg.inboundId])
   await confirmInitialMissingValuesReview(db,{...ref,rawSha256:msg.extraction.rawSha256,rows:r.rows[0].initial_rows},async()=>actor)
   expect(await count('verified_answer')).toBe(2)
   expect(await count('complete_initial_review')).toBe(1)
 })

describe('Väntande CSV efter de första tjugo breven',()=>{
 it('tjugoförsta brevet kräver egen granskning även efter att tjugo andra har godkänts',async()=>{
   const q={...first,companyId:crypto.randomUUID(),customerId:crypto.randomUUID(),questionId:crypto.randomUUID(),
      caseNumber:'GX-MV-'+'B'.repeat(32),sentMessageId:'<new-thread@network.test>'}
   await addQuestion(q)
   const mails=[]
   for(let i=0;i<21;i++)mails.push(await prepare(q))
   const twentyFirst=mails[20]
   const sv=(time:string)=>{
     const offset=Date.parse(time)<Date.parse('2027-03-28T01:00Z')?1:2
     return new Date(Date.parse(time)+3600000*offset).toISOString().slice(0,16)+'+0'+offset+':00'
   }
   const csv=Buffer.from(['Anläggnings-ID;Från;Till;Värde;Enhet',...readings.map(x=>
     [first.facilityId,sv(x.start),sv(x.end),'0,3','kWh'].join(';'))].join('\n'))
   const original=twentyFirst.repo.source
   twentyFirst.repo.source=async(...args)=>{
     const x=await original(...args)
     x.email!.content={format:'csv',fileName:'mars.csv',bytes:csv,expectedUnit:'kWh',decimalSeparator:','}
     x.email!.fileSha256=sha(csv)
     return x
   }
   let disclosed=false
   await expect(showInitialReply(db,twentyFirst.ref,{...twentyFirst.repo,authorize:async()=>null,display:async()=>{
     disclosed=true
     return null
   }})).rejects.toThrow('review_not_authorized')
   expect(disclosed).toBe(false)
   const preview=await showInitialReply(db,twentyFirst.ref,twentyFirst.repo)
   expect(preview.ordinal).toBe(21)
   expect(preview.rows[0].values).toHaveLength(743)
   const reviewed=async()=>(await db.query<{n:number}>('select count(*)::int as n from gridex_missing_values.complete_initial_review where company_id=$1',[q.companyId])).rows[0].n
   expect(await reviewed()).toBe(0)
   for(const {ref,repo} of mails.slice(0,20)){
     const view=await showInitialReply(db,ref,repo)
     await confirmInitialReply(db,ref,view.digest,repo)
   }
   expect(await reviewed()).toBe(20)
   const after=await showInitialReply(db,twentyFirst.ref,twentyFirst.repo)
   expect(after.digest).toBe(preview.digest)
   await confirmInitialReply(db,twentyFirst.ref,after.digest,twentyFirst.repo)
   expect(await reviewed()).toBe(20)
   const next=await makeLetter('after-all-twenty',false,sender,q,[q.sentMessageId],csv.toString('base64').match(/.{1,76}/g)!.join('\r\n')+'\r\n')
   next.extraction.files=[{sha256:sha(csv),safety:'clean'}]
   next.extraction.rows=[{...row,fileSha256:sha(csv)}]
   await store(next)
   expect(await persistMissingValuesReply(db,next,verified)).toMatchObject({status:'matched',matches:[{companyId:q.companyId}]})
   const request={...q,direction:'consumption' as const,resolution:'hour' as const}
   const release:ReconciliationInput={request,authorized:true,unambiguous:true,complete:true,maxKWhPerInterval:'4',ediel:null,
     email:{scope:request,verified:true,safe:true,inboundId:next.inboundId,messageSha256:next.extraction.rawSha256,
       fileSha256:sha(csv),productionReplyOrdinal:22,initialReviewRequired:false,review:null,
       content:{format:'csv',fileName:'mars.csv',bytes:csv,expectedUnit:'kWh',decimalSeparator:','}}}
   await db.transaction(async tx=>{
     expect(await reconcileLockedReply(tx,release)).toMatchObject({status:'ready',closeCase:true})
     const pending=twentyFirst.msg
     for(const change of [{inboundId:pending.inboundId,messageSha256:pending.extraction.rawSha256,productionReplyOrdinal:21},
       {messageSha256:sha('fel brev')},{productionReplyOrdinal:21},{fileSha256:sha('fel fil')},{initialReviewRequired:true}]){
       const result=await reconcileLockedReply(tx,{...release,email:{...release.email!,...change}})
       expect(result).toMatchObject({status:'review',closeCase:false})
       expect(result).not.toHaveProperty('billingBasis')
     }
     const foreign={...request,companyId:crypto.randomUUID()}
     expect(await reconcileLockedReply(tx,{...release,request:foreign,email:{...release.email!,scope:foreign}}))
       .toMatchObject({status:'review',closeCase:false})
   })
   const readSame=()=>db.transaction(tx=>reconcileLockedReply(tx,release))
   const stopped=async(tx?:Parameters<typeof reconcileLockedReply>[0])=>{
     const result=tx?await reconcileLockedReply(tx,release):await readSame()
     expect(result).toMatchObject({status:'review',closeCase:false})
     expect(result).not.toHaveProperty('billingBasis')
   }
   // No assertion from the former active-source suite is removed. Revert each
   // isolated challenge so a persisted hold cannot mask the next one.
   const challenged=async(table:string,invalid:string,restore?:string)=>{
     await db.transaction(async tx=>{
       const clause=table==='gridex_missing_values.delivery'?'question_id=$1':'company_id=$1'
       const values=[table==='gridex_missing_values.delivery'?q.questionId:q.companyId]
       await tx.query('update '+table+' set '+invalid+' where '+clause,values)
       await stopped(tx)
       if(restore)await tx.query('update '+table+' set '+restore+' where '+clause,values)
       await stopped(tx)
       const held=await tx.query('select reason from gridex_missing_values.review where inbound_id=$1',[next.inboundId])
       expect(held.rows).toEqual([{reason:'question_history_unverified'}])
       await tx.rollback()
     })
   }
   for (const [invalid,restore] of [
      ["product_direction='production'","product_direction='consumption'"],
      ['is_test_data=true','is_test_data=false'],
      ["status='inactive'","status='active'"],
   ]) {
     await challenged('public.metering_points',invalid,restore)
   }
   for (const [invalid,restore] of [
     ["energy_direction='production'","energy_direction='consumption'"],
     ["signed_at=null","signed_at='2026-04-01 09:00+00'"],
     ["ends_at='2027-03-30'","ends_at='2027-03-31'"],
     [`price_snapshot='{"interval_resolution":"quarter_hour"}'`,`price_snapshot='{"interval_resolution":"hour"}'`],
     [`price_snapshot='{}'`,`price_snapshot='{"interval_resolution":"hour"}'`],
   ]) {
     await challenged('public.customer_contracts',invalid,restore)
   }
   for(const [table,invalid] of [
     ['public.customer_contracts',"signed_version='signed-v2'"],
     ['public.customer_contracts',"contract_version='contract-v2'"],
     ['public.customer_contracts',"starts_at='2027-02-28'"],
     ['public.customer_contracts',`price_snapshot='{"interval_resolution":"hour","v":2}'`],
     ['public.customer_contracts','site_id=gen_random_uuid()'],
     ['public.customer_supply_periods','id=gen_random_uuid()'],
     ['public.customer_supply_periods','contract_id=gen_random_uuid()'],
     ['public.customer_supply_periods','customer_contract_id=gen_random_uuid()'],
     ['public.customer_supply_periods','origin=gen_random_uuid()'],
     ['public.customer_supply_periods','market_state_version=6'],
     ['public.customer_supply_periods',"market_start_at=market_start_at-interval '1 hour'"],
     ['public.customer_supply_periods','qualified=false'],
     ['public.metering_points',"grid_owner_ediel_id='99988'"],
     ['public.metering_points','normalized_metering_point_id=null'],
     ['gridex_missing_values.question',"period_start=period_start+interval '1 hour'"],
     ['gridex_missing_values.question','point_id=gen_random_uuid()'],
     ['gridex_missing_values.delivery',"message_id='<changed@network.test>'"],
     ['gridex_missing_values.delivery','decision_id=gen_random_uuid()'],
   ])await challenged(table,invalid)
   await db.transaction(async tx=>{
     // A coherent new contract and delivery, same customer, resolution and period.
     const id=crypto.randomUUID()
     await tx.query('update public.customer_contracts set id=$1 where company_id=$2',[id,q.companyId])
     await tx.query('update public.customer_supply_periods set contract_id=$1,customer_contract_id=$1 where company_id=$2',[id,q.companyId])
     await stopped(tx)
     await tx.rollback()
   })
   expect(await readSame()).toMatchObject({status:'ready',closeCase:true})
   await db.query("update public.customer_contracts set contract_version='v2' where company_id=$1",[q.companyId])
   const changed=await store(await makeLetter('changed-contract',false,sender,q,[q.sentMessageId],'new reading set\r\n'))
   expect(await persistMissingValuesReply(db,changed,verified)).toEqual({
     status:'manual',reason:'question_history_unverified',matches:[],unlinked:[]})
   expect((await db.query('select reason from gridex_missing_values.review where inbound_id=$1',[changed.inboundId])).rows)
     .toEqual([{reason:'question_history_unverified'}])
   await db.query("update public.customer_contracts set contract_version='contract-version' where company_id=$1",[q.companyId])
   expect(await readSame()).toMatchObject({status:'ready',closeCase:true})
   await db.query('update gridex_missing_values.question set closed_at=clock_timestamp() where id=$1',[q.questionId])
   await stopped()
   const sameOwner={...q,companyId:crypto.randomUUID(),customerId:crypto.randomUUID(),questionId:crypto.randomUUID(),
     caseNumber:'GX-MV-'+'G'.repeat(32),sentMessageId:'<second-company@network.test>'}
   await addQuestion(sameOwner)
   const nextCompany=await prepare(sameOwner)
   expect((await showInitialReply(db,nextCompany.ref,nextCompany.repo)).ordinal).toBe(1)
 })
})

 it('knappen gäller precis bilagan i det signerade tjugoförsta svaret',async()=>{
   const q={...first,companyId:crypto.randomUUID(),customerId:crypto.randomUUID(),questionId:crypto.randomUUID(),
      caseNumber:'GX-MV-'+'D'.repeat(32),sentMessageId:'<isolated-message@network.test>'}
   await addQuestion(q)
   const earlier=[]
   for(let i=0;i<20;i++)earlier.push(await prepare(q))

   const sv=(time:string)=>{
     const offset=Date.parse(time)<Date.parse('2027-03-28T01:00Z')?1:2
     return new Date(Date.parse(time)+3600000*offset).toISOString().slice(0,16)+'+0'+offset+':00'
   }
   const expected=readings.map((r,i)=>({...r,row:i+2,kWh:i===0?'0':i===742?'1.25':'0.3'}))
   const csv=Buffer.from(['Anläggnings-ID;Från;Till;Värde;Enhet',...expected.map(x=>
     [q.facilityId,sv(x.start),sv(x.end),x.kWh.replace('.',','),'kWh'].join(';'))].join('\r\n'))
   const messageId='<mime-twentyFirst@network.test>', subject='Re: ['+q.caseNumber+']'
   const boundary='separator.synthetic.meter.1'
   const fields=[['From',sender],['To',inbox],['Message-ID',messageId],['Subject',subject],
     ['In-Reply-To',q.sentMessageId],['References',q.sentMessageId],['MIME-Version','1.0'],
     ['Content-Type','multipart/mixed; boundary="'+boundary+'"'],['Content-Transfer-Encoding','7bit']]
   const headers=fields.map(([name,value])=>name+': '+value+'\r\n').join('')
   const makeBody=(bytes:Buffer)=>[
     '--'+boundary,'Content-Type: text/plain; charset=utf-8','Content-Transfer-Encoding: 7bit','',
     'Mars 2027, '+q.caseNumber,'--'+boundary,
     'Content-Type: text/csv; charset=utf-8; name="mars.csv"',
     'Content-Disposition: attachment; filename="mars.csv"','Content-Transfer-Encoding: base64','',
     bytes.toString('base64').match(/.{1,76}/g)!.join('\r\n'),'--'+boundary+'--','',
   ].join('\r\n')
   const body=makeBody(csv)
   const signing='DKIM-Signature: v=1; a=rsa-sha256; c=simple/simple; d=network.test; s=test; h='+
     fields.map(([name])=>name.toLowerCase()).join(':')+'; bh='+createHash('sha256').update(body).digest('base64')+'; b='
   const prefix=signing+sign('sha256',Buffer.from(headers+signing),keys.privateKey).toString('base64')+'\r\n'+headers+'\r\n'
   const raw=Buffer.from(prefix+body)
   const changed=Buffer.from(prefix+makeBody(Buffer.from(csv.toString().replace(';0,3;kWh',';0,4;kWh'))))
   const proof=await verifyManualMailSender(raw,{resolver:dns})
   expect(proof.status).toBe('verified')
   expect(proof.raw_sha256).toBe(sha(raw))
   expect(proof.signed_headers).toEqual(expect.arrayContaining(fields.map(([name])=>name.toLowerCase())))
   expect((await verifyManualMailSender(changed,{resolver:dns})).status).toBe('unverified')
   const checked=(bytes:Buffer)=>{
     if(sha(bytes)!==proof.raw_sha256)throw Error('wrong_letter')
     const part=parseMimeSource(bytes)
     if(part.mimeRequiresReview || !part.bodyText || part.bodyHtml || part.attachments.length!==1)throw Error('unreadable')
     const file=part.attachments[0] as {contentBase64:string;filename:string;contentType:string;sha256:string;sourceRole:string}
     const content=Buffer.from(file.contentBase64,'base64')
     // The only permitted bytes are the synthetic CSV built above. No general malware verdict.
     if(!content.equals(csv)||sha(content)!==file.sha256||file.filename!=='mars.csv'||
        file.contentType!=='text/csv'||file.sourceRole!=='attachment')throw Error('wrong_attachment')
     return {part,file,content,text:part.bodyText+'\n\n'+file.filename+'\n'+content.toString('utf8').replace(/\r\n/g,'\n')}
   }
   const {part,file}=checked(raw)
   const receipt=captureManualMailboxReceipt({internalDate:new Date('2027-04-05T00:00Z'),source:raw,
     mailbox:inbox,mailboxId:q.mailboxId,mailboxFingerprint:fingerprint,uidValidity:'1',uid:4})
   expect(receipt?.rawSha256).toBe(proof.raw_sha256)
   const msg=await store({
     sourceCollision:false,inboundId:crypto.randomUUID(),environment:'production',mailbox:inbox,mailboxCompanyId:null,
     [MANUAL_MAILBOX_RECEIPT]:receipt,senderVerification:proof,fromEmail:sender,messageId,
     inReplyTo:part.inReplyTo,references:part.references,autoReplyHeaders:part.autoReplyHeaders,sourceFingerprint:sha('source:'+sha(raw)),
     extraction:{rawSha256:sha(raw),complete:true,caseSource:'subject',caseNumbers:[q.caseNumber],
       kind:'answer',files:[{sha256:file.sha256,safety:'clean'}],rows:[{...row,fileSha256:file.sha256}]},
   })
   expect(await persistMissingValuesReply(db,msg,verified)).toMatchObject({status:'manual',reason:'initial_review'})
   const ref={inboundId:msg.inboundId,companyId:q.companyId}
   const base=earlier[0].repo
   let stored=raw
   const repo:SeriesReviewPort={
     ...base,
     display:async(_tx,target,rows)=>{
       if(target.companyId!==q.companyId||target.inboundId!==msg.inboundId)return null
       const {text}=checked(stored)
       return {companyName:'Fiktiv elhandel',rawSha256:sha(stored),
         original:{from:sender,subject,receivedAt:'2027-04-05T00:00:00Z',text},
         details:rows.map(r=>({row:r,customerName:'Testkund',gridOwnerName:'Testnät'}))}
     },
     source:async(...args)=>{
       const x=await base.source(...args)
       const parsed=checked(stored)
       const bytes=parsed.content
       x.email={...x.email!,inboundId:msg.inboundId,messageSha256:sha(stored),fileSha256:sha(bytes),
         content:{format:'csv',fileName:parsed.file.filename,bytes,expectedUnit:'kWh',decimalSeparator:','}}
       return x
     },
   }
   const shown=await showInitialReply(db,ref,repo)
   expect(shown.ordinal).toBe(21)
   expect(shown.rows[0].values).toEqual(expected)
   let disclosed=false
   await expect(showInitialReply(db,ref,{...repo,authorize:async()=>null,display:async()=>{
     disclosed=true;return null
   }})).rejects.toThrow('review_not_authorized')
   expect(disclosed).toBe(false)
   for(const earlierMail of earlier){
     const x=await showInitialReply(db,earlierMail.ref,earlierMail.repo)
     await confirmInitialReply(db,earlierMail.ref,x.digest,earlierMail.repo)
   }
   const latest=await showInitialReply(db,ref,repo)
   expect(latest).toEqual(shown)
   const approvals=async()=>(await db.query<{n:number}>('select count(*)::int as n from gridex_missing_values.complete_initial_review where company_id=$1',[q.companyId])).rows[0].n
   expect(await approvals()).toBe(20)

   let viewed=false,requests=0,errors=0,actionCalls=0
   repo.hasViewed=async(_tx,target,viewer,digest)=>viewed&&target.inboundId===ref.inboundId&&
     target.companyId===ref.companyId&&actor===viewer&&digest===shown.digest
   const submit=async(form:FormData)=>{actionCalls++;await confirmInitialForm(db,ref,form,repo)}
   const render=(companyId:string)=>renderToStaticMarkup(createElement(MissingValuesReview,{
     isSuperAdmin:true,companyId,companyName:shown.companyName,confirmAction:submit,
     items:[{...shown,reviewToken:shown.digest}],
   }))
   const forged=new FormData()
   forged.set('reviewed','yes')
   forged.set('reviewToken',shown.digest)
   await expect(confirmInitialForm(db,ref,forged,repo)).rejects.toThrow()
   const before=[await count('verified_answer'),await count('series_review'),await count('complete_initial_review')]
   const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--disk-cache-size=1']})
   try {
     const context=await browser.newContext({offline:true,serviceWorkers:'block',viewport:{width:375,height:720}})
     await context.route('**/*',route=>{requests++;return route.abort()})
     const page=await context.newPage()
     page.on('pageerror',()=>errors++)
     page.setDefaultTimeout(5800)
     await page.setContent(render(first.companyId))
     expect(await page.locator('pre,button,table,form').count()).toBe(0)
     await page.setContent(render(ref.companyId))
     await page.addStyleTag({content:readFileSync('../preview.css','utf8')})
     const bounds=()=>page.locator('section[aria-label]').evaluateAll(nodes=>nodes.map(el=>{
       const {left,right,top,bottom}=el.getBoundingClientRect()
       return {left,right,top,bottom,overflow:el.scrollHeight>el.clientHeight,
         scrollable:getComputedStyle(el).overflowY==='auto'}
     }))
     const mobile=await bounds()
     expect(mobile.length).toBe(2)
     expect(mobile[0].bottom).toBeLessThan(mobile[1].top)
     expect(mobile.every(x=>x.scrollable&&x.overflow)).toBe(true)
     await page.setViewportSize({width:1500,height:940})
     const wide=await bounds()
     expect(wide.length).toBe(2)
     expect(wide[0].right).toBeLessThan(wide[1].left)
     expect(wide[0].top).toBe(wide[1].top)
     expect(wide.every(x=>x.scrollable&&x.overflow)).toBe(true)
     expect(await page.locator('pre').textContent()).toBe(shown.original.text)
     expect(await page.getByRole('button').count()).toBe(1)
     const cells=await page.locator('tbody tr').evaluateAll(rows=>rows.map(v=>({
       row:Number(v.querySelector('th')?.textContent),
       start:v.querySelectorAll('time')[0].dateTime,
       end:v.querySelectorAll('time')[1].dateTime,
       kWh:v.querySelector('td:last-child')?.textContent?.replace(',','.'),
     })))
     expect(cells).toEqual(expected)
     expect(cells.length).toBe(743)
     expect([await count('verified_answer'),await count('series_review'),await count('complete_initial_review')]).toEqual(before)
     await page.evaluate(()=>{
       document.addEventListener('submit',e=>{
         e.preventDefault();e.stopImmediatePropagation()
         document.title=JSON.stringify([...new FormData(e.target as HTMLFormElement,e.submitter)])
       },{capture:true})
     })
     expect(actionCalls).toBe(0)
     viewed=true
     await page.getByRole('button',{name:'Bekräfta koppling och värden'}).click()
     const fields:[string,string][]=JSON.parse(await page.title())
     expect(fields).toEqual([['reviewToken',shown.digest],['reviewed','yes']])
     const form=new FormData()
     for(const [name,value] of fields)form.append(name,value)
     stored=changed
     await expect(confirmInitialForm(db,ref,form,repo)).rejects.toThrow('wrong_letter')
     stored=raw
     await expect(confirmInitialForm(db,ref,form,{...repo,authorize:async()=>null})).rejects.toThrow('review_not_authorized')
     expect([await count('verified_answer'),await count('series_review'),await count('complete_initial_review')]).toEqual(before)
     await submit(form)
     await expect(submit(form)).rejects.toThrow()
     expect([await count('verified_answer'),await count('series_review'),await count('complete_initial_review')]).toEqual([before[0]+1,before[1]+1,before[2]])
     expect(await approvals()).toBe(20)
     expect(requests).toBe(0)
     expect(errors).toBe(0)
     console.log('Signerad CSV · ändrad CSV nekad · behörighet omprövad · annat bolag dolt · 743 av 743 · 2 fält · 1 beslut · 1 nekat omtag · 0 webbanrop')
   } finally {await browser.close()}
 },30_000)


it('ingen efterhandskoppling om leveransen saknade styrkt historik när frågan skapades',async()=>{
 const q={...first,companyId:crypto.randomUUID(),customerId:crypto.randomUUID(),questionId:crypto.randomUUID(),
   caseNumber:'GX-MV-'+'J'.repeat(32),sentMessageId:'<no-proof@network.test>'}
 await addQuestion(q,true)
 await db.query('update public.customer_supply_periods set qualified=true where company_id=$1',[q.companyId])
 const {ref,repo}=await prepare(q)
 await expect(showInitialReply(db,ref,repo)).rejects.toThrow('missing_values_review_stale')
 expect((await db.query('select 1 from gridex_missing_values.question_evidence where question_id=$1',[q.questionId])).rows).toEqual([])
 expect((await db.query('select reason from gridex_missing_values.review where inbound_id=$1',[ref.inboundId])).rows).toEqual([{reason:'initial_review'}])
})
it('kontrollerar avtalets version vid beslut och skyddar det ursprungliga underlaget',async()=>{
 const q={...first,companyId:crypto.randomUUID(),customerId:crypto.randomUUID(),questionId:crypto.randomUUID(),
   caseNumber:'GX-MV-'+'K'.repeat(32),sentMessageId:'<history@network.test>'}
 await addQuestion(q)
 const {ref,repo}=await prepare(q)
 const view=await showInitialReply(db,ref,repo)
 await expect(db.query('update gridex_missing_values.question_evidence set proof=proof where question_id=$1',[q.questionId])).rejects.toThrow('missing_values_review_evidence_locked')
 await expect(db.query('update gridex_missing_values.original_receipt set delivery_digest=delivery_digest where question_id=$1',[q.questionId])).rejects.toThrow('missing_values_review_evidence_locked')
 await db.query("update public.customer_contracts set contract_version='v2' where company_id=$1",[q.companyId])
 await expect(confirmInitialReply(db,ref,view.digest,repo)).rejects.toThrow('missing_values_review_stale')
 expect((await db.query('select 1 from gridex_missing_values.verified_answer where inbound_id=$1',[ref.inboundId])).rows).toEqual([])
})

it('avvisat svar blir aldrig ett godkännande, och väntande brev avgörs alltid för sig',async()=>{
 const q={...first,companyId:crypto.randomUUID(),customerId:crypto.randomUUID(),questionId:crypto.randomUUID(),
   caseNumber:'GX-MV-'+'M'.repeat(32),sentMessageId:'<old-unqualified@network.test>'}
 const valid={...q,customerId:crypto.randomUUID(),questionId:crypto.randomUUID(),
   caseNumber:'GX-MV-'+'N'.repeat(32),sentMessageId:'<verified-history@network.test>'}
 await addQuestion(q,true)
 await addQuestion(valid)
 const bad=await prepare(q)
 const {repo,ref}=bad
 const reason='question_history_unverified'
 const totals=async()=> (await db.query(`select
    (select count(*)::int from gridex_missing_values.complete_initial_review where company_id=$1) checked,
    (select count(*)::int from gridex_missing_values.eligible_initial_review where company_id=$1) eligible,
    (select count(*)::int from gridex_missing_values.rejected_initial_review where company_id=$1) refused`,
    [q.companyId])).rows[0]
 const noRelease=async()=>{
   await expect(db.query(`insert into gridex_missing_values.receipt
    (inbound_id,environment,source_digest,decision,company_id,grid_owner_id,expected_rows,answer_ordinal)
    values(gen_random_uuid(),'production',$1,'matched',$2,$3,1,100)`,[sha('premature-915'),q.companyId,q.gridOwnerId]))
     .rejects.toThrow('missing_values_reviews_incomplete')
 }
 const accept=async(x:Awaited<ReturnType<typeof prepare>>)=>{
   const view=await showInitialReply(db,x.ref,x.repo)
   await confirmInitialReply(db,x.ref,view.digest,x.repo)
 }
 await expect(showInitialReply(db,ref,repo)).rejects.toThrow('missing_values_review_stale')
 const failed=await showRefusal(db,ref,reason,repo)
 expect(failed.ordinal).toBe(1)
 expect(failed).not.toHaveProperty('billingBasis')
 expect(failed).not.toHaveProperty('values')
 const decline=(port:SeriesReviewPort=repo)=>refuseInitialReply(db,ref,failed.digest,reason,true,port)
 await expect(decline({...repo,authorize:async()=>null})).rejects.toThrow()
 await expect(decline({...repo,currentSuperadmin:async()=>null})).rejects.toThrow()
 await expect(decline({...repo,hasViewed:async()=>false})).rejects.toThrow()
 await expect(decline({...repo,display:async(...a)=>({...((await repo.display(...a))!),companyName:'Ändrad'})})).rejects.toThrow()
 await expect(refuseInitialReply(db,ref,failed.digest,'invalid_series',true,repo)).rejects.toThrow()
 await expect(refuseInitialReply(db,ref,failed.digest,reason,false,repo)).rejects.toThrow()
 await expect(refuseInitialReply(db,{...ref,companyId:crypto.randomUUID()},failed.digest,reason,true,repo)).rejects.toThrow()
 await expect(confirmInitialReply(db,ref,failed.digest,repo)).rejects.toThrow()
 const firstGood=await prepare(valid)
 const waiting=await showRefusal(db,firstGood.ref,'invalid_series',firstGood.repo)
 await expect(confirmInitialReply(db,firstGood.ref,waiting.digest,firstGood.repo)).rejects.toThrow()
 await accept(firstGood)
 await expect(refuseInitialReply(db,firstGood.ref,waiting.digest,'invalid_series',true,firstGood.repo)).rejects.toThrow()
 for(let n=2;n<=19;n++)await accept(await prepare(valid))
 expect(await totals()).toEqual({checked:19,eligible:0,refused:0})
 const replacement=await prepare(valid)
 const held=await prepare(valid)
 const pending=await showInitialReply(db,held.ref,held.repo)
 expect(pending.ordinal).toBe(22)
 await noRelease()
 expect(await decline()).toEqual({rejected:true,approved:0,closeCase:false})
 expect(await totals()).toEqual({checked:19,eligible:0,refused:1})
 await noRelease()
 await expect(decline()).rejects.toThrow()
 await expect(showInitialReply(db,ref,repo)).rejects.toThrow()
 await expect(db.query('update gridex_missing_values.rejected_initial_review set reason=$2 where inbound_id=$1',[ref.inboundId,'invalid_series']))
   .rejects.toThrow('missing_values_review_evidence_locked')
 await expect(db.query(`insert into gridex_missing_values.verified_answer
    select inbound_id,row_index,company_id,environment,clock_timestamp(),$2
      from gridex_missing_values.answer_row where inbound_id=$1`,[ref.inboundId,actor])).rejects.toThrow('missing_values_already_rejected')
 expect((await db.query('select reason,reviewer_id,source_digest from gridex_missing_values.rejected_initial_review where inbound_id=$1',
    [ref.inboundId])).rows).toEqual([{reason,reviewer_id:actor,source_digest:bad.msg.extraction.rawSha256}])
 expect((await db.query('select closed_at from gridex_missing_values.question where id=$1',[q.questionId])).rows).toEqual([{closed_at:null}])
 expect((await persistMissingValuesReply(db,bad.msg,verified)).status).toBe('duplicate')
 await accept(replacement)
 expect(await totals()).toEqual({checked:20,eligible:0,refused:1})
 await noRelease()
 const later=await prepare(valid)
 expect(await showInitialReply(db,held.ref,held.repo)).toEqual(pending)
 await accept(held)
 expect(await totals()).toEqual({checked:20,eligible:0,refused:1})
 await noRelease()
 await accept(later)
 expect(await totals()).toEqual({checked:20,eligible:20,refused:1})
 const time=(stamp:string)=>{
   const offset=Date.parse(stamp)<Date.parse('2027-03-28T01:00Z')?1:2
   return new Date(Date.parse(stamp)+3600000*offset).toISOString().slice(0,16)+'+0'+offset+':00'
 }
 const csv=Buffer.from(['Anläggnings-ID;Från;Till;Värde;Enhet',...readings.map(x=>
    [valid.facilityId,time(x.start),time(x.end),'0,4','kWh'].join(';'))].join('\n'))
 const current=await makeLetter('fresh-915',false,sender,valid,[valid.sentMessageId],csv.toString('base64').match(/.{1,76}/g)!.join('\r\n')+'\r\n')
 current.extraction.files=[{sha256:sha(csv),safety:'clean'}]
 current.extraction.rows=[{...row,fileSha256:sha(csv)}]
 await store(current)
 expect((await persistMissingValuesReply(db,current,verified)).status).toBe('matched')
 const request={...valid,direction:'consumption' as const,resolution:'hour' as const}
 const release:ReconciliationInput={request,authorized:true,unambiguous:true,complete:true,maxKWhPerInterval:'4',ediel:null,
   email:{scope:request,verified:true,safe:true,inboundId:current.inboundId,messageSha256:current.extraction.rawSha256,
     fileSha256:sha(csv),productionReplyOrdinal:24,initialReviewRequired:false,review:null,
     content:{format:'csv',fileName:'mars.csv',bytes:csv,expectedUnit:'kWh',decimalSeparator:','}}}
 const final=await db.transaction(tx=>reconcileLockedReply(tx,release))
 expect(final).toMatchObject({status:'ready',closeCase:true,billingBasis:{totalKWh:'297.2'}})
 for(const [prior,ordinal] of [[bad,1],[replacement,21],[held,22],[later,23]] as const){
   const result=await db.transaction(tx=>reconcileLockedReply(tx,{...release,email:{...release.email!,
      inboundId:prior.ref.inboundId,messageSha256:prior.msg.extraction.rawSha256,productionReplyOrdinal:ordinal}}))
   expect(result).toMatchObject({status:'review',closeCase:false})
   expect(result).not.toHaveProperty('billingBasis')
 }
 const results=await db.query(`select answer_ordinal,decision,reason from gridex_missing_values.receipt
    where company_id=$1 and answer_ordinal in (1,21,22,23,24) order by answer_ordinal`,[q.companyId])
 expect(results.rows).toEqual([...([1,21,22,23].map(answer_ordinal=>({answer_ordinal,decision:'manual',reason:'initial_review'}))),
   {answer_ordinal:24,decision:'matched',reason:null}])
 const other={...q,companyId:crypto.randomUUID(),customerId:crypto.randomUUID(),questionId:crypto.randomUUID(),
   caseNumber:'GX-MV-'+'O'.repeat(32),sentMessageId:'<different-company@network.test>'}
 await addQuestion(other)
 const otherFirst=await prepare(other)
 expect((await showInitialReply(db,otherFirst.ref,otherFirst.repo)).ordinal).toBe(1)
})
})
