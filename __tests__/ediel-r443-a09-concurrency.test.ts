// PROV.A09. Teknisk Ediel-anvisning s. 13 och 25: den senaste filen med samma referens avvisas med negativ CONTRL.
// Stop at the actual parse insert, or at the hold of the later file. Never simulate reception SQL or dispatch.
// The worker and manual processor can both see an empty history before either insert.
import { createHash } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { processInboundEmailMessage } from '@/lib/inbound-mail/edielInboundProcessor'
const io=vi.hoisted(()=>({from:vi.fn(),rpc:vi.fn()}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:io}))
vi.mock('@/lib/inbound-mail/inboundTenantResolver',()=>({
  resolveTenantForInboundEdiel:async()=>({status:'resolved',companyId:company,candidates:[],evidence:[],reasons:[]}),
}))
const id=(n:number)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
const company=id(1), first=id(2), second=id(3), box=id(4)
function raw(li = false) {
  return EdifactEnvelopeCodec.encode({ createdAt:new Date('2026-10-01T08:00:00Z'), sender: '90001', senderQualifier: 'ZZ', senderSubAddress: 'S', receiver: '90002', receiverQualifier: 'ZZ', receiverSubAddress: 'R', applicationReference: '23-DDQ-PRODAT', acknowledgementRequest: true, interchangeReference: 'ORIGINAL', environment: 'test', messages: [{ messageReference: 'M', messageTypeToken: 'PRODAT:D:97A:UN:E2SE6A', businessSegments: ['BGM+Z03+DOC+9+AB', 'DTM+137:202610010900:203', 'DTM+ZZZ:1:805', 'NAD+FR+54321:160:SVK+++++++SE', 'NAD+DO+12345:160:SVK+++++++SE', 'LIN+1++735123456789012345:::9', 'CCI++Z13', 'CAV+Z22', ...(li ? ['RFF+LI:ORIGINAL-LI'] : [])] }] })
}

