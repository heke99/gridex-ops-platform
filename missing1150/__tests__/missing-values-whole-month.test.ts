import { expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import * as XLSX from 'xlsx'
import { parseMissingValuesReadings as parse, type ReadingsInput } from '@/lib/metering/missingValues/readings'

// Spring month's 2,972 intervals exceeded the old mail text preview's 160-unit limit.
// These are parser tests only. No import privileges, service, mailbox, storage or invoice.
const expectedPoint = '735999888000000123'
const otherPoint = '735999888000000130'
const header = ['Anläggnings-ID', 'Från', 'Till', 'Värde', 'Enhet']
const first = Date.parse('2027-02-28T23:00Z')
const cut = Date.parse('2027-03-28T01:00Z')
const end = Date.parse('2027-03-31T22:00Z')
const step = 900000
const count = 2972
function stamp(i: number) {
  const ms = first + i*step
  const offset = ms < cut ? 1 : 2
  return new Date(ms + offset*3600000).toISOString().slice(0,16) + '+0' + offset + ':00'
}
type Mode = 'csv'|'xlsx'
type Change = 'unit'|'point'|'gap'|'duplicate'|'capacity'|'offset'
function input(mode: Mode, change?: Change): ReadingsInput {
  const unit = mode === 'xlsx' ? 'MWh' : 'kWh'
  const rows = Array.from({length:count}, (_,i) => [
    expectedPoint, stamp(i), stamp(i+1),
    mode === 'xlsx' ? (i%2 ? '0.000125' : '0.00025') : (i%2 ? '0,125' : '0,25'), unit,
  ])
  const last = rows[count-1]
  if(change==='point') last[0]=otherPoint
  if(change==='unit') last[4]=unit==='MWh'?'kWh':'MWh'
  if(change==='gap') rows.pop()
  if(change==='duplicate') rows[count-1]=[...rows[count-2]]
  if(change==='capacity') last[3]=unit==='MWh'?'0.000250000001':'0,250000001'
  if(change==='offset') last[2]=last[2].replace('+02:00','+01:00')
  const matrix = [header,...rows]
  let bytes:Buffer
  if(mode==='csv') bytes=Buffer.from(matrix.map(row=>row.join(';')).join('\r\n')+'\r\n')
  else {
    const book=XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet(matrix),'Mars')
    bytes=XLSX.write(book,{type:'buffer',bookType:'xlsx',compression:true,bookSST:true})
  }
  return { fileName:'mars.'+mode, bytes, meteringPointId:expectedPoint,from:'2027-03-01',
    toExclusive:'2027-04-01',resolution:'quarter',maxKWhPerInterval:'0.25',
    expectedUnit:unit, decimalSeparator: mode==='csv'?',':'.' }
}

for(const mode of ['csv','xlsx'] as const) {
  it('hela mars i '+mode+' ger exakt 2 972 källrader med rätt tid och mängd',()=>{
    const request = input(mode)
    const result = parse(request)
    expect(result.ok).toBe(true)
    if(!result.ok) throw Error(result.issues[0]?.code)
    expect(result.sheet).toBe(mode==='csv'?null:'Mars')
    expect(result.fileSha256).toBe(createHash('sha256').update(request.bytes).digest('hex'))
    expect(first + count*step).toBe(end)
    expect(result.readings).toEqual(Array.from({ length:count }, (_,i)=>({
      row:i+2,start:new Date(first+i*step).toISOString(),end:new Date(first+(i+1)*step).toISOString(),
      kWh:i%2?'0.125':'0.25',
    })))
  })
  for(const change of ['point','unit','gap','duplicate','capacity','offset'] as const) {
    it('ingen delimport på sista raden i '+mode+' vid '+change,()=>{
      const result=parse(input(mode,change))
      const code=change==='offset'?'time':change
      expect(result).toMatchObject({ok:false,issues:[{code,...(change==='gap'?{}:{row:count+1})}]})
      expect(result).not.toHaveProperty('readings')
    })
  }
}
