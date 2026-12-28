// Local proof for already issued, positive E66 replies. The fixture supplies
// originals, actor assignments, object storage and the final sent status.
// Real code handles replay, queuing, MIME archival, SMTP/TLS and matching.
// No live tenant, external relay or production delivery worker is involved.
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import tls, { createServer } from 'node:tls'
import { PGlite } from '@electric-sql/pglite'
import forge from 'node-forge'
import PostalMime from 'postal-mime'
import { expect, it, vi } from 'vitest'
import { functionDdl, tableDdl, tableIndexes } from './helpers/canonicalPgliteSchema'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import { buildContrlDraft, buildAperakDraft } from '@/lib/ediel/ack'
import { createAckIfMissing } from '@/lib/ediel/flows/utiltsDataRequest.part-1'
import { qualifyInboundAckSourceCandidates } from '@/lib/ediel/ack/sourceCorrelation'
import { sendEdielEmail } from '@/lib/email/sendEdielEmail'
import type { EdielMessageRow } from '@/lib/ediel/types'

const tlsApi=tls as typeof tls & { getCACertificates:(type:'default')=>string[];setDefaultCACertificates:(certs:string[])=>void }
const io = vi.hoisted(() => ({ db:null as unknown as PGlite, bytes:new Map<string,Buffer>() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService:{
  ...pgliteServiceClient(() => io.db),
  storage:{ from:(bucket:string) => {
    expect(bucket).toBe('ediel-files')
    return {
      async upload(path:string, raw:Buffer) {
        expect(io.bytes.has(path)).toBe(false)
        io.bytes.set(path,Buffer.from(raw))
        return {error:null}
      },
      async download(path:string) {
        return {data:{arrayBuffer:async()=>Buffer.from(io.bytes.get(path)!)},error:null}
      },
    }
  } },
}}))

const company=randomUUID(), actor=randomUUID(), peer=randomUUID()
const me='supplier@example.invalid', dso='network@example.invalid'
const hash=(raw:string|Buffer)=>createHash('sha256').update(raw).digest('hex')
const families=['CONTRL','APERAK'] as const
const query=async <T=Record<string,unknown>>(sql:string,args:unknown[]=[]) => (await io.db.query<T>(sql,args)).rows
async function setup() {
  io.db=new PGlite()
  const tables=['ediel_messages','ediel_message_events','ediel_message_payloads','ediel_outbox','inbound_email_messages','inbound_processing_jobs']
  await io.db.exec(`
    create role service_role;
    create schema gridex_e66_intake;
    create schema gridex_ediel_retention;
    ${tables.map(table=>tableDdl('public.'+table)).join('\n')}
    ${tableIndexes('public.ediel_outbox').find(sql=>sql.includes('ediel_outbox_lock_key_uidx'))}
    ${tableDdl('gridex_e66_intake.work')}
    ${tableDdl('gridex_e66_intake.reply_transport_start')}
    insert into gridex_e66_intake.reply_transport_start(started_at) values ('2026-01-01');
    ${functionDdl('gridex_e66_intake.reply_transport_covers_v1')}
    ${functionDdl('public.gridex_e66_reply_may_queue_v1')}
    ${tableDdl('gridex_ediel_retention.blob_tombstones')}
    ${functionDdl('public.ediel_require_source_bytes_available_v1')}
    create table public.company_memberships(company_id uuid,user_id uuid,status text,is_active boolean,accepted_at timestamptz);
    create table public.user_profiles(id uuid,user_status text);
    insert into public.user_profiles values ('${actor}','active');
    insert into public.company_memberships values ('${company}','${actor}','active',true,now());
    create function public.gridex_actor_has_company_permission(p_actor_user_id uuid,p_company_id uuid,p_permission text)
      returns boolean language sql as $$ select $1='${actor}' and $2='${company}' and $3='communication.write' $$;
    -- The proof starts with pre-existing answers. This fixture is not a test of original issuance.
    create table public.issued(reply uuid primary key, source uuid, fingerprint text, source_hash text);
    create function public.gridex_read_outbound_acks_for_source_v2(p_source_message_id uuid,p_ack_family text,p_actor_user_id uuid,p_phase text)
      returns jsonb language sql as $$
        select jsonb_build_object('version',2,'executionActorUserId',$3,'executionPhase',$4,
          'sourceMessageId',$1,'sourcePayloadHash',i.source_hash,'environment',m.environment,'companyId',m.company_id,
          'originals',jsonb_agg(jsonb_build_object('status','qualified','message',to_jsonb(m),'payloadHash',i.fingerprint)))
        from issued i join ediel_messages m on m.id=i.reply and m.related_message_id=i.source
        where i.source=$1 and m.message_family=$2 and m.company_id='${company}' and $3='${actor}' and $4='prepare'
        group by i.source_hash,m.company_id,m.environment
      $$;
    grant select,insert,update on all tables in schema public to service_role;
  `)
}

