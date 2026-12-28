// r4456: NY.28, SV.04
import { expect, it, vi } from 'vitest'
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { validateUnsmGrammar } from '@/lib/ediel/core/unsmGrammar'
import { validateEdifactEnvelope } from '@/lib/ediel/core/edifactValidation'
import { buildAckTimerPlan } from '@/lib/ediel/sla/createAckTimers'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { previewE73Batches, type E73Candidate } from '@/lib/ediel/utilts/e73BatchPreview'

function candidate(n: number, companyId = 'a', sender = '11111', resolution: E73Candidate['resolution'] = 'PT15M',
  role: 'DDQ' | 'DGI' = 'DDQ', requested: 'E66' | 'S02' = 'E66', large = false): E73Candidate {
  const monthly = resolution === 'P1M'
  const start = monthly ? '2026-10-01' : '2026-11-01'
  const end = monthly ? '2026-11-01' : '2026-11-02'
  const point = 'P' + n
  const reason = large ? 'Å'.repeat(500) : 'Prov+Å'
  const siteType = large ? 'F'.repeat(500) : 'Consumption'
  const application = requested === 'S02' ? '23-DDQ-S02-S' : '23-' + role + '-E66-' + (monthly ? 'S' : 'T')
  const scope = {
    companyId, environment: 'test' as const, transactionId: 'T'+n, legalSender: sender,
    legalReceiver: '54321', mandateId: 'm'+n, routeId: 'r', certificateId: 'c', agreementId: 'a'+n,
    seriesId: 's'+n, periodStart: start + 'T00:00:00+01:00', periodEnd: end + 'T00:00:00+01:00',
    role, requested, installation: 'E17' as const,
    now: new Date('2026-11-10T08:58:00Z'),
  }
  const source = { ...scope, resolution, applicationReference: application, sender: '21660', receiver: '54321',
    interchangeReference: 'I'+n, messageReference: 'M'+n, documentReference: 'D'+n,
    productId: '8716867000030', transactionReason: reason, siteType,
    validFrom: new Date('2026-09-01Z'), validUntil: new Date('2026-12-01Z'),
    queryRight: true, receiveRight: true, routeVerified: true, networkRole: 'MDR',
    objectKind: 'point' as const, objectId: point, agency: '89' as const, area: 'TES' }
  const raw = EdifactEnvelopeCodec.encode({
    sender:'21660', receiver:'54321', interchangeReference:'I'+n, applicationReference:application,
    acknowledgementRequest:true, environment:scope.environment, createdAt:scope.now, messages:[{
      messageReference:'M'+n, messageTypeToken:'UTILTS:D:02B:UN:E5SE5A', businessSegments:[
        'BGM+E73::260+D'+n+'+9+AB','DTM+137:202611100958:203','DTM+735:?+0100:406',requested === 'S02' ? 'MKS+23+E04::260' : 'MKS+23+E02::260',
        'NAD+MS+'+sender+':SVK:260','NAD+MR+54321:SVK:260','NAD+'+role,'IDE+24+T'+n,
        'LOC+172+P'+n+'::89','LOC+239+TES:SVK:260','LIN+++8716867000030:::9',
        monthly ? 'DTM+324:202610010000202611010000:719' : 'DTM+324:202611010000202611020000:719',
        requested === 'S02' ? 'STS+7++Z01:SVK:260' : role === 'DGI' ? 'STS+7++E23::260' : 'STS+7++E88::260',
        'FTX+AAO+++' + reason.replace('+','?+'), 'FTX+ZZZ+++' + siteType, 'RFF+' + requested,'CCI+++E12::260','CAV+E17::260',
      ]}],
  })
  return { scope, source, raw, resolution }
}

