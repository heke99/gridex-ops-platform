import { createHash } from 'node:crypto'
import * as XLSX from 'xlsx'
import { describe, expect, it } from 'vitest'
import { classifyRejection } from '@/lib/metering/mailRequest/rejection'
import { renderMeteringValuesMail } from '@/lib/metering/mailRequest/mailText'
import { buildProposal } from '@/lib/metering/mailRequest/fileProposal'
import { readMeteringFile } from '@/lib/metering/mailRequest/readFile'

const FACILITY = '735999000000000017'
const wire = (...segments: string[]) => `UNA:+.? '${segments.join("'")}'`
const aperak = (...rows: Array<[string, string]>) => wire('UNH+1+APERAK:D:96A:UN', 'BGM+313+X+27', ...rows.flatMap(([erc, field]) => [`ERC+${erc}::260`, `FTX+AAO++${field}::260+TEXT`]))

describe('orsaken till ett nej', () => {
  it.each([
    ['anläggningen', 'UTILTS_ERR', wire('UNH+1+UTILTS:D:02B:UN', 'STS+E01::260+41::260+E10::260'), 'ratta_forst'],
    ['inte vår kund', 'UTILTS_ERR', wire('STS+E01::260+41+E16::260'), 'ratta_forst'],
    ['perioden', 'APERAK', aperak(['42', '245']), 'ratta_forst'],
    ['anläggnings-id', 'APERAK', aperak(['42', '209']), 'ratta_forst'],
    ['saknad koppling', 'APERAK', aperak(['40', '107']), 'ratta_forst'],
    ['tar inte emot begäran', 'APERAK', aperak(['42', '202']), 'mejla'],
    ['tekniskt nej', 'CONTRL', wire('UNH+1+CONTRL:4:1:UN', 'UCI+REF+A:ZZ+B:ZZ+4'), 'mejla'],
    ['annat skäl', 'UTILTS_ERR', wire('STS+E01::260+41+E14::260'), 'oklart'],
    ['okänd kod', 'APERAK', aperak(['42', '999']), 'oklart'],
    ['godkänd kvittens', 'CONTRL', wire('UCI+REF+A:ZZ+B:ZZ+7'), 'oklart'],
    ['tomt svar', 'APERAK', '', 'oklart'],
  ])('%s', (_name, family, raw, decision) => { expect(classifyRejection({ family, raw }).decision).toBe(decision) })
  it('ett fel hos oss väger tyngre än ett tekniskt nej, och ett okänt fel mejlas inte', () => {
    expect(classifyRejection({ family: 'APERAK', raw: aperak(['42', '202'], ['42', '209']) }).decision).toBe('ratta_forst')
    expect(classifyRejection({ family: 'APERAK', raw: aperak(['42', '202'], ['42', '999']) }).decision).toBe('oklart')
  })
  it('visar inga tekniska koder', () => {
    for (const raw of [aperak(['42', '245']), aperak(['42', '202']), aperak(['12', '3'])]) expect(classifyRejection({ family: 'APERAK', raw }).reason).not.toMatch(/\d|APERAK|UTILTS|ERC/)
  })
})

it('mejlet har allt nätägaren behöver och inget om kunden', () => {
  const mail = renderMeteringValuesMail({ kind: 'request', caseReference: 'GX-FIR-ABC', companyName: 'Exempel El AB', organizationNumber: '556000-0000', facilityId: FACILITY, gridArea: 'NÄT',
    period: ['2026-09-30T22:00:00Z', '2026-10-31T23:00:00Z'], resolution: 'hour', missing: [['2026-10-02T22:00:00Z', '2026-10-03T22:00:00Z']], replyTo: 'svar@exempel.test' })
  for (const text of ['GX-FIR-ABC', FACILITY, 'NÄT', 'från 2026-10-01 00:00 till 2026-11-01 00:00', 'ett värde per timme', '- från 2026-10-03 00:00 till 2026-10-04 00:00', 'svar@exempel.test']) expect(mail.bodyText).toContain(text)
  expect(mail.subject).toContain('[GX-FIR-ABC]')
  expect(mail.bodyText).not.toMatch(/person|kundnummer|adress|E73|UTILTS|APERAK/i)
})

const octoberDay = { facilityIds: [FACILITY], periodStart: '2026-10-24T22:00:00.000Z', periodEnd: '2026-10-25T23:00:00.000Z', resolution: 'hour' as const }
const pad = (n: number) => String(n).padStart(2, '0')
const table = (rows: string[][], header = ['Anläggnings-id', 'Från', 'Till', 'Förbrukning (kWh)']) => [{ name: 'Blad1', rows: [header, ...rows] }]
/** 25 timmar: 02 finns två gånger när klockan ställs bak. */
const autumn = () => [0, 1, 2, 2, ...Array.from({ length: 21 }, (_, i) => i + 3)].map((hour, i) => [FACILITY, `2026-10-25 ${pad(hour)}:00`,
  hour === 23 ? '2026-10-26 00:00' : i === 2 ? '2026-10-25 02:00' : `2026-10-25 ${pad(hour + 1)}:00`, `${i + 1},5`])
