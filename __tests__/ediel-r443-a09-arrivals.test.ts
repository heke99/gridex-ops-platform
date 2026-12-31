// A09 S2, only the actual syntax and service stages. No ACK port or database.
import {describe,it,expect,vi} from 'vitest'
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { validateEdifactSyntax } from '@/lib/ediel/core/syntaxValidator'
import { withActiveInboundServiceRejections } from '@/lib/ediel/core/inboundServiceChecks'
import { findInterchangeReferenceReuse, InterchangeOrderUnprovenError } from '@/lib/inbound-mail/interchangeReferenceReuse'
const io=vi.hoisted(()=>({from:vi.fn()}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:io}))
// Brevet har varken Message-ID eller kontrollsumma, så det kan inte visas vara en kopia av ett annat.
const alone=(id:string)=>({data:{id,internet_message_id:null,raw_edifact_payload:null,raw_email:null,raw_mailbox_bytes_sha256:null},error:null})
function raw(li = false) {
  return EdifactEnvelopeCodec.encode({ createdAt:new Date('2026-10-01T08:00:00Z'), sender: '90001', senderQualifier: 'ZZ', senderSubAddress: 'S', receiver: '90002', receiverQualifier: 'ZZ', receiverSubAddress: 'R', applicationReference: '23-DDQ-PRODAT', acknowledgementRequest: true, interchangeReference: 'ORIGINAL', environment: 'test', messages: [{ messageReference: 'M', messageTypeToken: 'PRODAT:D:97A:UN:E2SE6A', businessSegments: ['BGM+Z03+DOC+9+AB', 'DTM+137:202610010900:203', 'DTM+ZZZ:1:805', 'NAD+FR+54321:160:SVK+++++++SE', 'NAD+DO+12345:160:SVK+++++++SE', 'LIN+1++735123456789012345:::9', 'CCI++Z13', 'CAV+Z22', ...(li ? ['RFF+LI:ORIGINAL-LI'] : [])] }] })
}


it('A09 S2 an already retained later duplicate cannot invalidate the first syntax decision',async()=>{
  const data=[51,52].map((uid,i)=>({id:'00000000-0000-4000-8000-0000000000'+uid,mailbox_id:'00000000-0000-4000-8000-000000000004',
    environment:'test',sender_ediel_id:'90001',interchange_reference:'ORIGINAL',
    imap_uid:uid,imap_uid_validity:17,imap_account_scope:'a'.repeat(64),imap_folder:'INBOX',
    received_at:i?'2026-10-01T08:15:00Z':'2026-10-01T08:00:00Z',received_at_source:'imap_internal_date',
    created_at:i?'2026-10-01T08:15:01Z':'2026-10-01T08:00:01Z'}))
  io.from.mockImplementation(table=>{
    expect(table).toBe('inbound_email_messages')
    const filters:Record<string,string>={}
    return {select(){return this},order(){return this},eq(k:string,v:string){filters[k]=v;return this},async maybeSingle(){return alone(filters.id)},async limit(n:number){
      expect(filters).toEqual({environment:'test',sender_ediel_id:'90001',interchange_reference:'ORIGINAL'})
      return {data:data.slice(0,n).map(({id,received_at,received_at_source})=>({id,received_at,received_at_source})),error:null}
    }}
  })
  const payload=raw(true)
  const syntax=validateEdifactSyntax({raw_payload:payload,message_family:'PRODAT',message_code:'Z03',direction:'inbound',
    status:'received',syntax_check_status:'not_checked',validation_report:{},failure_reason:null})
  const base=withActiveInboundServiceRejections(syntax,payload)
  expect(base.issues.filter(i=>i.severity==='error')).toEqual([])
  expect(base.ok).toBe(true)
  const decisions=await Promise.all(data.map(async row=>{
    const reuse=await findInterchangeReferenceReuse({inboundEmailMessageId:row.id,environment:'test',senderEdielId:'90001',
      interchangeReference:'ORIGINAL',requireSuccessfulRead:true})
    const selected=withActiveInboundServiceRejections(syntax,payload,undefined,reuse)
    return {ok:selected.ok,errors:selected.issues.filter(i=>i.severity==='error').map(i=>i.code)}
  }))
  expect(decisions).toEqual([{ok:true,errors:[]},{ok:false,errors:['interchange_reference_reused']}])
})