it.each([[800,[800]],[1000,[999,1]]] as const)('NY.28 grupperar %i utan förlorade objekt', (n, sizes) => {
  const rows = Array.from({length:n}, (_,i)=>candidate(i))
  const groups = previewE73Batches(rows)
  expect(groups.map(g=>g.members.length)).toEqual(sizes)
  expect(groups.flatMap(g=>g.members)).toEqual(rows.map(r=>r.scope.transactionId))
  for (const group of groups) {
    expect(group.canSend).toBe(false)
    expect(validateEdifactEnvelope(group.raw).ok).toBe(true)
    expect(validateUnsmGrammar(group.raw).issues).toEqual([])
    expect(group.raw.match(/UNH\+/g)).toHaveLength(1)
    expect(group.raw.match(/IDE\+24\+/g)).toHaveLength(group.members.length)
    expect(group.raw.match(/Prov\?\+Å/g)).toHaveLength(group.members.length)
    expect(Buffer.byteLength(group.raw,'latin1')).toBeLessThanOrEqual(1_000_000)
  }
}, 30000)

it('NY.28 blandar aldrig upplösning, tid eller bolag trots samma ombud',()=>{
  const later={...candidate(3)}
  later.scope.now = new Date('2026-11-10T08:59:00Z')
  later.raw = later.raw.replaceAll('0958','0959')
  const monthly=candidate(2,'a','11111','P1M')
  const rows=[candidate(1),monthly,later,candidate(1,'b','22222'),candidate(1,'g','21660'),candidate(4)]
  const groups=previewE73Batches(rows)
  expect(groups.map(g=>[g.companyId,g.members])).toEqual([['a',['T1','T4']],['a',['T2']],['a',['T3']],['b',['T1']],['g',['T1']]])
})
it.each([['E88','E23'],['E02','E04'],['E73','E66'],['54321:SVK','55555:SVK'],['P1::89','P2::89'],['UNT+','UNT+9']])(
  'NY.28 ändrat underlag %s stoppar hela förslaget',(from,to)=>{
    const row=candidate(1)
    expect(()=>previewE73Batches([candidate(2),{...row,raw:row.raw.replace(from,to)}])).toThrow()
  })
it('NY.28 avvisar dubblett och saknad läsrätt',()=>{
  const row=candidate(1)
  expect(()=>previewE73Batches([row,row])).toThrow()
  expect(()=>previewE73Batches([{...row,source:{...row.source,receiveRight:false}}])).toThrow()
})
it('SV.04 sen inläsning flyttar inte tidsgränserna',()=>{
  const row={raw_payload:candidate(1).raw,message_received_at:'2026-11-10T09:00:00Z',created_at:'2026-11-10T09:20:00Z'} as EdielMessageRow
  expect(buildAckTimerPlan(row)).toMatchObject({contrlNormalDueAt:'2026-11-10T09:03:00.000Z',
    contrlSenderDueAt:'2026-11-10T09:28:00.000Z',aperakDueAt:'2026-11-10T09:30:00.000Z'})
  expect(buildAckTimerPlan({...row,raw_payload:null})).toMatchObject({contrlSenderDueAt:null})
  expect(buildAckTimerPlan({...row,message_received_at:null})).toMatchObject({anchorCertainty:'uncertain'})
})

it('NY.28 delar efter faktisk kodad storlek utan att tappa någon referens',()=>{
  const rows=Array.from({length:900},(_,i)=>candidate(i,'a','11111','PT15M','DDQ','E66',true))
  expect(validateUnsmGrammar(rows[0].raw).issues).toEqual([])
  const batches=previewE73Batches(rows)
  expect(batches).toHaveLength(2)
  expect(batches.flatMap(b=>b.members)).toEqual(rows.map(row=>row.scope.transactionId))
  expect(batches.every(b=>Buffer.byteLength(b.raw,'latin1')<=1_000_000)).toBe(true)
},30000)

