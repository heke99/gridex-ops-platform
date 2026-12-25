// r4456: 18.8, NY.54, TR.08. Synthetic inbox only. Stops at a prepared CONTRL.
import { writeSync } from 'node:fs'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { ADDRESS, AGENT_ACTOR, file, id, MAILBOX, prodat, SENDER } from './helpers/sharedAddressStack'
import { parseInboundEmailContent } from '@/lib/inbound-mail/edielEmailParser'
import { applyInboundServiceCheckModes, checkInboundInterchangeService } from '@/lib/ediel/core/inboundServiceChecks'
import { planOmbudContrl } from '@/lib/ediel/ack/ombudContrl'

vi.mock('server-only', () => ({}))
vi.mock('nodemailer', () => ({default:{createTransport(){throw Error('delivery_forbidden')}}}))
const stack = createNativeRestStack()
const total = 5000
const company = (i:number) => id(100+i%20)
const receiver = (i:number) => String(31000+i%20)
const damaged = (i:number) => i%53===1
const badCount = (i:number) => !damaged(i) && i%43===2
const utilts = (i:number) => (i%2===0) !== (Math.floor(i/20)%2===0)

function payload(i:number) {
  if(damaged(i)) return 'Truncated attachment'
  const ref = 'F'+i
  const body = utilts(i)
    ? `UNH+1+UTILTS:D:02B:UN:E5SE5A'BGM+E66+D${i}+9+AB'NAD+MS+${SENDER}:160:SVK'NAD+MR+${receiver(i)}:160:SVK'IDE+24+T${i}'UNT+6+1'`
    : prodat('1',receiver(i)).replace('DOK1','DOK'+i)
  const raw = file([body],ref).replace('23-DDQ-PRODAT',utilts(i)?'23-DDQ-UTILTS':'23-DDQ-PRODAT')
  return badCount(i)?raw.replace('UNZ+1+','UNZ+2+'):raw
}

beforeAll(async()=>{
  await stack.start()
  const db = stack.db()
  await applyForwardMigration(db,'20270120588001_inbound_claim_order')

  // Reverse physical order, timestamps shared by 17 jobs across page boundaries.
  await db.exec(`set session_replication_role=replica;
    insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value,source)
      values ('${AGENT_ACTOR}','EdielId','${ADDRESS}','manual');
    insert into ediel_mailboxes(id,environment,mailbox_name,email_address,is_active,is_shared_platform_mailbox,poll_interval_minutes,imap_host,username,metadata)
      values ('${MAILBOX}','test','Prov','mail@example.invalid',true,true,1,'imap.example.invalid','mail@example.invalid','{"scope":"platform_shared"}');
    ${Array.from({length:20},(_,i)=>`
      insert into companies(id,name,status,lifecycle_status,is_active) values ('${company(i)}','Prov ${i}','active','active',true);
      insert into tenant_ediel_profiles(company_id,environment,market,is_enabled,valid_from) values ('${company(i)}','test','electricity',true,now()-interval '2 days');
      insert into tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value,valid_from)
        values ('${company(i)}','test','${id(500+i)}','EdielId','${receiver(i)}',now()-interval '2 days');
      insert into tenant_actor_roles(company_id,environment,actor_id,role_code,valid_from)
        values ('${company(i)}','test','${id(500+i)}','electricity_supplier',now()-interval '2 days');
      insert into tenant_counterparty_relations(id,company_id,environment,counterparty_actor_id,relation_type,is_enabled,valid_from,edi_agreement_reference,edi_agreement_signed_on,mandate_roles,svk_approved_on)
        values ('${id(700+i)}','${company(i)}','test','${AGENT_ACTOR}','ediel_transport_agent',true,now()-interval '2 days','EDI-1','2020-01-01','{electricity_supplier}','2020-01-01');`).join('')}
    set session_replication_role=origin;`)
  const messages=Array.from({length:total},(_,i)=>({id:id(10000+i),mail:id(20000+i),i,body:payload(i)}))
  await db.query(`with src as (
      select *,now()-interval '1 second'+interval '1 millisecond'*(i/17) stamp
      from jsonb_to_recordset($1::jsonb) v(id uuid,mail uuid,i int,body text)
    ), mail as (
      insert into inbound_email_messages(id,mailbox_id,environment,received_at,body_text)
      select mail,'${MAILBOX}','test',stamp,body from src order by i desc returning id
    )
    insert into inbound_processing_jobs(id,inbound_email_message_id,mailbox_id,created_at)
      select id,mail,'${MAILBOX}',stamp from src order by i desc`,[JSON.stringify(messages)])
  await db.exec('analyze inbound_processing_jobs;analyze inbound_email_messages')
},180_000)
afterAll(async()=>{ await stack.stop() })

function times(a:number[]){
  const sorted=[...a].sort((a,b)=>a-b)
  return [a.reduce((x,y)=>x+y,0)/a.length,sorted[Math.ceil(a.length*.95)-1],sorted.at(-1)!].map(t=>Number(t.toFixed(3)))
}

