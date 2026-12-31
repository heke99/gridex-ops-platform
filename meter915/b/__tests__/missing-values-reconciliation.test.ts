import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import * as XLSX from 'xlsx'
import {
  reconcileMissingValues as reconcile, reconcileLockedReply,
  type ReconciliationInput as Input,
  type ReconciliationScope as Scope,
} from '@/lib/metering/missingValues/reconciliation'

const scope: Scope = {
  environment: 'production', companyId: 'company-a', customerId: 'customer-a', gridOwnerId: 'owner-a',
  questionId: 'question-a', caseNumber: 'case-a', facilityId: '735999000000000006',
  periodStart: '2026-03-28T23:00:00Z', periodEnd: '2026-03-29T22:00:00Z',
  resolution: 'hour', direction: 'consumption',
}
const hash = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex')
const start = Date.parse(scope.periodStart)
function time(index: number, local = false) {
  const ms = start + index * 3600000
  if (!local) return new Date(ms).toISOString()
  const offset = index < 2 ? 1 : 2
  return new Date(ms + offset * 3600000).toISOString().slice(0, 16) + '+0' + offset + ':00'
}
function file(format: 'csv' | 'xlsx' = 'csv', point = scope.facilityId, intervals = 23) {
  const header = ['Anläggnings-ID', 'Från', 'Till', 'Värde', 'Enhet']
  const values = Array.from({ length: intervals }, (_, i) =>
    [point, time(i, true), time(i + 1, true), i === 0 ? '0,00125' : '0,000125', 'MWh']).reverse()
  if (format === 'csv') return Buffer.from([header, ...values].map(line => line.join(';')).join('\n'))
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([header, ...values]), 'Uppmätt')
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer
}
type Email = NonNullable<Input['email']>
type Ediel = NonNullable<Input['ediel']>
function mail(format: 'csv' | 'xlsx' = 'csv', bytes = file(format)): Email {
  return {
    scope, inboundId: 'email-1', messageSha256: hash('syntetiskt brev'), fileSha256: hash(bytes),
    verified: true, safe: true, productionReplyOrdinal: 21, initialReviewRequired: true, review: null,
    content: { format, fileName: 'dygn.' + format, bytes, expectedUnit: 'MWh', decimalSeparator: ',' },
  }
}
const evidence={history:true,direction:'consumption',contractDirection:'consumption',covering:true,snapshot:['hour',null]}
function locked(rows: unknown[] = [{ decision:'matched', ordinal:21, reviewed:20, ...evidence }]) {
  return {async query<T>(sql:string) {
    if(sql.includes('verify_history_v1'))return {rows:[{verified:true}] as T[]}
    if (!sql.includes('for share of r,a,q')) throw Error('unlocked')
    return {rows:rows as T[]}
  }}
}
async function released(q: Input) {
  if (!q.email) throw Error()
  return reconcileLockedReply(locked(), {...q, email:{...q.email,initialReviewRequired:false}})
}
function ediel(): Ediel {
  return { verified: true, readings: Array.from({ length: 23 }, (_, i) => ({
    row: 30 + i, start: time(i), end: time(i + 1), kWh: i === 0 ? '1.250000' : '0.125',
    scope, messageId: 'message-7', transactionId: 'transaction-8', approvedForBilling: true,
  })) }
}
function input(change: Partial<Input> = {}): Input {
  return { request: scope, authorized: true, complete: true, unambiguous: true, maxKWhPerInterval: '2',
    email: mail(), ediel: ediel(), ...change }
}
function held(q: Input, reason?: string) {
  const result = reconcile(q)
  expect(result).toMatchObject({ status: 'review', closeCase: false, ...(reason ? { reason } : {}) })
  expect(result).not.toHaveProperty('billingBasis')
  expect(JSON.stringify(result)).not.toContain(scope.customerId)
  return result
}
function approve(email: Email) {
  const result = held(input({ email }), 'human_review')
  if (result.status !== 'review' || !result.seriesSha256) throw Error()
  return { ...email, review: { seriesSha256: result.seriesSha256, approved: true, authorized: true,
    reviewerId: 'reviewer-a', decisionId: 'decision-7' } }
}