const stops = (p: ReturnType<typeof buildProposal>) => p.issues.filter(i => i.severity === 'stopp').map(i => i.text)

describe('förslag från fil', () => {
  it('läser 25 timmar när klockan ställs bak', () => {
    const p = buildProposal({ ...octoberDay, tables: table(autumn()) })
    expect(p.issues).toEqual([])
    expect(p.rows).toHaveLength(25)
    expect(p.rows[2]).toEqual({ start: '2026-10-25T00:00:00.000Z', end: '2026-10-25T01:00:00.000Z', kwh: '3.5' })
    expect(p.rows[3]).toEqual({ start: '2026-10-25T01:00:00.000Z', end: '2026-10-25T02:00:00.000Z', kwh: '4.5' })
  })
  it('gissar inte vilken av de två timmarna ett ensamt värde gäller', () => {
    const p = buildProposal({ ...octoberDay, tables: table(autumn().filter((_, i) => i !== 3)) })
    expect(p.rows).toHaveLength(23)
    expect(p.issues.map(i => i.text).join(' ')).toMatch(/klockan ställs om finns bara en gång.*Värden saknas från 2026-10-25 02:00 till 2026-10-25 03:00/)
  })
  it('klarar 23 timmar när klockan ställs fram och stoppar en tid som inte finns', () => {
    const spring = { facilityIds: [FACILITY], periodStart: '2026-03-28T23:00:00.000Z', periodEnd: '2026-03-29T22:00:00.000Z', resolution: 'hour' as const }
    const hours = (list: number[]) => list.map(h => [FACILITY, `2026-03-29 ${pad(h)}:00`, '1'])
    const header = ['Anläggnings-id', 'Tid', 'kWh']
    const all = Array.from({ length: 24 }, (_, i) => i)
    const good = buildProposal({ ...spring, tables: table(hours(all.filter(h => h !== 2)), header) })
    expect([good.rows.length, good.issues]).toEqual([23, []])
    expect(stops(buildProposal({ ...spring, tables: table(hours(all), header) })).join()).toMatch(/finns inte|inte finns i Sverige/)
    // Samma fil i normaltid hela året är entydig, men börjar då på rätt ögonblick.
    const standard = buildProposal({ ...spring, tables: table(hours(all), ['Anläggnings-id', 'Tid (normaltid)', 'kWh']) })
    expect(standard.rows).toHaveLength(23)
    expect(standard.rows[0].start).toBe(spring.periodStart)
  })
  it('stoppar fel anläggning', () => {
    const p = buildProposal({ ...octoberDay, tables: table(autumn().map(row => ['735999000000000024', ...row.slice(1)])) })
    expect([p.rows, stops(p)]).toEqual([[], ['Filen gäller en annan anläggning.']])
    expect(stops(buildProposal({ ...octoberDay, tables: [{ name: 'a', rows: [['Anläggnings-id', '735999000000000024'], ['Från', 'Till', 'kWh'], ...autumn().map(r => r.slice(1))] }] }))).toEqual(['Filen gäller en annan anläggning.'])
  })
  it('kräver enhet och räknar om exakt', () => {
    const bare = ['Anläggnings-id', 'Från', 'Till', 'Värde']
    expect(stops(buildProposal({ ...octoberDay, tables: table(autumn(), bare) }))[0]).toMatch(/ingen enhet/)
    expect(stops(buildProposal({ ...octoberDay, tables: table(autumn().map(r => [...r, 'm3']), [...bare, 'Enhet']) }))[0]).toMatch(/inte är Wh/)
    expect(buildProposal({ ...octoberDay, tables: table(autumn(), ['Anläggnings-id', 'Från', 'Till', 'Värde (MWh)']) }).rows[0].kwh).toBe('1500')
    expect(buildProposal({ ...octoberDay, tables: table(autumn(), ['Anläggnings-id', 'Från', 'Till', 'Värde (Wh)']) }).rows[0].kwh).toBe('0.0015')
  })
  it('visar luckor och dubbletter och stoppar motsägelser', () => {
    const rows = autumn()
    const gap = buildProposal({ ...octoberDay, tables: table(rows.filter((_, i) => i !== 10)) })
    expect([gap.rows.length, stops(gap)]).toEqual([24, []])
    expect(gap.issues[0].text).toBe('Värden saknas från 2026-10-25 09:00 till 2026-10-25 10:00.')
    expect(buildProposal({ ...octoberDay, tables: table([...rows, rows[24]]) }).issues.map(i => i.severity)).toEqual(['varning'])
    expect(stops(buildProposal({ ...octoberDay, tables: table([...rows, [...rows[24].slice(0, 3), '99']]) }))[0]).toMatch(/olika värden/)
  })
  it('stoppar grövre upplösning, fel period, negativa värden och oklar start eller slut', () => {
    expect(stops(buildProposal({ ...octoberDay, tables: table([[FACILITY, '2026-10-25', '10']], ['Anläggnings-id', 'Datum', 'kWh']) }))[0]).toMatch(/grövre/)
    expect(stops(buildProposal({ ...octoberDay, periodStart: '2026-11-01T23:00:00.000Z', periodEnd: '2026-11-02T23:00:00.000Z', tables: table(autumn()) }))[0]).toMatch(/inga värden för perioden/)
    expect(stops(buildProposal({ ...octoberDay, tables: table(autumn().map(r => [...r.slice(0, 3), '-4'])) }))[0]).toMatch(/negativa/)
    expect(stops(buildProposal({ ...octoberDay, tables: table([['2026-10-25 04:00', '1'], ['2026-10-25 05:00', '1']], ['Tid', 'kWh']) }))[0]).toMatch(/början eller slutet/)
  })
  it('läser månadsvärden med slutdatum och utan', () => {
    const month = { facilityIds: [FACILITY], periodStart: '2026-10-31T23:00:00.000Z', periodEnd: '2026-11-30T23:00:00.000Z', resolution: 'month' as const }
    const expected = [{ start: month.periodStart, end: month.periodEnd, kwh: '812.4' }]
    expect(buildProposal({ ...month, tables: table([[FACILITY, '2026-11-01', '2026-11-30', '812,4']]) }).rows).toEqual(expected)
    expect(buildProposal({ ...month, tables: table([[FACILITY, '2026-11-01', '2026-12-01', '812,4']]) }).rows).toEqual(expected)
    expect(buildProposal({ ...month, tables: table([[FACILITY, '2026-11', '812,4']], ['Anläggnings-id', 'Månad', 'kWh']) }).rows).toEqual(expected)
  })
})