it('NY.28 behåller fullmakt och avtal per transaktion samt varje ursprungligt SG5', () => {
  const rows = [candidate(1), candidate(2)]
  const original = structuredClone(rows)
  const groups = previewE73Batches(rows)
  expect(groups).toHaveLength(1)
  expect(groups[0]).toMatchObject({members:['T1','T2'], agreements:['a1','a2'], mandates:['m1','m2']})
  for (const row of rows) expect(groups[0].raw).toContain(row.raw.slice(row.raw.indexOf('IDE+'), row.raw.indexOf('UNT+')))
  expect(rows).toEqual(original)
  expect(previewE73Batches([rows[1]])[0].raw).toBe(rows[1].raw)
})
it('NY.28 skiljer timme, kvart, månad, S02 och DGI', () => {
  const rows = [candidate(1), candidate(2,'a','11111','PT1H'), candidate(3,'a','11111','P1M'),
    candidate(4,'a','11111','P1M','DDQ','S02'), candidate(5,'a','11111','PT15M','DGI')]
  expect(previewE73Batches(rows).map(batch => batch.raw)).toEqual(rows.map(row => row.raw))
})
it.each([
  ['E66-T','E66-S'], ['21660:ZZ','55555:ZZ'], ['D1+9','D2+9'], ['E5SE5A','E5SE9Z'],
  ['137:202611100958','137:202611100957'], ['261110:0958','261110:0959'], ['0100:406','0200:406'],
  ['8716867000030','8716867000031'], ['Prov?+Å','Annat'], ['Consumption','Production'],
  ['202611010000','202611010015'], ['239+TES','239+TET'], ['E17::260','E18::260'],
])('NY.28 prövar även %s i nästa transaktion', (from,to) => {
  const row = candidate(1)
  expect(row.raw).toContain(from)
  expect(() => previewE73Batches([candidate(2), {...row,raw:row.raw.replace(from,to)}])).toThrow()
})
it('NY.28 kräver stöd för upplösning, avtal och mandat i varje källpost', () => {
  const row = candidate(1)
  for (const source of [{...row.source,resolution:'PT1H' as const},{...row.source,agreementId:'foreign'},
    {...row.source,mandateId:'foreign'}, {...row.source,companyId:'other'}, {...row.source,validUntil:row.scope.now}]) {
    expect(() => previewE73Batches([candidate(2), {...row,source}])).toThrow()
  }
  expect(() => previewE73Batches([{...row,resolution:'P1M',source:{...row.source,resolution:'P1M'}}])).toThrow()
})

it('NY.28 accepterar ett oförändrat utkast från den ordinarie byggaren även under sommartid', async () => {
  const { buildUtiltsOutboundDraft } = await import('@/lib/ediel/utilts')
  const base = candidate(1)
  const now = new Date('2026-07-14T08:58:00Z')
  const summer = { now, periodStart: '2026-07-01T00:00:00+01:00', periodEnd: '2026-07-02T00:00:00+01:00' }
  const scope = { ...base.scope, ...summer }
  const source = { ...base.source, ...summer, validFrom: new Date('2026-06-01T00:00:00Z'),
    agency: '9' as const, objectId: '735999260731000007', transactionReason: 'Saknade värden' }
  vi.useFakeTimers({ toFake: ['Date'], now })
  try {
    const draft = await buildUtiltsOutboundDraft({
      code: 'E73', environment: scope.environment, createdAt: now, senderEdielId: source.sender, receiverEdielId: source.receiver,
      senderSubAddress: 'IGNORED', receiverSubAddress: 'IGNORED', transactionReference: scope.transactionId,
      externalReference: source.documentReference, applicationReference: source.applicationReference,
      messageReference: source.messageReference, interchangeReference: source.interchangeReference,
      payload: {
        requestedMessageCode: scope.requested, legalSenderEdielId: scope.legalSender, legalReceiverEdielId: scope.legalReceiver,
        meterPointId: source.objectId, gridAreaId: source.area, periodStart: scope.periodStart, periodEnd: scope.periodEnd,
        resolution: '15', transactionReason: source.transactionReason, siteType: source.siteType, productId: source.productId,
      },
    })
    const raw = draft.rawPayload!
    expect(raw).toContain('260714:1058')
    expect(raw).toContain('DTM+137:202607140958:203')
    expect(raw).not.toContain('IGNORED')
    expect(previewE73Batches([{ ...base, scope, source, raw }])).toMatchObject([{ raw, canSend: false }])
  } finally { vi.useRealTimers() }
})
it('NY.28 kräver samma valda profil som i källan', () => {
  const row = candidate(1)
  expect(() => previewE73Batches([{...row,source:{...row.source,applicationReference:'23-DDQ-E66-S'}}])).toThrow()
})