type Row=Record<string,unknown>
type Plan={mailboxId:string;environment:string;sourceSha256:string;rawPayload:string;rawPayloadSha256:string;plannedAt?:string}
type Write={id?:string;company_id:string;inbound_email_message_id:string;validation_report:{interchangeService:{ombudContrl:Plan}}}
const boundary=new Error('end_at_parse_insert')
const at='2026-10-01T08:15:59.990Z', later='2026-10-01T08:16:00.010Z'
async function overlap(same:boolean){
  const payload=raw(true)
  const mime=['MIME-Version: 1.0','Content-Type: text/plain','',payload].join('\r\n')
  const hash=createHash('sha256').update(mime).digest('hex')
  const mails:Row[]=[first,second].map((mailId,i)=>({
    id:mailId,company_id:null,environment:'test',mailbox_id:box,
    created_at:i?'2026-10-01T08:15:01.000Z':'2026-10-01T08:00:01.000Z',
    received_at:i?'2026-10-01T08:15:00Z':'2026-10-01T08:00:00Z',updated_at:at,
    raw_email:mime,body_text:payload,imap_uid_validity:17,imap_uid:51+i,
    imap_account_scope:'a'.repeat(64),imap_folder:'INBOX',received_at_source:'imap_internal_date',
    raw_mailbox_bytes_sha256:hash,raw_message_sha256:hash,raw_edifact_payload:payload,has_attachments:false,
    sender_ediel_id:'90001',interchange_reference:'ORIGINAL',match_payload:{},
    ediel_mailboxes:{id:box,company_id:null,environment:'test',metadata:{scope:'platform_shared'}},
  }))
  const reads:string[]=[], writes:Write[]=[], holds:Row[]=[]
  let arrived!:()=>void, release!:()=>void
  const paused=new Promise<void>(resolve=>{arrived=resolve})
  const resume=new Promise<void>(resolve=>{release=resolve})
  io.rpc.mockImplementation(async(name:string)=>{
    if(name!=='ediel_read_unattributed_technical_intake_v1')throw Error(name)
    return {data:null,error:null}
  })
  io.from.mockImplementation((table:string)=>{
    const filters:Row={}
    let write:Write|undefined, held:Row|undefined
    // Ärendet för den avvisade filen. Den första körningen väntar här.
    const kept=async()=>{
      if(table==='inbound_processing_jobs'&&!reads.length){reads.push(String(filters.inbound_email_message_id));arrived();await resume}
      return {data:write?[{id:id(9)}]:[],error:null}
    }
    const matching=(row:Row)=>Object.entries(filters).every(([k,v])=>row[k]===v)
    return {
      select(){return this}, order(){return this}, is(){return this}, in(){return this},
      update(row:Row){held=row;return this},
      then(resolve:(value:unknown)=>void,reject:(error:unknown)=>void){
        if(table==='inbound_email_messages')return resolve({data:null,error:null})
        expect(['inbound_processing_jobs','ediel_unresolved_items']).toContain(table)
        kept().then(resolve,reject)
      }, eq(k:string,v:string){filters[k]=v;return this},
      async maybeSingle(){
        expect(table).toBe('inbound_email_messages')
        const mail=mails.find(matching)
        if(held&&mail){expect(mail.company_id).toBeNull();holds.push({id:mail.id,...held});Object.assign(mail,held)}
        return {data:mail?structuredClone(mail):null,error:null}
      },
      async limit(n:number){
        if(table==='inbound_email_attachments')return {data:[],error:null}
        if(table==='inbound_email_messages'){
          expect(filters).toEqual({sender_ediel_id:'90001',environment:'test',interchange_reference:'ORIGINAL'})
          return {data:mails.filter(matching).slice(0,n).map(({id,received_at,received_at_source})=>({id,received_at,received_at_source})),error:null}
        }
        expect(table).toBe('inbound_ediel_parse_results')
        // Bara den första filen läses för ett bolag.
        expect(filters).toEqual({company_id:company,inbound_email_message_id:first})
        expect(n).toBe(1)
        reads.push(first)
        arrived();await resume
        return {data:[],error:null}
      },
      insert(row:Write){write=row;return this},
      async single(){
        expect(table).toBe('inbound_ediel_parse_results')
        if(!write)throw Error('missing_insert')
        writes.push(write)
        throw boundary
      },
    }
  })
  const run=async(mail:string,worker:boolean)=>{
    try{
      const result=await processInboundEmailMessage({inboundEmailMessageId:mail,actorUserId:id(worker?5:6),...(worker?{expectedEnvironment:'test' as const}:{})})
      return result.status
    }catch(error){if(error!==boundary)throw error;return 'parsed'}
  }
  vi.setSystemTime(new Date(at))
  const worker=run(same?second:first,true).catch((error:Error)=>error.message)
  try{
    await Promise.race([paused,worker])
    expect(reads).toHaveLength(1)
    vi.setSystemTime(new Date(later))
    expect(await run(second,false)).toBe('manual_review')
    expect([writes.length,holds.length]).toEqual([0,1])
    release()
    // Bara en körning får spara filens svar. Den andra stannar.
    expect(await worker).toBe(same?'inbound_packaging_source_changed':'parsed')
  }finally{release();vi.useRealTimers()}
  expect(reads).toEqual([same?second:first])
  expect(writes.map(r=>[r.company_id,r.inbound_email_message_id])).toEqual(same?[]:[[company,first]])
  expect(holds).toMatchObject([{id:second,match_status:'interchange_file_rejected',processing_status:'manual_review'}])
  const kept=(holds[0].match_payload as {authorizesBusinessEffect:boolean;interchangeService:{ombudContrl:Plan&Row}})
  expect(kept.authorizesBusinessEffect).toBe(false)
  const plans=[kept.interchangeService.ombudContrl,...writes.map(r=>r.validation_report.interchangeService.ombudContrl)]
  const uci=plans.map(p=>tokenizeEdifact(p.rawPayload).segments.find(s=>s.tag==='UCI')?.raw)
  return {plans,uci}
}

it('A09 worker and direct reprocess on same duplicate must agree on CONTRL bytes across minute boundary',async()=>{
  const {plans,uci}=await overlap(true)
  expect(uci).toEqual(['UCI+ORIGINAL+90001:ZZ:S+90002:ZZ:R+4'])
  expect(plans[0]).toMatchObject({mailboxId:box,environment:'test',sent:false,status:'planned',rejectingDefectIds:['A-UNB-DUBBLETT'],plannedAt:later})
  expect(plans[0].rawPayloadSha256).toBe(createHash('sha256').update(plans[0].rawPayload).digest('hex'))
})

it('A09 both physical arrivals already retained before two initial reads preserve earlier positive and later negative UCI',async()=>{
  const {uci}=await overlap(false)
  expect(uci).toEqual(['UCI+ORIGINAL+90001:ZZ:S+90002:ZZ:R+4','UCI+ORIGINAL+90001:ZZ:S+90002:ZZ:R+1'])
})
