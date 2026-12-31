import { deflateRawSync, deflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { parseBillingUnderlayText } from '@/lib/billing/importParser'
import { parseDelimitedCustomerRows, parsePdfCustomerRows, parseXlsxCustomerRows } from '@/lib/customers/importParser'

function zip(files: Array<[string, string]>): Buffer {
  const parts: Buffer[] = [], central: Buffer[] = []
  let offset = 0
  for (const [name, text] of files) {
    const data = deflateRawSync(Buffer.from(text)), nameBytes = Buffer.from(name)
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(nameBytes.length, 26)
    const entry = Buffer.alloc(46); entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(8, 10)
    entry.writeUInt32LE(data.length, 20); entry.writeUInt16LE(nameBytes.length, 28); entry.writeUInt32LE(offset, 42)
    parts.push(local, nameBytes, data); central.push(entry, nameBytes)
    offset += 30 + nameBytes.length + data.length
  }
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(offset, 16)
  return Buffer.concat([...parts, ...central, end])
}
const cell = (ref: string, value: string) => value ? `<c r="${ref}" t="inlineStr"><is><t>${value}</t></is></c>` : `<c r="${ref}" s="1"/>`
const sheet = (rows: string[][]) => `<worksheet><sheetData>${rows.map((row, y) => `<row r="${y + 1}">${row.map((value, x) => cell(`${'ABC'[x]}${y + 1}`, value)).join('')}</row>`).join('')}</sheetData></worksheet>`

describe('OPS-025 kundfil', () => {
  it('håller ihop en citerad radbrytning', () => {
    const read = parseDelimitedCustomerRows('fornamn;adress;email\r\nAda;"Gatan 1\r\nPort B; vån 2";ada@example.test\r\nBo;Vägen 2;bo@example.test')
    expect(read.rows).toEqual([
      { first_name: 'Ada', street: 'Gatan 1\nPort B; vån 2', email: 'ada@example.test' },
      { first_name: 'Bo', street: 'Vägen 2', email: 'bo@example.test' },
    ])
    expect(read.warnings).toEqual([])
  })
  it.each(['epost;email', 'email;email'])('stoppar olika adresser i %s och pekar på filens rad', header => {
    const read = parseDelimitedCustomerRows(`${header};adress\na@example.test;a@example.test;"x\ny"\na@example.test;b@example.test;z`)
    expect(read.rows).toEqual([])
    expect(read.warnings[0]).toContain('Rad 4 har olika värden')
  })
  it('behåller den ifyllda adressen när den andra är tom och varnar', () => {
    const read = parseDelimitedCustomerRows('email;epost\na@example.test;')
    expect(read.rows).toEqual([{ email: 'a@example.test' }])
    expect(read.warnings.join()).toContain('betyder samma sak')
  })
  it('stoppar ett citat utan slut och flyttar inte kolumner vid tom första tabbcell', () => {
    expect(parseDelimitedCustomerRows('email;adress\na@example.test;"Gatan').rows).toEqual([])
    expect(parseDelimitedCustomerRows('fornamn\temail\n\ta@example.test').rows).toEqual([{ first_name: '', email: 'a@example.test' }])
  })
})

describe('OPS-024 Excel', () => {
  const files: Array<[string, string]> = [
    ['xl/workbook.xml', '<workbook><sheets><sheet name="Gömt" state="hidden" r:id="r3"/><sheet name="Kunder" r:id="r2"/><sheet name="Gamla" r:id="r1"/></sheets></workbook>'],
    ['xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/><Relationship Id="r2" Target="worksheets/sheet2.xml"/><Relationship Id="r3" Target="worksheets/sheet3.xml"/></Relationships>'],
    ['xl/worksheets/sheet1.xml', sheet([['email'], ['gammal@example.test']])],
    ['xl/worksheets/sheet2.xml', sheet([['fornamn', 'telefon', 'email'], ['Ada', '', 'ny@example.test']])],
    ['xl/worksheets/sheet3.xml', sheet([['email'], ['gomd@example.test']])],
  ]
  it('läser första synliga bladet oavsett ordning i arkivet och säger vilket', () => {
    for (const order of [files, [...files].reverse()]) {
      const read = parseXlsxCustomerRows(zip(order))
      expect(read.rows).toEqual([{ first_name: 'Ada', phone: '', email: 'ny@example.test' }])
      expect(read.warnings).toEqual(['Bladet "Kunder" lästes. Dessa blad lästes inte: "Gamla".'])
    }
  })
})

describe('OPS-023 PDF', () => {
  const pdf = (pages: string[]) => Buffer.concat([
    Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog, /Title (Kort; med, tecken) >>\nendobj\n'),
    ...pages.map(lines => {
      const body = deflateSync(Buffer.from(`BT\n${lines.split('\n').map(line => `(${line}) Tj`).join('\n')}\nET`, 'latin1'))
      return Buffer.concat([Buffer.from(`2 0 obj\n<< /Filter /FlateDecode >>\nstream\n`), body, Buffer.from('\nendstream\nendobj\n')])
    }),
    Buffer.from('xref\n0 3\n0000000000 65535 f, x\ntrailer\n<< /Size 3 >>\n%%EOF'),
  ])
  const card = (n: number) => `Kundkort, ansokan\nNamn: Ada Prov${n}\nFaktura-e-post: faktura@example.test\nE-post: ada${n}@example.test\nAdress: Gatan 1, 2 tr\nVillkor galler, se webben`
  it('ger en rad för ett kundkort, med rätt e-post', () => {
    const read = parsePdfCustomerRows(pdf([card(1)]))
    expect(read.rows).toHaveLength(1)
    expect(read.rows[0]).toMatchObject({ email: 'ada1@example.test', invoice_email: 'faktura@example.test', first_name: 'Ada' })
  })
  it('gissar inte när två kunder finns och skapar inget av en bild', () => {
    expect(parsePdfCustomerRows(pdf([card(1), card(2)]))).toMatchObject({ rows: [], ocrStatus: 'needs_ocr' })
    const image = Buffer.concat([Buffer.from('%PDF-1.4\n1 0 obj\n<< /Producer (Skanner, version 2; test) /Kids [1, 2] >>\nendobj\n2 0 obj\n<< /Filter /DCTDecode >>\nstream\n'), Buffer.alloc(200, 65), Buffer.from('\nendstream\nendobj\n%%EOF')])
    expect(parsePdfCustomerRows(image)).toMatchObject({ rows: [], ocrStatus: 'needs_ocr' })
  })
  it('läser en tabell över två sidor med upprepad rubrik utan fotnoter', () => {
    const head = 'fornamn;email;telefon'
    const read = parsePdfCustomerRows(pdf([`${head}\nAda;a@example.test;1\nSida 1; av 2`, `${head}\nBo;b@example.test;2`]))
    expect(read.rows.map(row => row.email)).toEqual(['a@example.test', 'b@example.test'])
    expect(read.warnings.join()).toContain('1 textrader')
  })
})

describe('OPS-025 och OPS-026 fakturafil', () => {
  const head = 'customer_id;year;month;kwh;belopp_ex_moms;kommentar'
  it('håller ihop citerad radbrytning och räknar filens rader', () => {
    const read = parseBillingUnderlayText(`${head}\nk1;2026;12;120,25;10;"rad ett\nrad två"\nk2;2026;11;1 300,5;2;`)
    expect(read.rows.map(row => [row.rowNumber, row.totalKwh, row.issues.length])).toEqual([[2, 120.25, 0], [4, 1300.5, 0]])
    expect(read.rows[0].raw.kommentar).toBe('rad ett\nrad två')
  })
  it('stoppar dubbla kolumner i filen', () => {
    const read = parseBillingUnderlayText('customer_id;year;month;total_kwh;total_kwh\nk1;2026;12;120,25;300')
    expect(read).toMatchObject({ rows: [], issues: [{ code: 'duplicate_column' }] })
  })
  it.each([
    ['k1;2026;12rest;1;1;', 'period_missing'], ['k1;26;12;1;1;', 'period_missing'], ['k1;2026;12;1.234,5;1;', 'number_invalid'],
    ['k1;2026;12;1;1;;300', 'too_many_columns'],
  ])('stoppar %s', (row, code) => {
    const [read] = parseBillingUnderlayText(`${head}\n${row}`).rows
    expect(read.status).toBe('failed')
    expect(read.issues.map(issue => issue.code)).toContain(code)
  })
  it.each([
    ['kund_id', 'k2'], ['metering_point_id;anläggningsid', 'm1;m2'], ['site_id;customer_site_id', 's1;s2'],
    ['grid_owner_id;natagare_id', 'n1;n2'], ['source_request_id;request_id', 'r1;r2'],
  ])('stoppar olika id i %s, men inte samma id två gånger', (columns, values) => {
    const codes = (cells: string) => parseBillingUnderlayText(`customer_id;year;month;kwh;belopp_ex_moms;${columns}\nk1;2026;12;1;1;${cells}`).rows[0].issues.map(issue => issue.code)
    expect(codes(values)).toEqual(['column_conflict'])
    expect(codes(columns === 'kund_id' ? 'k1' : [values.split(';')[0], values.split(';')[0]].join(';'))).toEqual([])
  })
  it('stoppar olika värden i två kolumner med samma betydelse', () => {
    const [read] = parseBillingUnderlayText('customer_id;year;month;total_kwh;kwh\nk1;2026;12;120,25;300').rows
    expect(read.issues.map(issue => issue.code)).toContain('column_conflict')
  })
})