it('keeps processing the next tenant after each damaged attachment and returns equal timestamps in stable order',async()=>{
  const {resolveTenantForInboundEdiel}=await import('@/lib/inbound-mail/inboundTenantResolver')
  const {claimQueuedInboundProcessingJobs,markInboundProcessingJobFinished}=await import('@/lib/inbound-mail/edielMailboxPoller.part-2')
  const {readInboundLeaseReceipt}=await import('@/lib/inbound-mail/edielMailboxPoller.part-1')
  const elapsed:number[]=[],planMs:number[]=[],sinceStart:number[]=[],claimMs:number[]=[]
  const seen=new Set<number>()
  let wrong=0, shared=0, first='',negative=0, invalid=0
  // One burst. Timers start when the queue becomes available, not at synthetic wire dates.
  // The job worker is stepped explicitly to measure each plan without any delivery path.
  const start=performance.now()
  for(let offset=0;offset<total;offset+=50){
    const t=performance.now()
    const jobs=await claimQueuedInboundProcessingJobs('local-volume',50,'test')
    claimMs.push(performance.now()-t)
    expect(jobs).toHaveLength(50)
    const mail=await stack.db().query<{id:string,body_text:string}>(`select id,body_text from inbound_email_messages where id=any($1::uuid[])`,[jobs.map(j=>j.inbound_email_message_id)])
    const bodies=new Map(mail.rows.map(m=>[m.id,m.body_text]))
    for(const job of jobs){
      const begun=performance.now()
      const i=Number(job.id.slice(-12))-10000
      if(i!==seen.size){
        if(!first) first=seen.size+'→'+i
        wrong++
        if(Math.floor(i/17)===Math.floor(seen.size/17)) shared++
      }
      seen.add(i)
      const receipt=readInboundLeaseReceipt(job)
      if(!receipt || job.attempts_count!==1 || job.inbound_email_message_id!==id(20000+i)) throw Error('claim_invalid')
      const parsed=parseInboundEmailContent({bodyText:bodies.get(job.inbound_email_message_id)})
      if(!parsed) {
        expect(damaged(i)).toBe(true)
        invalid++
      } else {
        const tenant=await resolveTenantForInboundEdiel({parsed,mailboxId:MAILBOX,environment:'test'})
        if(damaged(i) || parsed.messageFamily!==(utilts(i)?'UTILTS':'PRODAT') || tenant.companyId!==company(i) || tenant.status!=='resolved') throw Error('tenant '+i+' '+tenant.reasons.join(','))
        const serviceChecks=applyInboundServiceCheckModes(checkInboundInterchangeService(parsed.rawPayload))
        const ack=planOmbudContrl({rawPayload:parsed.rawPayload,serviceChecks,interchangeReference:'R'+i,messageReference:'1',createdAt:new Date('2026-12-22T07:01:00Z')})
        const done=performance.now()
        planMs.push(done-begun)
        sinceStart.push(done-start)
        if(ack.status!=='planned'||ack.sender.id!==ADDRESS||ack.receiver.id!==SENDER||ack.originalInterchangeReference!=='F'+i
          ||ack.outcome!==(badCount(i)?'negative':'positive')) throw Error('ack '+i+' '+JSON.stringify(ack).slice(0,230))
        if(ack.outcome==='negative') negative++
      }
      const saved=await markInboundProcessingJobFinished({jobId:job.id,authority:{kind:'claim',receipt},
        status:parsed?'done':'manual_review',step:parsed?'ack_planned':'manual_review'})
      if(!saved) throw Error('lost_lease')
      elapsed.push(performance.now()-begun)
    }
    stack.calls.length=0 // Release captured REST statements between batches.
  }
  const ms=performance.now()-start
  const report=JSON.stringify({total,ms,perItem:ms/total,invalid,negative,wrong,shared,first,
    mean_p95_max_ms:{claim50:times(claimMs),item:times(elapsed),plan:times(planMs),fromStart:times(sinceStart)}})
  writeSync(1,'18.8 '+report+'\n')
  expect(seen.size).toBe(total)
  expect({invalid,negative,positive:planMs.length-negative}).toEqual({invalid:95,negative:115,positive:4790})
  expect((await stack.db().query(`select status,count(*)::int jobs from inbound_processing_jobs
    where attempts_count=1 and locked_by is null and locked_at is null and finished_at is not null
    group by status order by status`)).rows).toEqual([{status:'done',jobs:4905},{status:'manual_review',jobs:95}])
  expect(stack.unsupported).toEqual([])
  expect(await claimQueuedInboundProcessingJobs('local-volume',50,'test')).toEqual([])
  expect(wrong,report).toBe(0)
},900_000)

it('retains the environment, stale-lock and retry rules on a separate batch',async()=>{
  const db=stack.db()
  // Run in a rolled-back transaction. Earlier timestamps make this independent of test order.
  await db.exec(`begin;
    insert into inbound_email_messages(id,environment) values ('${id(800)}','test'),('${id(801)}','production');
    insert into inbound_processing_jobs(id,inbound_email_message_id,created_at,status,locked_at,attempts_count)
      values ('${id(900)}','${id(801)}','2020-01-01','queued',null,0),
        ('${id(901)}','${id(800)}','2020-01-01','processing',now(),1),
        ('${id(902)}','${id(800)}','2020-01-01','received',null,0),
        ('${id(903)}','${id(800)}','2020-01-01','retry',null,1),
        ('${id(904)}','${id(800)}','2020-01-01','processing',now()-interval '16 minutes',1);
    set local role service_role;`)
  try {
    expect((await db.query(`select id,attempts_count,error_message from
      claim_inbound_processing_jobs('test',3,'local-recovery',interval '15 minutes')`)).rows).toEqual([
      {id:id(902),attempts_count:1,error_message:null},
      {id:id(903),attempts_count:2,error_message:null},
      {id:id(904),attempts_count:2,error_message:'stale_inbound_lock_reclaimed'},
    ])
  } finally { await db.exec('rollback') }
})