function e66(day:number) {
  const num=String(day).padStart(2,'0'), ref='DOC'+num, interchange='FILE'+num, tx='SITE'+num
  const stamp=(n:number)=>new Date(Date.UTC(2026,1,day,0,n)).toISOString().replace(/\D/g,'').slice(0,12)
  const segments=[
    "UNH+1+UTILTS:D:02B:UN:E5SE5A", "BGM+E66::260+"+ref+"+9+AB", 'DTM+137:'+stamp(1860)+':203',
    'DTM+735:?+0100:406','MKS+23+E02::260','NAD+MS+99901:SVK:260','NAD+MR+99902:SVK:260','NAD+DDQ',
    'IDE+24+'+tx,'LOC+172+735999260000000011::9','LOC+239+TES:SVK:260','LIN+++8716867000030:::9',
    'DTM+324:'+stamp(0)+stamp(1440)+':719','DTM+597:'+stamp(1440)+':203','DTM+354:15:806','STS+7++E88::260','MEA+AAZ++KWH',
  ]
  for(let n=0;n<96;n++) segments.push('SEQ++'+(n+1),'QTY+136:0.1','DTM+597:'+stamp(n*15)+':203','STS+7++21::260')
  segments.push('UNT+'+(segments.length+1)+'+1')
  const raw=["UNA:+.? ","UNB+UNOC:3+99901:ZZ+99902:ZZ+"+stamp(1860).slice(2,8)+':0700+'+interchange+'++23-DDQ-E66-T++1++1',...segments,'UNZ+1+'+interchange].join("'\n")+"'"
  return {raw,ref,interchange,tx}
}
async function seed(day:number) {
  const {raw,ref,interchange,tx}=e66(day)
  expect(raw.match(/QTY\+136:/g)).toHaveLength(96)
  const mime=['From: '+dso,'To: '+me,'Message-ID: <'+interchange+'@example.invalid>','MIME-Version: 1.0',
    'Content-Type: application/edifact','Content-Transfer-Encoding: base64','',Buffer.from(raw).toString('base64'),''].join('\r\n')
  const email=randomUUID()
  await query('insert into inbound_email_messages(id,company_id,raw_email,raw_edifact_payload) values($1,$2,$3,$4)',[email,company,mime,raw])
  await query('insert into inbound_processing_jobs(company_id,inbound_email_message_id,status,finished_at) values($1,$2,$3,now())',[company,email,'completed'])
  const [source]=await query<EdielMessageRow>(`insert into ediel_messages(company_id,inbound_email_message_id,direction,message_family,message_code,
    sender_ediel_id,receiver_ediel_id,sender_email,receiver_email,interchange_reference,external_reference,transaction_reference,
    application_reference,raw_payload,message_received_at,environment) values ($1,$2,'inbound','UTILTS','E66','99901','99902',$3,$4,$5,$6,$7,
    '23-DDQ-E66-T',$8,$9,'test') returning *`,[company,email,dso,me,interchange,ref,tx,raw,new Date(Date.UTC(2026,1,day+1,6,1))])
  const originals=new Map<string,string>()
  for(const family of families) {
    const draft=family==='CONTRL'?buildContrlDraft({sourceMessage:source,actorUserId:actor}):
      buildAperakDraft({sourceMessage:source,actorUserId:actor,relatedTransactionReference:tx,ackScope:'transaction'})
    expect(draft.relatedMessageId).toBe(source.id)
    expect(draft.senderEmail).toBe(me)
    expect(draft.receiverEmail).toBe(dso)
    expect(draft.ackOutcome).toBe('positive')
    expect(draft.rawPayload).toBeTruthy()
    const id=randomUUID()
    await query(`insert into ediel_messages(id,company_id,direction,message_family,message_code,related_message_id,raw_payload,
      sender_email,receiver_email,ack_outcome,status,environment) values ($1,$2,'outbound',$3,$3,$4,$5,$6,$7,$8,'draft','test')`,
      [id,company,draft.messageFamily,draft.relatedMessageId,draft.rawPayload,draft.senderEmail,draft.receiverEmail,draft.ackOutcome])
    await query('insert into issued values($1,$2,$3,$4)',[id,source.id,hash(draft.rawPayload!),hash(raw)])
    originals.set(family,id)
  }
  return {source,originals,day}
}
type Source=Awaited<ReturnType<typeof seed>>
async function replay(list:Source[]) {
  for(const {source,originals} of list) for(const family of families) {
    const ack=await createAckIfMissing({actorUserId:actor,sourceMessage:source,ackFamily:family,outcome:'positive'})
    expect(ack?.id).toBe(originals.get(family))
    expect(ack?.ack_outcome).toBe('positive')
  }
}

