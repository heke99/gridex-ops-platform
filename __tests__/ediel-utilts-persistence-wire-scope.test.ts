import {expect,it,vi} from 'vitest'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {MeteringValuesTable} from '@/app/admin/metering/_components'
import type {MeteringValueRow} from '@/lib/cis/types'

vi.mock('@/app/admin/cis/actions', () => ({ ingestMeteringValueAction: vi.fn(), updateGridOwnerDataRequestStatusAction: vi.fn() }))
vi.mock('@/app/admin/ediel/actions', () => ({ prepareUtiltsE73Action: vi.fn() }))
vi.mock('@/lib/admin/meteringBusinessData', () => ({ METERING_REQUEST_ROW_LIMIT: 80 }))
import {recountEdifactUnt} from './helpers/recountEdifactUnt'
import {resolveCanonicalMessagePolicy, resolveEdielMessageTimeAnchors} from '@/lib/ediel/core/messagePolicy'
import {prepareUtiltsConsumptionContracts} from '@/lib/ediel/utilts/consumptionPreparation'
import {energyHandoffMessage} from './helpers/utiltsObservationHandoff'
import {runUtiltsRuntimeForMessage} from '@/lib/ediel/utiltsEngine'
import {buildUtiltsTransactionPersistencePayload, prepareUtiltsPersistenceRpcArguments} from '@/lib/ediel/utilts/transactionPersistence'
import {edifactInstantInDeclaredOffset,localEdifactDateTimeToUtc} from '@/lib/ediel/utilts/timezone'
function payload(raw:(s:string)=>string=s=>s,registrationTime?:string){
 const source=energyHandoffMessage('2026-10-01'),message={...source,raw_payload:raw(source.raw_payload!)},runtime=runUtiltsRuntimeForMessage(message)
 const transactions=registrationTime===undefined ? runtime.facts.transactions : runtime.facts.transactions.map(transaction=>({...transaction,registrationTime}))
 return buildUtiltsTransactionPersistencePayload({messageCode:'E66',transactions,dispositions:runtime.transactionDispositions,matches:[],rawSegments:runtime.facts.rawSegments})[0]
}
it('carries actual own LIN product and exact physical UTC-offset period into durable storage',()=>{
 expect(payload()).toMatchObject({productId:'8716867000030',periodStart:'2026-06-30T22:00:00.000Z',periodEnd:'2026-06-30T22:15:00.000Z'})
})
it.each([['+0100','2026-10-24T23:00:00.000Z'],['+0200','2026-10-24T22:00:00.000Z'],['-0300','2026-10-25T03:00:00.000Z']] as const)('keeps declared %s over the DST boundary without local-zone guessing', (offset,start)=>{
 const item=payload(s=>s.replace('202607010000202607010015','202610250000202610250015').replace('DTM+735:?+0200:406',`DTM+735:${offset.startsWith('+')?'?':''}${offset}:406`))
 expect(item.periodStart).toBe(start);expect(item.productId).toBe('8716867000030')
})
it('does not let a plain runtime reference or another IDE supply product authority',()=>{
 const item=payload(s=>s.replace('LIN+++8716867000030:::9','LIN+++FORGED:::89'))
 expect(item.productId).toBeNull()
})
it('keeps an explicit offset literal absolute instead of applying DTM735 twice',()=>{
 expect(localEdifactDateTimeToUtc('2026-10-25T00:00:00+03:03',{raw:'+0100',offsetMinutes:60,format:'406'})).toBe('2026-10-24T20:57:00.000Z')
})

const standardOffset={raw:'+0100',offsetMinutes:60,format:'406'} as const

it.each([
 '2026-02-30T00:00:00+01:00',
 '2026-02-30T00:00:00Z',
 '2026-02-29T00:00:00-0300',
 '2026-04-31T00:00:00+0100',
 '2026-02-28T24:00:00Z',
])('rejects impossible explicit clock %s before UTC projection or durable serialization', value=>{
 expect(payload(undefined,value).registrationDate).toBeNull()
 expect(localEdifactDateTimeToUtc(value,standardOffset)).toBeNull()
 expect(localEdifactDateTimeToUtc(value,null)).toBeNull()
 expect(edifactInstantInDeclaredOffset(value,standardOffset)).toBeNull()
})

it.each([
 ['2024-02-29T00:15:25.1234+01:00','2024-02-28T23:15:25.123Z','2024-02-29T00:15:25.123+01:00'],
 ['2024-02-29T00:15-0330','2024-02-29T03:45:00.000Z','2024-02-29T04:45:00.000+01:00'],
 ['2024-02-29t00:15z','2024-02-29T00:15:00.000Z','2024-02-29T01:15:00.000+01:00'],
 ['2024-02-29 00:15:00+0100','2024-02-28T23:15:00.000Z','2024-02-29T00:15:00.000+01:00'],
])('keeps valid explicit leap-day instant %s through both clock projections', (value,utc,wallTime)=>{
 expect(localEdifactDateTimeToUtc(value,standardOffset)).toBe(utc)
 expect(edifactInstantInDeclaredOffset(value,standardOffset)).toBe(wallTime)
 expect(payload(undefined,value).registrationDate).toBe(utc)
})

