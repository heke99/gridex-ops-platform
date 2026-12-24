// r4456: NY.28, SV.04
import { expect, it } from 'vitest'
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { validateEdifactEnvelope } from '@/lib/ediel/core/edifactValidation'
import { buildAckTimerPlan } from '@/lib/ediel/sla/createAckTimers'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { previewE73Batches, type E73Candidate } from '@/lib/ediel/utilts/e73BatchPreview'

function candidate(n: number, companyId = 'a', sender = '11111'): E73Candidate {
  const scope = {
    companyId, environment: 'test' as const, transactionId: 'T'+n, legalSender: sender,
    legalReceiver: '54321', mandateId: 'm', routeId: 'r', certificateId: 'c', agreementId: 'a'+n,
    seriesId: 's'+n, periodStart: '2026-11-01T00:00:00Z', periodEnd: '2026-11-02T00:00:00Z',
    role: 'DDQ' as const, requested: 'E66' as const, installation: 'E17' as const,
    now: new Date('2026-11-10T08:58:00Z'),
  }
  const source = { ...scope, validFrom: new Date('2026-11-01Z'), validUntil: new Date('2026-12-01Z'),
    queryRight: true, receiveRight: true, routeVerified: true, networkRole: 'MDR',
    objectKind: 'point' as const, objectId: 'P'+n, agency: '89' as const, area: 'TES' }
  const raw = EdifactEnvelopeCodec.encode({
    sender:'21660', receiver:'54321', interchangeReference:'I'+n, applicationReference:'23-DDQ-E66-T',
    acknowledgementRequest:true, environment:scope.environment, createdAt:scope.now, messages:[{
      messageReference:'M'+n, messageTypeToken:'UTILTS:D:02B:UN:E5SE5A', businessSegments:[
        'BGM+E73::260+D'+n+'+9+AB','DTM+137:202611100958:203','DTM+735:?+0100:406','MKS+23+E02::260',
        'NAD+MS+'+sender+':SVK:260','NAD+MR+54321:SVK:260','NAD+DDQ','IDE+24+T'+n,
        'LOC+172+P'+n+'::89','LOC+239+TES:SVK:260','LIN+++8716867000030:::9',
        'DTM+324:202611010100202611020100:719','STS+7++E88::260','FTX+AAO+++Prov?+Å',
        'RFF+E66','CCI+++E12::260','CAV+E17::260',
      ]}],
  })
  return { scope, source, raw, resolution:'PT15M' }
}

it.each([[800,[800]],[1000,[999,1]]] as const)('NY.28 grupperar %i utan förlorade objekt', (n, sizes) => {
  const rows = Array.from({length:n}, (_,i)=>candidate(i))
  const groups = previewE73Batches(rows)
  expect(groups.map(g=>g.members.length)).toEqual(sizes)
  expect(groups.flatMap(g=>g.members)).toEqual(rows.map(r=>r.scope.transactionId))
  for (const group of groups) {
    expect(group.canSend).toBe(false)
    expect(validateEdifactEnvelope(group.raw).ok).toBe(true)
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
  const monthly=candidate(2)
  const rows=[candidate(1),{...monthly,raw:monthly.raw.replace('E66-T','E66-S'),resolution:'P1M' as const},later,candidate(1,'b','22222'),candidate(1,'g','21660'),candidate(4)]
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
  const rows=Array.from({length:850},(_,i)=>{
    const row=candidate(i)
    return {...row,raw:row.raw.replace('Prov?+Å','Å'.repeat(1100))}
  })
  const batches=previewE73Batches(rows)
  expect(batches).toHaveLength(2)
  expect(batches.flatMap(b=>b.members)).toEqual(rows.map(row=>row.scope.transactionId))
  expect(batches.every(b=>Buffer.byteLength(b.raw,'latin1')<=1_000_000)).toBe(true)
},30000)