it('SV.04 prioriterar efter närmaste frist och räknar från tidigaste mottagning', async () => {
  const { previewContrlPriority } = await import('@/lib/ediel/sla/contrlPriorityPreview')
  const message = {
    id: 'm1', company_id: 'a', environment: 'test', direction: 'inbound', requires_contrl: true, contrl_status: 'pending',
    message_received_at: '2026-11-10T09:00:00.001200Z', created_at: '2026-11-10T09:20:00Z', raw_payload: candidate(1).raw,
  } as EdielMessageRow
  const late = { ...message, id: 'm2', message_received_at: '2026-11-10T09:01:00Z',
    raw_payload: message.raw_payload!.replace('261110:0958','261110:0932') }
  const input = [
    {message, ediReceivedAt: '2026-11-10T09:20:00Z'},
    {message:late, ediReceivedAt: '2026-11-10T09:00:00.001201Z'},
  ]
  const copy = structuredClone(input)
  expect(previewContrlPriority('a','test',input)).toMatchObject([
    {messageId:'m2', targetAt:'2026-11-10T09:02:00.000Z', contrlDeadline:'2026-11-10T09:02:00.000Z',
      aperakDeadline:'2026-11-10T09:30:00.001201Z', canSend:false},
    {messageId:'m1', targetAt:'2026-11-10T09:03:00.001200Z', contrlDeadline:'2026-11-10T09:28:00.000Z',
      aperakDeadline:'2026-11-10T09:30:00.001200Z', canSend:false},
  ])
  expect(input).toEqual(copy)
  expect(() => previewContrlPriority('b','test',input)).toThrow()
  expect(() => previewContrlPriority('a','production',input)).toThrow()
  const missing = { ...message, message_received_at:null, raw_payload:null }
  expect(previewContrlPriority('a','test',[{message:missing, ediReceivedAt:null}])).toMatchObject([
    {messageId:'m1', targetAt:null, contrlDeadline:null, aperakDeadline:null, needsReview:true, canSend:false},
  ])
  expect(previewContrlPriority('a','test',[{message:{...message,contrl_status:'sent'}, ediReceivedAt:null}])).toEqual([])
})

it('SV.04 behåller avsändarens frist utan att gissa ankomst och jämför mikrosekunder', async () => {
  const { previewContrlPriority } = await import('@/lib/ediel/sla/contrlPriorityPreview')
  const message = {
    id:'a', company_id:'tenant', environment:'test', direction:'inbound', requires_contrl:true, contrl_status:'pending',
    message_received_at:null, created_at:'2026-11-10T09:20:00Z', raw_payload:candidate(1).raw,
  } as EdielMessageRow
  expect(previewContrlPriority('tenant','test',[{message, ediReceivedAt:null}])).toMatchObject([
    { targetAt:'2026-11-10T09:28:00.000Z', contrlDeadline:'2026-11-10T09:28:00.000Z',
      aperakDeadline:null, needsReview:true, canSend:false },
  ])
  const second = { ...message, id:'b', message_received_at:'2026-11-10T09:00:00.000002Z' }
  const earlier = '2026-11-10T09:00:00.000001Z'
  expect(previewContrlPriority('tenant','test',[
    { message, ediReceivedAt:'2026-11-10T09:00:00.000002Z' }, { message:second, ediReceivedAt:earlier },
  ])).toMatchObject([
    { messageId:'b', targetAt:'2026-11-10T09:03:00.000001Z' },
    { messageId:'a', targetAt:'2026-11-10T09:03:00.000002Z' },
  ])
})