it('keeps floating values and normal local conversion on their existing time basis',()=>{
 const value='2024-02-29T00:15:00'
 expect(localEdifactDateTimeToUtc(value,null)).toBe(value)
 expect(edifactInstantInDeclaredOffset(value,standardOffset)).toBe(value)
 expect(localEdifactDateTimeToUtc(value,standardOffset)).toBe('2024-02-28T23:15:00.000Z')
})

// Both Swedish civil-time transitions occur at 01:00 UTC. The declared
// market clock stays at +0100, including the document and registration times.
it.each(['2027-03-28', '2027-10-31'])('R18 preserves adjacent E66 quarters and report evidence at the %s clock change', async date => {
 const day = date.replaceAll('-', '')
 const message = energyHandoffMessage(date)
 const lines = message.raw_payload!.split('\n')
 const header = lines.slice(0, lines.findIndex(line => line.startsWith('SEQ+'))).map(line => line
   .replace('260831:1811', day.slice(2) + ':0245')
   .replace(day + '1811', day + '0245')
   .replace('?+0200:406', '?+0100:406')
   .replace('202607010000202607010015', day + '0145' + day + '0215')
   .replace('202607010020', day + '0220'))
 const rawPayload = recountEdifactUnt([...header,
   "SEQ++1'", "RFF+AES:201'", "QTY+136:500'", "STS+8+21'",
   "SEQ++2'", "QTY+136:0'", "STS+8+21'", "UNT+0+1'", lines[lines.length - 1],
 ].join('\n'))
 message.raw_payload = rawPayload
 const runtime = runUtiltsRuntimeForMessage(message)
 expect(runtime.transactionDispositions).toMatchObject([{ disposition: 'accepted' }])
 const fallback = { customerId: 'customer', siteId: 'site', meteringPointId: 'point', gridOwnerId: 'owner' }
 const matches = [{ ...fallback, transactionReference: 'GRIDEX2607E66001', externalMeteringPointId: '735999260731000007',
   externalGridAreaId: 'TES', matchStatus: 'matched' as const }]
 const contracts = await prepareUtiltsConsumptionContracts({
   message, runtime, policy: resolveCanonicalMessagePolicy(message)!, matches, dataRequest: null, fallback, allowConsumption: true,
 })
 const transactions = buildUtiltsTransactionPersistencePayload({
   messageCode: 'E66', transactions: runtime.facts.transactions, dispositions: runtime.transactionDispositions, matches, rawPayload,
 })
 const command = prepareUtiltsPersistenceRpcArguments({
   actorUserId: '11111111-1111-4111-8111-111111111111', companyId: message.company_id!,
   sourceMessageId: message.id, environment: message.environment, messageCode: 'E66', rawPayload, transactions, contracts,
 })
 const start = date + 'T00:45:00.000Z'
 const boundary = date + 'T01:00:00.000Z'
 const end = date + 'T01:15:00.000Z'
 expect(command.p_transactions).toMatchObject([{
   periodStart: start, periodEnd: end, registrationDate: date + 'T01:20:00.000Z',
   quantities: [{ readingAt: start }, { readingAt: boundary }],
   consumptionContract: { observations: [
     { periodStart: start, periodEnd: boundary, readAt: boundary },
     { periodStart: boundary, periodEnd: end, readAt: end },
   ] },
 }])
 if (date === '2027-03-28') {
   // Feed the prepared intervals to the view. A separate native test is needed for DB round-tripping.
   const values: MeteringValueRow[] = command.p_transactions[0].consumptionContract.observations.map((observation, index) => ({
     id: String(index), customer_id: fallback.customerId, site_id: fallback.siteId, metering_point_id: fallback.meteringPointId,
     source_request_id: null, grid_owner_id: fallback.gridOwnerId, reading_type: 'consumption' as const,
     value_kwh: Number(observation.quantity), quality_code: null, read_at: observation.readAt,
     period_start: observation.periodStart, period_end: observation.periodEnd,
     source_system: 'ediel', raw_payload: {}, created_at: observation.readAt, created_by: null,
   }))
   const html = renderToStaticMarkup(createElement(MeteringValuesTable, { values }))
   const times = Array.from(html.matchAll(/<time datetime="([^"]+)">([^<]+)<\/time>/gi), match => match.slice(1))
   const before = [start, date + ' 01:45'], after = [boundary, date + ' 03:00'], last = [end, date + ' 03:15']
   expect(times).toEqual([after, before, after, last, after, last])
 }
 expect(command.p_raw_payload).toBe(rawPayload)
 expect(resolveEdielMessageTimeAnchors({ ...message, raw_payload: command.p_raw_payload }).documentTimestamp)
   .toMatchObject({ value: day + '0245', format: '203', originalOffset: '+0100', timeBasis: 'fixed_UTC_plus_1' })
})