// Disposable TLS server, bound to the IPv4 loopback only. No relay or DNS.
async function localDso() {
  const password=randomUUID()
  const auth='AUTH PLAIN '+Buffer.from('\0'+me+'\0'+password).toString('base64')
  const keys=forge.pki.rsa.generateKeyPair(2048), cert=forge.pki.createCertificate()
  cert.publicKey=keys.publicKey
  cert.serialNumber='01'
  cert.validity.notBefore=new Date(Date.now()-60_000)
  cert.validity.notAfter=new Date(Date.now()+600_000)
  cert.setSubject([{name:'commonName',value:'synthetic.example.invalid'}])
  cert.setIssuer(cert.subject.attributes)
  cert.setExtensions([{name:'basicConstraints',cA:true},{name:'subjectAltName',altNames:[{type:7,ip:'127.0.0.1'}]}])
  cert.sign(keys.privateKey, forge.md.sha256.create())
  const pem=forge.pki.certificateToPem(cert), received:Buffer[]=[]
  const server=createServer({key:forge.pki.privateKeyToPem(keys.privateKey),cert:pem,minVersion:'TLSv1.2'},socket=>{
    let buffer='',data=false,from=false,to=false,authorized=false
    socket.write('220 synthetic.example.invalid ESMTP\r\n')
    socket.on('data',chunk=>{
      buffer+=chunk.toString('latin1')
      while(buffer.includes('\r\n')){
        if(data){
          const end=buffer.indexOf('\r\n.\r\n')
          if(end<0)return
          received.push(Buffer.from(buffer.slice(0,end+2).replace(/^\.\./gm,'.'),'latin1'))
          data=false
          buffer=buffer.slice(end+5)
          socket.write('250 2.0.0 stored locally\r\n')
          continue
        }
        const line=buffer.slice(0,buffer.indexOf('\r\n'))
        buffer=buffer.slice(line.length+2)
        if(line.startsWith('EHLO '))socket.write('250-synthetic.example.invalid\r\n250 AUTH PLAIN\r\n')
        else if(line===auth){authorized=true;socket.write('235 accepted\r\n')}
        else if(authorized&&line==='MAIL FROM:<'+me+'>'){from=true;socket.write('250 OK\r\n')}
        else if(from&&!to&&line==='RCPT TO:<'+dso+'>'){to=true;socket.write('250 OK\r\n')}
        else if(line==='DATA'&&to){data=true;socket.write('354 go ahead\r\n')}
        else if(line==='QUIT')socket.end('221 bye\r\n')
        else socket.end('550 unexpected command or address\r\n')
      }
    })
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const address=server.address()
  if(!address||typeof address==='string')throw Error('Missing local endpoint')
  const defaults=tlsApi.getCACertificates('default')
  tlsApi.setDefaultCACertificates([pem])
  const config={EDIEL_EMAIL_PROVIDER:'strato',EDIEL_SMTP_HOST:'127.0.0.1',EDIEL_SMTP_PORT:String(address.port),
    EDIEL_SMTP_SECURE:'true',EDIEL_SMTP_USER:me,EDIEL_SMTP_FROM:me,EDIEL_SMTP_REPLY_TO:me,EDIEL_SMTP_PASS:password}
  for(const [key,value] of Object.entries(config)) vi.stubEnv(key,value)
  return {received,port:address.port,async close(){
    vi.unstubAllEnvs()
    tlsApi.setDefaultCACertificates(defaults)
    server.close()
    await once(server,'close')
  }}
}
type Receiver=Awaited<ReturnType<typeof localDso>>
type Queued={id:string; ack:string; source:string; family:string; sender:string; receiver:string; raw:string}
async function deliver(server:Receiver,list:Source[]) {
  const rows=await query<Queued>(`select o.id,m.id ack,m.related_message_id source,m.message_family family,m.sender_email sender,
      m.receiver_email receiver,m.raw_payload raw from ediel_outbox o join ediel_messages m on m.id=o.ediel_message_id
      and m.company_id=o.company_id and m.environment=o.environment and m.related_message_id=o.source_message_id
      and m.message_family=o.message_family and m.direction='outbound' and m.ack_outcome='positive'
      where o.status='queued' and o.environment='test' and o.company_id=$1 and o.ack_outcome='positive'
      order by m.id`,[company])
  expect(rows).toHaveLength(2*list.length)
  expect(new Set(rows.map(r=>r.ack))).toEqual(new Set(list.flatMap(s=>[...s.originals.values()])))
  for(const row of rows){
    expect(list.find(s=>s.source.id===row.source)?.originals.get(row.family)).toBe(row.ack)
    expect(row.sender).toBe(me)
    expect(row.receiver).toBe(dso)
    let digest=''
    const count=server.received.length
    const receipt=await sendEdielEmail({to:row.receiver,from:row.sender,subject:row.family,
      attachments:[{filename:'response.edi',content:Buffer.from(row.raw),contentType:'application/edifact'}]},{
      includeLocalSmtpIdentity:true,archiveContext:{companyId:company,messageId:row.ack},
      beforeProviderCall:async binding=>{
        expect(binding.localSmtpEndpoint).toMatchObject({host:'127.0.0.1',port:server.port,secure:true,requireTLS:true,rejectUnauthorized:true})
        digest=String(binding.mimeSha256)
      },
    })
    expect(receipt.accepted).toEqual([dso])
    expect(receipt.rejected).toEqual([])
    expect(server.received).toHaveLength(count+1)
    expect(hash(server.received[count])).toBe(digest)
    // Model the completed worker transition only after real SMTP receipt.
    await query("update ediel_outbox set status='sent',sent_at=now() where id=$1 and status='queued'",[row.id])
  }
}
async function inspect(rawMime:Buffer,items:Source[]){
  const mail=await PostalMime.parse(rawMime)
  expect(mail.from?.address).toBe(me)
  expect(mail.to).toMatchObject([{address:dso}])
  expect(mail.attachments).toHaveLength(1)
  const raw=Buffer.from(mail.attachments[0].content as ArrayBuffer).toString()
  const candidates=items.map(({source})=>({...source,direction:'outbound',company_id:peer,message_sent_at:source.message_received_at}))
  const match=(wire:string)=>qualifyInboundAckSourceCandidates({
    expectedCompanyId:peer,candidates,ackMessage:{id:randomUUID(),company_id:peer,direction:'inbound',environment:'test',raw_payload:wire},
  })
  const result=match(raw)
  expect(result.status,result.reason??'match').toBe('unique')
  if(result.status!=='unique')throw Error('receipt did not identify one original')
  const item=items.find(i=>i.source.id===result.sourceMessage.id)!
  const {ref,interchange,tx}=e66(item.day)
  const {family,outcome}=result.correlation.classification
  if(family!=='CONTRL'&&family!=='APERAK')throw Error('Unexpected receipt family')
  expect(outcome).toBe('positive')
  expect(raw).toContain('UNB+UNOC:3+99902:ZZ+99901:ZZ+')
  if(family==='CONTRL')expect(raw).toContain("UCI+"+interchange+"+99901:ZZ+99902:ZZ+1'")
  else {
    expect(family).toBe('APERAK')
    expect(raw).toContain('BGM+312+')
    expect(raw).toContain("DOC+E66::260+"+ref+"'")
    expect(raw).toContain("RFF+ACW:"+tx+"'")
    expect(raw).toContain("ERC+100::260'")
  }
  if(item.day===1){
    expect(match(raw.replace('99901:ZZ','99909:ZZ')).status).not.toBe('unique')
    expect(match(raw.replace(family==='CONTRL'?interchange:ref,'UNKNOWN')).status).not.toBe('unique')
  }
  const link=await query(`select m.id from ediel_messages m join ediel_message_payloads p on p.ediel_message_id=m.id
    and m.company_id=p.company_id where m.related_message_id=$1 and m.message_family=$2 and p.raw_payload_hash=$3
    and m.raw_payload=$4 and m.company_id=$5`,[item.source.id,family,hash(rawMime),raw,company])
  expect(link).toEqual([{id:item.originals.get(family)}])
  expect(mail.messageId).toBeTruthy()
  return {day:item.day,family,messageId:mail.messageId,digest:hash(rawMime)}
}

async function snapshot(items:Source[]) {
  const sources=items.map(i=>i.source.id)
  const read=async(table:string,where:string,count:number)=>{
    const rows=await query(`select to_jsonb(t)::text row from public.${table} t where ${where} order by t.id`,[sources])
    expect(rows,table).toHaveLength(count)
    return {rows:rows.length,digest:hash(JSON.stringify(rows))}
  }
  const ids='id=any($1::uuid[])', replies='related_message_id=any($1::uuid[])'
  const emails='select inbound_email_message_id from ediel_messages where '+ids
  const ackIds='select id from ediel_messages where '+replies
  return {
    mime:await read('inbound_email_messages','id in ('+emails+')',items.length),
    inbound:await read('inbound_processing_jobs','inbound_email_message_id in ('+emails+')',items.length),
    original:await read('ediel_messages',ids,items.length),
    replies:await read('ediel_messages',replies,2*items.length),
    outgoing:await read('ediel_outbox','source_message_id=any($1::uuid[])',2*items.length),
    events:await read('ediel_message_events','ediel_message_id in ('+ackIds+')',2*items.length),
  }
}

it('delivers both receipts for 28 E66 days, reuses all originals and preserves the earlier MIME and queues',async()=>{
  const server=await localDso()
  try {
    await setup()
    const all:Source[]=[]
    const queuedProof=[] as {before:Awaited<ReturnType<typeof snapshot>>,after:Awaited<ReturnType<typeof snapshot>>}[]
    const batch=async()=>{
      const next:Source[]=[]
      for(let day=1;day<=14;day++) next.push(await seed(all.length+day))
      all.push(...next)
      await replay(next)
      const queued=await snapshot(next)
      await replay(next)
      const after=await snapshot(next)
      expect(after).toEqual(queued)
      queuedProof.push({before:queued,after})
      await deliver(server,next)
      return next
    }
    const first=await batch()
    const older=await snapshot(first)
    await batch()
    expect(await snapshot(first)).toEqual(older)
    const sent=await snapshot(all)
    await replay(all)
    const replayed=await snapshot(all)
    expect(replayed).toEqual(sent)
    await deliver(server,[])
    const after=await snapshot(first)
    expect(after).toEqual(older)
    expect(await query(`select count(*)::int messages,count(*) filter(where message_family='APERAK')::int aperaks
      from ediel_messages`)).toEqual([{messages:84,aperaks:28}])
    expect(await query(`select count(*)::int entries,count(distinct ediel_message_id)::int unique_entries from ediel_outbox`))
      .toEqual([{entries:56,unique_entries:56}])
    expect(server.received).toHaveLength(56)
    const receipts=[]
    for(const mime of server.received) receipts.push(await inspect(mime,all))
    expect(new Set(receipts.map(r=>r.messageId)).size).toBe(56)
    for(const family of families) {
      expect(receipts.filter(r=>r.family===family).map(r=>r.day).sort((a,b)=>a-b)).toEqual(all.map(s=>s.day))
    }
    if(process.env.GRIDEX_E66_TEST_RECEIPTS==='1') console.info('E66-SYNTHETIC '+JSON.stringify({older,after,queuedProof,sent,replayed,receipts}))
  } finally {
    await server.close()
    await io.db?.close()
  }
},120_000)