describe('originalfilen', () => {
  const file = (bytes: Buffer, filename: string, contentType = 'application/octet-stream') => ({ mimePart: 2, filename, contentType, sha256: createHash('sha256').update(bytes).digest('hex'), contentBase64: bytes.toString('base64') })
  const workbook = (rows: unknown[][], bookType: XLSX.BookType = 'xlsx') => {
    const book = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows, { cellDates: false }), 'Värden')
    return XLSX.write(book, { type: 'buffer', bookType }) as Buffer
  }
  it('läser en hel månad med kvartsvärden från Excel', async () => {
    const rows = Array.from({ length: 2880 }, (_, i) => { const at = new Date(Date.UTC(2026, 10, 1) + i * 900_000).toISOString(); return [FACILITY, `${at.slice(0, 10)} ${at.slice(11, 16)}`, 0.125] })
    const read = await readMeteringFile(file(workbook([['Anläggnings-id', 'Tid', 'kWh'], ...rows]), 'svar.xlsx'))
    if (read.kind !== 'table') throw new Error(read.reason)
    const p = buildProposal({ tables: read.tables, facilityIds: [FACILITY], periodStart: '2026-10-31T23:00:00.000Z', periodEnd: '2026-11-30T23:00:00.000Z', resolution: 'quarter_hour' })
    expect([p.rows.length, p.rows[0].kwh, p.issues]).toEqual([2880, '0.125', []])
  })
  it('läser svensk CSV med decimalkomma och äldre teckenkodning', async () => {
    const read = await readMeteringFile(file(Buffer.from('Anläggnings-id;Datum;Förbrukning (kWh)\r\n735999000000000017;2026-10-25;12,75\r\n', 'latin1'), 'svar.csv', 'text/csv'))
    expect(read).toEqual({ kind: 'table', tables: [{ name: 'CSV', rows: [['Anläggnings-id', 'Datum', 'Förbrukning (kWh)'], [FACILITY, '2026-10-25', '12,75'], ['']] }] })
  })
  it('gissar inte ett anläggnings-id som Excel har förkortat', async () => {
    const read = await readMeteringFile(file(workbook([['Anläggnings-id', 'Datum', 'kWh'], [735999000000000017, '2026-10-25', 1]]), 'svar.xlsx'))
    expect(read.kind === 'table' && read.tables[0].rows[1][0]).toBe('#oläsligt')
  })
  it('öppnar inte ändrade filer, PDF eller makron', async () => {
    expect((await readMeteringFile({ ...file(Buffer.from('a;b'), 'a.csv'), sha256: '0'.repeat(64) })).kind).toBe('unreadable')
    expect(await readMeteringFile(file(Buffer.from('%PDF-1.7'), 'a.pdf'))).toMatchObject({ kind: 'unreadable', reason: expect.stringContaining('PDF') })
    expect((await readMeteringFile(file(workbook([['a']]), 'a.xlsm'))).kind).toBe('unreadable')
  })
})