describe('Jämförelse per intervall före fakturaunderlaget', () => {
  it.each(['csv', 'xlsx'] as const)('behåller båda källorna för %s, konverterar MWh exakt och räknar bara en gång', async format => {
    const email = mail(format)
    const series = ediel()
    const result = await released(input({ email, ediel: { ...series, readings: [...series.readings].reverse() } }))
    if (result.status !== 'ready') throw Error(result.reason)
    expect(result.closeCase).toBe(true)
    const b = result.billingBasis
    expect(b.totalKWh).toBe('4')
    expect(b.scope).toEqual({ ...scope, periodStart: time(0), periodEnd: time(23) })
    expect(b.intervals).toHaveLength(23)
    expect(b.intervals[0]).toEqual({ start: time(0), end: time(1), kWh: '1.25', sources: [
      { source: 'email', row: 24, format, inboundId: email.inboundId, fileSha256: email.fileSha256,
        messageSha256: email.messageSha256, sheet: format === 'csv' ? null : 'Uppmätt', originalUnit: 'MWh' },
      { source: 'ediel', row: 30, messageId: 'message-7', transactionId: 'transaction-8' },
    ] })
    expect(await released(input({ email }))).toEqual(result)
  })

  it('omprövar mejl när Ediel inkommer senare och fångar två skillnader även om summan stämmer', async () => {
    expect(await released(input({ ediel: null }))).toMatchObject({ closeCase: true, billingBasis: { totalKWh: '4' } })
    expect(reconcile(input({ email: null }))).toMatchObject({ closeCase: true, billingBasis: { totalKWh: '4' } })
    const series = ediel()
    series.readings[1].kWh = '0.124999999999'
    series.readings[9].kWh = '0.125000000001'
    expect(held(input({ ediel: series }), 'difference')).toMatchObject({ conflictingStarts: [time(1), time(9)] })
  })

  it('exakt kvart vid höstens dubbla timme och värden som inte ryms i vanlig flyttalsprecision', () => {
    const request: Scope = { ...scope, resolution: 'quarter', periodStart: '2026-10-25T02:00:00+02:00',
      periodEnd: '2026-10-25T03:00:00+01:00' }
    const a = Date.parse(request.periodStart)
    const readings = Array.from({ length: 8 }, (_, i) => ({ ...ediel().readings[i], scope: request,
      start: new Date(a + 900000 * i).toISOString(), end: new Date(a + 900000 * (i + 1)).toISOString(),
      kWh: '100000000000000.000000000001' }))
    const q = input({ request, email: null, ediel: { verified: true, readings }, maxKWhPerInterval: '100000000000001' })
    expect(reconcile(q)).toMatchObject({ closeCase: true, billingBasis: { totalKWh: '800000000000000.000000000008' } })
    readings[3].end = readings[4].start.replace('.000Z', '.000001Z')
    held(q)
  })

  it.each(['companyId', 'customerId', 'facilityId', 'gridOwnerId', 'caseNumber', 'questionId',
    'direction', 'resolution', 'environment', 'periodStart', 'periodEnd'] as const)(
    'ett enda avvikande %s i mejlet eller Ediel stoppar hela underlaget', key => {
      const bad = { ...scope, [key]: key === 'periodStart' ? time(1) : key === 'periodEnd' ? time(22) : 'other' }
      held(input({ email: { ...mail(), scope: bad } }), 'scope')
      const series = ediel()
      series.readings[19].scope = bad
      held(input({ ediel: series }), 'scope')
    })

  it.each(['-0.1', '0,125', '0.1250000000001', '1e-1', '', 'NaN', '2.000000000001'])(
    'nekar ogiltig eller orimlig mängd %s även om bara Ediel finns', amount => {
      const series = ediel()
      series.readings[3].kWh = amount
      held(input({ email: null, ediel: series }))
    })

  it('nekar lucka, överlapp, dubbla ursprungsrader och osäkerhet', () => {
    held(input({ email: null, ediel: null }), 'missing')
    held(input({ complete: false }))
    held(input({ unambiguous: false }))
    held(input({ authorized: false }))
    held(input({ ediel: { ...ediel(), verified: false } }))
    held(input({ ediel: { ...ediel(), readings: ediel().readings.slice(1) } }))
    for (const change of [{ end: time(18) }, { start: time(12), end: time(13) }, { row: 32 },
      { approvedForBilling: false }, { messageId: '' }, { transactionId: '' }]) {
      const series = ediel()
      Object.assign(series.readings[10], change)
      held(input({ ediel: series }))
    }
  })

  it('kontrollerar själva originalet mot registrerad anläggning, avtryck och period', () => {
    held(input({ email: mail('csv', file('csv', '735999888000000130')) }), 'file')
    held(input({ email: mail('csv', file('csv', scope.facilityId, 22)) }), 'file')
    held(input({ email: { ...mail(), fileSha256: hash('utbytt fil') } }), 'file')
    held(input({ email: { ...mail(), safe: false } }), 'mail_source')
    held(input({ email: { ...mail(), verified: false } }), 'mail_source')
    held(input({ email: { ...mail(), productionReplyOrdinal: null } }), 'uncertain')
  })
})