const check = (id: string) => findInterchangeReferenceReuse({inboundEmailMessageId:id, environment:'production',
  senderEdielId:'90001', interchangeReference:'ORIGINAL', requireStoredMatch:true})

function directory(rows: {id:string; received_at:string; received_at_source:string|null}[]) {
  io.from.mockImplementation(()=>{
    const filters: Record<string,string>={}
    let ordered=false,uncertain=false
    return {select(){return this}, order(k:string){expect(k).toBe('received_at');ordered=true;return this},
      or(expression:string){expect(expression).toBe('received_at_source.is.null,received_at_source.neq.imap_internal_date');uncertain=true;return this},
      eq(k:string,v:string){filters[k]=v;return this},
      async maybeSingle(){return alone(filters.id)},
      async limit(n:number){
        expect(filters).toMatchObject({environment:'production',sender_ediel_id:'90001',interchange_reference:'ORIGINAL'})
        const selected=rows.filter(r=>(!filters.id||r.id===filters.id)&&(!uncertain||r.received_at_source!=='imap_internal_date'))
        if(ordered) selected.sort((a,b)=>a.id==='one'?-1:b.id==='one'?1:a.received_at.localeCompare(b.received_at))
        return {data:selected.slice(0,n),error:null}
      }}
  })
}
const original = {id:'one', received_at:'2026-10-01T10:00:00.000001+02:00', received_at_source:'imap_internal_date'}
it('A09 uses physical instants at PostgreSQL precision and verifies the owner beyond two arrivals', async()=>{
  directory([...['four','three','two'].map((id,i)=>({...original,id,received_at:'2026-10-01T08:00:00.00000'+(4-i)+'Z'})),original])
  expect(await check('one')).toEqual([])
  expect(await check('four')).toMatchObject([{defectId:'A-UNB-DUBBLETT'}])
  await expect(check('other')).rejects.toThrow('interchange_reception_unproven')
})
it('A09 rejects a later file even when the two earlier files share one instant', async()=>{
  const first={...original,received_at:'2026-10-01T08:00:00Z'}
  directory([first,{...first,id:'two'},{...first,id:'three',received_at:'2026-10-01T08:00:01Z'}])
  expect(await check('three')).toMatchObject([{defectId:'A-UNB-DUBBLETT'}])
  for(const id of ['one','two']) await expect(check(id)).rejects.toThrow('interchange_reception_unproven')
})
it.each([{received_at:'2026-10-01T08:00:00.000001Z'}, {received_at:'bad'}, {received_at_source:'poll_observed_at'}, {received_at_source:null}])(
  'A09 holds ambiguous arrival clocks %s', async change=>{
    directory([original,{...original,id:'two',received_at:'2026-10-01T08:00:01Z',...change}])
    for(const id of ['one','two']) await expect(check(id)).rejects.toThrow('interchange_reception_unproven')
  })

it('A09 considers unproven clocks outside the first page in either order',async()=>{
  const uncertain={...original,received_at_source:null}
  const rest=['old','older','oldest'].map(id=>({...uncertain,id}))
  for(const rows of [[...rest,original],[original,...rest]]){
    directory(rows)
    await expect(check('one')).rejects.toThrow('interchange_reception_unproven')
  }
})
it.each([0,1])('A09 S2 requires its own IMAP source if the query returns %i other rows', async count=>{
  io.from.mockImplementation(()=>{
    const filters: Record<string,string>={}
    return {select(){return this},eq(k:string,v:string){filters[k]=v;return this},
      async limit(){return {data:count?[original]:[],error:null}},
      async maybeSingle(){return {data:{id:filters.id,imap_uid:11,split_parent_id:null},error:null}}}
  })
  await expect(findInterchangeReferenceReuse({inboundEmailMessageId:'missing',environment:'production',
    senderEdielId:'90001', interchangeReference:'ORIGINAL',requireSuccessfulRead:true})).rejects.toThrow('interchange_reception_unproven')
})

