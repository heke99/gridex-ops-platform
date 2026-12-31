import { describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import * as XLSX from 'xlsx'
import { parseMissingValuesReadings as parse, type ReadingsInput } from '@/lib/metering/missingValues/readings'

const point = '735999888000000123'
const other = '735999888000000130'
const header = ['Anläggnings-ID', 'Från', 'Till', 'Värde', 'Enhet']
const input: ReadingsInput = { fileName: 'mätning.csv', bytes: new Uint8Array(), meteringPointId: point,
  from: '2026-03-29', toExclusive: '2026-03-30', resolution: 'hour', maxKWhPerInterval: '1.25' }
const autumn: ReadingsInput = { ...input, from: '2026-10-25', toExclusive: '2026-10-26' }
// Independent boundaries and offsets. All files are generated in memory.
function rows(fall = false, quarter = false) {
  const first = Date.parse(fall ? '2026-10-24T22:00Z' : '2026-03-28T23:00Z')
  const cut = Date.parse(fall ? '2026-10-25T01:00Z' : '2026-03-29T01:00Z')
  const stamp = (index: number) => {
    const ms = first + index * (quarter ? 900000 : 3600000)
    const offset = (ms < cut) === fall ? 2 : 1
    return new Date(ms + offset * 3600000).toISOString().slice(0, 16) + '+0' + offset + ':00'
  }
  return Array.from({ length: (fall ? 25 : 23) * (quarter ? 4 : 1) },
    (_, i) => [point, stamp(i), stamp(i + 1), '1,25', 'kWh'])
}
function csv(values: string[][], columns = header) {
  return Buffer.from('\uFEFF' + [columns, ...values].map(row => row.join(';')).join('\r\n') + '\r\n')
}
function excel(values: unknown[][], change?: (wb: XLSX.WorkBook, ws: XLSX.WorkSheet) => void, shared = true): ReadingsInput {
  const wb = XLSX.utils.book_new()
  const ws = XLSX.utils.aoa_to_sheet([header, ...values])
  XLSX.utils.book_append_sheet(wb, ws, 'Mätning')
  change?.(wb, ws)
  const bytes: Buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx', bookSST: shared, compression: shared })
  return { ...input, fileName: 'mätning.xlsx', bytes }
}
function held(request: ReadingsInput, code: string, row?: number) {
  const result = parse(request)
  expect(result).toMatchObject({ ok: false, issues: [{ code, ...(row == null ? {} : { row }) }] })
  expect(result).not.toHaveProperty('readings')
  expect(JSON.stringify(result)).not.toContain(point)
  expect(JSON.stringify(result)).not.toContain(other)
}
describe('Mätvärden från mejl, originalet måste täcka hela beställningen', () => {
  it.each([[false, false, 23], [true, false, 25], [false, true, 92], [true, true, 100]] as const)(
    'svensk tid, höst %s, kvart %s ger %d värden i både CSV och Excel', (fall, quarter, count) => {
      const values = rows(fall, quarter).reverse()
      for (const file of [{ ...input, bytes: csv(values) }, excel(values)]) {
        const scope = fall ? autumn : input
        const result = parse({ ...file, from: scope.from, toExclusive: scope.toExclusive, resolution: quarter ? 'quarter' : 'hour' })
        expect(result.ok).toBe(true)
        if (!result.ok) throw Error()
        expect(result.readings).toHaveLength(count)
        expect(result.readings[0]).toMatchObject({ row: count + 1, kWh: '1.25', start: fall ? '2026-10-24T22:00:00.000Z' : '2026-03-28T23:00:00.000Z' })
        expect(result.readings[count - 1]).toMatchObject({ row: 2, end: fall ? '2026-10-25T23:00:00.000Z' : '2026-03-29T22:00:00.000Z' })
        expect(result.fileSha256).toBe(createHash('sha256').update(file.bytes).digest('hex'))
        expect(result.sheet).toBe(file.fileName.endsWith('xlsx') ? 'Mätning' : null)
      }
    })
  it('vanligt dygn, lokala tider utan offset och utan tusentalsmarkör', () => {
    const values = Array.from({ length: 24 }, (_, i) => [point, '2026-02-01 ' + String(i).padStart(2, '0') + ':00',
      i === 23 ? '2026-02-02 00:00' : '2026-02-01 ' + String(i + 1).padStart(2, '0') + ':00', '0', 'kWh'])
    const bytes = Buffer.from([header, ...values].map(row => row.join(',')).join('\n'))
    const result = parse({ ...input, from: '2026-02-01', toExclusive: '2026-02-02', bytes })
    expect(result.ok && result.readings.every(row => row.kWh === '0')).toBe(true)
  })
  it.each(['0.00125', '0,00125'])('räknar exakt om %s MWh', value => {
    const file = csv(rows().map(([id, a, b]) => [id, a, b, value, 'MWh']))
    const r = parse({ ...input, bytes: file })
    expect(r.ok && r.unit === 'MWh' && r.readings.every(row => row.kWh === '1.25')).toBe(true)
    held({ ...input, bytes: file, maxKWhPerInterval: '1.249999999999' }, 'capacity', 2)
  })
  it('kWh och MWh får inte blandas eller tolkas som samma tal', () => {
    const values = rows()
    values[9][4] = 'MWh'
    held({ ...input, bytes: csv(values) }, 'unit', 11)
    held(excel(values), 'unit', 11)
    held({ ...input, bytes: csv(values.map(v => [...v.slice(0, 4), 'MWh'])) }, 'capacity', 2)
  })
  it.each([[0, other, 'point'], [1, '2026-03-29T02:00', 'time'], [1, '2026-03-29T04:00+01:00', 'time'],
    [1, '2026-03-28T04:00', 'period'], [1, '2026-03-29T04:01', 'period'], [2, '2026-03-29T05:30', 'period'],
    [3, '1.25', 'decimal'], [3, '1,000', 'decimal'], [3, '20000000', 'capacity'], [4, 'MW', 'unit'],
    [4, 'mWh', 'unit']] as const)('oklar cell %s %s stoppar hela filen', (col, value, code) => {
    const values = rows()
    values[4][col] = value
    held({ ...input, bytes: csv(values) }, code, 6)
    held(excel(values), code, 6)
  })
  it.each(['-1', '0,0.2', '+2', '1e-2', '=1', 'NaN', ' 0', '0 ', '0x1', '0.00000000000001', '1 234', ''])(
    'oklart tal %s', value => {
      const data = rows()
      data[1][3] = value
      held({ ...input, bytes: csv(data) }, 'quantity', 3)
    })
  it('filen får inte ange sin egen kapacitet eller förvald anläggning', () => {
    const bytes = csv(rows())
    for (const maxKWhPerInterval of [null, undefined, NaN, 0, '0.00', '1,25', Infinity, -1]) {
      held({ ...input, bytes, maxKWhPerInterval }, 'capacity')
    }
    held({ ...input, bytes, meteringPointId: point.slice(0, 17) + '8' }, 'point')
    held({ ...input, bytes, from: '2026-02-30' }, 'period')
    held({ ...input, bytes, from: input.toExclusive }, 'period')
    held({ ...input, bytes, from: '2025-01-01' }, 'period')
    held({ ...input, bytes, resolution: 'quarter' }, 'period', 2)
    held({ ...input, bytes, decimalSeparator: '.' }, 'decimal', 2)
  })
  it('kräver säkert decimaltecken vid tvetydiga tal', () => {
    const bytes = csv(rows().map(v => [...v.slice(0, 3), '1,125', 'kWh']))
    held({ ...input, bytes }, 'decimal', 2)
    const result = parse({ ...input, bytes, decimalSeparator: ',' })
    expect(result.ok && result.readings.every(v => v.kWh === '1.125')).toBe(true)
  })
  it('stoppar den dubbla hösttimmen utan UTC-offset', () => {
    const values = rows(true)
    values[3][1] = '2026-10-25T02:00'
    held({ ...autumn, bytes: csv(values) }, 'time', 5)
  })
  it('tomt, delvis, hål, två identiska leveranser och en dubblett som döljer en lucka', () => {
    const values = rows()
    for (const part of [[], values.slice(0, 10), values.slice(1), values.filter((_, i) => i !== 3)]) {
      held({ ...input, bytes: csv(part) }, 'gap')
      held(excel(part), 'gap')
    }
    for (const dupe of [[...values, ...values], [...values.slice(0, 5), values[3], ...values.slice(6)]]) {
      held({ ...input, bytes: csv(dupe) }, 'duplicate')
      held(excel(dupe), 'duplicate')
    }
    expect(parse({ ...input, bytes: csv(values) })).toEqual(parse({ ...input, bytes: csv(values) }))
  })
  it('felaktiga rubriker, trasiga rader, fel filtyp och kodning', () => {
    held({ ...input, bytes: csv(rows(), [...header.slice(0, 4), 'Värde']) }, 'columns', 1)
    held({ ...input, bytes: csv([...rows(), ['kommentar']]) }, 'format')
    held({ ...input, bytes: Buffer.of(255, 254, 0) }, 'format')
    held({ ...input, bytes: csv(rows()), fileName: 'fil.pdf' }, 'file')
    held({ ...input, bytes: csv(rows()), fileName: 'fil.xlsx' }, 'format')
    held(input, 'file')
  })
  it('vanliga talceller i Excel och okomprimerade strängar', () => {
    const file = excel(rows().map(v => [...v.slice(0, 3), 1.25, 'kWh']), undefined, false)
    expect(parse(file)).toMatchObject({ ok: true, format: 'xlsx' })
  })
  it('avvisar avrundat id, formler även med sparat svar, dolda rader, flera blad och trasig zip', () => {
    const data = rows()
    held(excel(data, (_, sheet) => { sheet.A2 = { t: 'n', v: Number(point) } }), 'format')
    held(excel(data, (_, sheet) => { sheet.D2 = { t: 'n', v: 1, f: '1+0' } }), 'format')
    held(excel(data, (_, sheet) => { sheet['!rows'] = [{}, { hidden: true }] }), 'format')
    held(excel(data, book => XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['extra']]), 'Extra')), 'format')
    const corrupt = excel(data)
    corrupt.bytes[123] ^= 1
    held(corrupt, 'format')
  })
  it('komma som både avgränsare och citerat decimaltecken', () => {
    const bytes = Buffer.from([header, ...rows()].map(row => row.map(v => '"' + v + '"').join(',')).join('\n'))
    const result = parse({ ...input, bytes })
    expect(result.ok && result.readings.every(v => v.kWh === '1.25')).toBe(true)
    held({ ...input, bytes: Buffer.from(bytes.toString().replace('"1,25"', '1,25')) }, 'format')
  })
  it('Excel med svenskt kalenderdatum, avvisar avrundad tid, dolt värde och otydlig vintertid', () => {
    const dated = (fall: boolean, mutate?: (sheet: XLSX.WorkSheet) => void) => {
      const file = excel(rows(fall), (_, sheet) => {
        for (let i = 2; i < (fall ? 27 : 25); i++) {
          for (const col of ['B', 'C']) {
            const tag = col + i
            const civil = sheet[tag].v.slice(0, 16)
            const serial = (Date.parse(civil + 'Z') - Date.UTC(1899, 11, 30)) / 86400000
            sheet[tag] = { t: 'n', v: serial, z: 'yyyy-mm-dd hh:mm' }
          }
        }
        mutate?.(sheet)
      })
      return { ...(fall ? autumn : input), bytes: file.bytes, fileName: file.fileName }
    }
    const spring = parse(dated(false))
    expect(spring.ok && spring.readings.length).toBe(23)
    held(dated(true), 'time')
    held(dated(false, ws => { ws.B2.v += 1 / 86400 }), 'format')
    held(dated(false, ws => { ws.D2 = { t: 'n', v: 1.25, z: '0%' } }), 'format')
  })
  it('inget förvalt värde för en tom cell, giltigt nollvärde i Excel', () => {
    held(excel(rows(), (_, sheet) => { delete sheet.D6 }), 'format')
    const parsed = parse(excel(rows(), (_, sheet) => { sheet.D6 = { t: 'n', v: 0 } }))
    expect(parsed.ok && parsed.readings[4]).toMatchObject({ kWh: '0', row: 6 })
  })
  it('avvisar för stor fil, extra slutrad och sammanfogade celler', () => {
    held({ ...input, bytes: new Uint8Array(4 * 1024 * 1024 + 1) }, 'file')
    held({ ...input, bytes: Buffer.concat([csv(rows()), Buffer.from('\n')]) }, 'format')
    held(excel(rows(), (_, sheet) => { sheet['!merges'] = [XLSX.utils.decode_range('D2:D3')] }), 'format')
  })
  it('respekterar även enheten i en uttrycklig beställning och får samma exakta kWh från båda filtyperna', () => {
    const file = excel(rows().map(v => [...v.slice(0, 3), 0.00125, 'MWh']))
    held({ ...file, expectedUnit: 'kWh' }, 'unit', 2)
    const result = parse({ ...file, expectedUnit: 'MWh' })
    const baseline = parse({ ...input, bytes: csv(rows()), expectedUnit: 'kWh' })
    expect(result.ok && baseline.ok).toBe(true)
    if (result.ok && baseline.ok) expect(result.readings).toEqual(baseline.readings)
  })
  it('oktober med vintertid innehåller 2980 kvartsvärden för hela månaden', () => {
    const first = Date.parse('2026-09-30T22:00:00Z')
    const stamp = (i: number) => {
      const ms = first + i * 900000
      const offset = ms < Date.parse('2026-10-25T01:00Z') ? 2 : 1
      return new Date(ms + offset * 3600000).toISOString().slice(0, 16) + '+0' + offset + ':00'
    }
    const data = Array.from({ length: 2980 }, (_, i) => [point, stamp(i), stamp(i + 1), '0.125', 'kWh'])
    const file = excel(data)
    const result = parse({ ...file, from: '2026-10-01', toExclusive: '2026-11-01', resolution: 'quarter' })
    expect(result.ok && result.readings.length).toBe(2980)
    expect(result.ok && result.readings[2979].end).toBe('2026-10-31T23:00:00.000Z')
  })
})