describe('Manuell kontroll av varje föreskrivet svar', () => {
  it.each(Array.from({ length: 20 }, (_, i) => i + 1))('kräver dokumenterad granskning av produktionssvar %i även med identisk Ediel', ordinal => {
    held(input({ email: { ...mail(), productionReplyOrdinal: ordinal } }), 'human_review')
    const email = approve({ ...mail(), productionReplyOrdinal: ordinal })
    expect(reconcile(input({ email }))).toMatchObject({
      closeCase: true, billingBasis: { reviewedBy: 'reviewer-a', decisionId: 'decision-7' },
    })
    held(input({ email: { ...email, inboundId: 'annan-post' } }), 'human_review')
    held(input({ email: { ...email, review: { ...email.review, authorized: false } } }), 'human_review')
    held(input({ email: { ...email, review: { ...email.review, approved: false } } }), 'human_review')
    const request = { ...scope, companyId: 'company-b' }
    held(input({ request, email: { ...email, scope: request }, ediel: null }), 'human_review')
  })

  it.each(['text', 'image', 'pdf'] as const)('kräver granskning av avskriften för %s också efter tjugonde svaret', format => {
    const readings = ediel().readings.map(({ start, end, row, kWh }) => ({ start, end, row, kWh }))
    const email = approve({ ...mail(), fileSha256: format === 'text' ? null : hash('syntetisk bilaga'),
      content: { format, readings } })
    expect(reconcile(input({ email }))).toMatchObject({ closeCase: true, billingBasis: { totalKWh: '4' } })
    readings[2].kWh = '0.124'
    held(input({ email, ediel: null }), 'human_review')
    held(input({ email }), 'difference')
    readings.pop()
    held(input({ email, ediel: null }), 'coverage')
  })
})

it('behåller stoppet för ett svar som kom före sista kontrollen även med ordningsnummer 21',async()=>{
  held(input({email:{...mail(),productionReplyOrdinal:21,initialReviewRequired:true}}),'human_review')
  const q=input({email:{...mail(),productionReplyOrdinal:21,initialReviewRequired:false}})
  held(q,'uncertain')
  expect(await reconcileLockedReply(locked(),q)).toMatchObject({status:'ready',closeCase:true})
})


describe('Låst mottagningsbeslut vid frisläppning',()=>{
  it.each(['utelämnad','null','undefined','text'] as const)('stoppar svar 21 när obligatorisk status är %s',async kind=>{
    const row:Partial<Email>=mail()
    if(kind==='utelämnad') delete row.initialReviewRequired
    else Object.assign(row,{initialReviewRequired:kind==='null'?null:kind==='text'?'false':undefined})
    for(const source of [null,ediel()]){
      const q=input({email:row as Email,ediel:source})
      held(q,'uncertain')
      const result=await reconcileLockedReply(locked(),q)
      expect(result).toMatchObject({status:'review',closeCase:false})
      expect(result).not.toHaveProperty('billingBasis')
    }
  })
  it('stoppar även ett tidigare beslut om aktuell kontrollstatus har försvunnit',()=>{
    const email:Partial<Email>=approve({...mail(),productionReplyOrdinal:21})
    delete email.initialReviewRequired
    held(input({email:email as Email}),'uncertain')
  })
  it('nekar okänd, dubbel, tidig eller motsägande registrering och fel under lås',async()=>{
    const matched={...evidence,decision:'matched',ordinal:21,reviewed:20}
    const q=input({email:{...mail(),initialReviewRequired:false}})
    for(const tx of [locked([]),locked([matched,matched]),locked([{...matched,decision:'manual'}]),
      locked([{...matched,ordinal:22}]),locked([{...matched,reviewed:19}]),
      locked([{...matched,history:false}]),locked([{...matched,history:null}]),locked([{...matched,history:undefined}]),
      locked([{...matched,direction:'production'}]),locked([{...matched,contractDirection:'production'}]),
      locked([{...matched,covering:false}]),locked([{...matched,snapshot:['hour','quarter_hour']}]),
      locked([{...matched,snapshot:[null,null]}]),locked([{...matched,snapshot:['quarter_hour',null]}]),
      {async query():Promise<never>{throw Error('interrupted')}}]){
      const result=await reconcileLockedReply(tx,q)
      expect(result).toMatchObject({status:'review',closeCase:false})
      expect(result).not.toHaveProperty('billingBasis')
    }
    for (let ordinal=1;ordinal<=20;ordinal++) {
      const row={...mail(),initialReviewRequired:false,productionReplyOrdinal:ordinal}
      const result=await reconcileLockedReply(locked([{...matched,ordinal}]),input({email:row}))
      expect(result).toMatchObject({status:'review',closeCase:false})
      expect(result).not.toHaveProperty('billingBasis')
    }
  })
})