it('A09 holds both verified-mail decisions when neither time has a known source', async()=>{
  directory([original,{...original,id:'two'}].map(row=>({...row,received_at_source:null})))
  for(const id of ['one','two']){
    await expect(check(id)).rejects.toThrow('interchange_reception_unproven')
    await expect(findInterchangeReferenceReuse({inboundEmailMessageId:id,environment:'production',
      senderEdielId:'90001', interchangeReference:'ORIGINAL',requireSuccessfulRead:true})).rejects.toThrow('interchange_reception_unproven')
  }
})

describe('A09 flera filer med samma mottagningssekund', () => {
  type Saved = { id: string; raw: string | null; created: number; received_at?: string }
  // Databasens egen ordning: created_at och sedan id. Utan ordning lämnas raderna i omvänd ordning.
  function saved(rows: Saved[]) {
    io.from.mockImplementation(() => {
      const filters: Record<string, string> = {}, order: string[] = []
      let uncertain = false
      const read = () => {
        const list = rows.map(row => ({ received_at: '2026-10-01T08:00:00Z', ...row, received_at_source: 'imap_internal_date', raw_edifact_payload: row.raw }))
          .filter(row => (!filters.id || row.id === filters.id) && (!filters.received_at || row.received_at === filters.received_at)).reverse()
        if (order[0] === 'created_at') list.sort((a, b) => a.created - b.created || (order[1] === 'id' ? a.id.localeCompare(b.id) : 0))
        if (order[0] === 'received_at') list.sort((a, b) => a.received_at.localeCompare(b.received_at))
        return uncertain ? [] : list
      }
      return { select() { return this }, order(key: string) { order.push(key); return this }, or() { uncertain = true; return this },
        eq(key: string, value: string) { filters[key] = value; return this },
        async maybeSingle() { return alone(filters.id) }, async limit(n: number) { return { data: read().slice(0, n), error: null } },
        async range(first: number, last: number) { return { data: read().slice(first, last + 1), error: null } } }
    })
  }
  it.each([2, 3, 12])('lika innehåll: av %i filer är bara den först sparade originalet', async count => {
    const rows = Array.from({ length: count }, (_, i) => ({ id: `fil-${String(i).padStart(2, '0')}`, raw: 'SAMMA', created: 5 }))
    rows[1].created = 1
    saved(rows)
    for (const { id } of rows) expect((await check(id)).map(f => f.defectId), id).toEqual(id === 'fil-01' ? [] : ['A-UNB-DUBBLETT'])
  })
  it.each([['olika innehåll', 'ANNAN'], ['innehåll som inte går att läsa', null]] as const)('%s: ingen av dem godtas', async (_name, raw) => {
    saved([{ id: 'one', raw: 'EN', created: 1 }, { id: 'two', raw, created: 2 }])
    for (const id of ['one', 'two']) await expect(check(id)).rejects.toBeInstanceOf(InterchangeOrderUnprovenError)
  })
  it('en senare fil avvisas och olika sekund ordnas som förut', async () => {
    saved([{ id: 'one', raw: 'EN', created: 2 }, { id: 'two', raw: 'ANNAN', created: 1, received_at: '2026-10-01T08:00:01Z' }])
    expect(await check('one')).toEqual([])
    expect(await check('two')).toMatchObject([{ defectId: 'A-UNB-DUBBLETT' }])
  })
})
