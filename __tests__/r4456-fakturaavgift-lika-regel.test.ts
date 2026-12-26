// r4456: 25.18, 12 kap. 28 § elmarknadslagen. Samma regel finns i koden och i databasen.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'
import { invoiceFeeRefused, isInvoiceFeeComponent, lockedLinesHaveInvoiceFee } from '@/lib/customer-contracts/invoiceFeeRule'
function feeDefinition() {
  const sql = readFileSync('supabase/migrations/20270120676101_fee_billed_on_invoice.sql', 'utf8')
  return sql.slice(sql.indexOf('CREATE OR REPLACE FUNCTION public.gridex_is_invoice_fee_component_v1'), sql.indexOf('REVOKE ALL ON FUNCTION public.gridex_is_invoice_fee_component_v1'))
}

it('prövar avgiftens ändamål även när prisraden har flera namn', async () => {
  const cases: Array<[Record<string, unknown>, boolean]> = [
    [{ component_type: 'fixed_monthly_fee', name: 'Avgift för faktura på papper' }, true],
    [{ name: 'Månadsavgift', customer_name: 'Fakturaavgift (papper)' }, true],
    [{ name: 'Månadsavgift', customer_name: 'Fakturaavgift per månad' }, true],
    [{ name: 'Månadsavgift', customer_name: 'Fakturaavgift inklusive moms' }, true],
    [{ name: 'Månadsavgift', customer_name: 'Fakturaavgift ingår inte' }, true],
    [{ name: 'Månadsavgift', customer_name: 'Pappersavgift – varje utskick' }, true],
    [{ name: 'Månadsavgift', customer_name: 'Avgift för', invoice_line_name: 'pappersfaktura per post' }, true],
    [{ name: 'Månadsavgift', label: 'Er faktura', customer_name: 'Avgift per månad' }, true],
    [{ name: 'Månadsavgift', customer_name: 'Fakturaavgift ingår' }, false],
    [{ name: 'Månadsavgift', customer_name: 'Fakturaavgift (utan extra kostnad)' }, false],
    [{ name: 'Månadsavgift', customer_name: 'Avgift för faktura på papper ingår' }, false],
    [{ name: 'Månadsavgift', customer_name: 'Pappersavgift 0 kr' }, false],
    [{ name: 'Månadsavgift', customer_name: 'Fakturaavgift (papper)', calculation_type: '\u00a0discount_fixed' }, false],
    ...['\t', '\r\n', '\u0085', '\u00a0', '\u1680', '\u2002', '\u2007', '\u2028', '\u2029', '\u202f', '\u205f', '\u3000', '\ufeff'].flatMap(
      (space): Array<[Record<string, unknown>, boolean]> => [
        [{ name: ['Avgift', 'för', 'betalning', 'på', 'faktura'].join(space) }, true],
        [{ component_code: space + 'invoice_fee' + space, name: 'Månadsavgift' }, true],
        [{ component_type: space + 'monthly_fee' + space, name: 'Pappersfaktura ingår' }, false],
        [{ component_code: 'paper' + space + 'invoice' }, true],
      ],
    ),
    [{ name: 'Månadsavgift', customer_name: 'Fakturaavgift' }, true],
    [{ name: 'Månadsavgift', customer_name: 'Pappersavgift' }, true],
    [{ component_type: 'fixed_monthly_fee', name: 'Månadsavgift', metadata: { invoice_line_name: 'Fakturaavgift' } }, true],
    [{ name: 'Månadsavgift', customer_name: 'Pappersfaktura ingår' }, false],
    [{ name: 'Månadsavgift', customer_name: 'Månadsavgift utan pappersavgift' }, false],
    [{ component_code: 'extra_1', name: 'Avgift per faktura' }, true],
    [{ component_type: 'fixed_monthly_fee', name: 'Pappersavgift' }, true],
    [{ component_type: 'fixed_monthly_fee', name: 'Er faktura', customer_name: 'Avgift' }, true],
    [{ component_type: 'fixed_monthly_fee', name: 'Avgift per e-faktura' }, true],
    [{ component_type: 'fixed_monthly_fee', name: 'Avgift för', invoice_line_name: 'Fakturan' }, true],
    [{ component_type: 'fixed_monthly_fee', name: 'Pappersfaktura ingår' }, false],
    [{ component_type: 'fixed_monthly_fee', name: 'Månadsavgift utan pappersavgift' }, false],
    [{ component_type: 'fixed_monthly_fee', name: 'Din faktura', label: 'Avgift för flytt' }, false],
    [{ component_type: 'fixed_monthly_fee', name: 'Rad på fakturan', label: 'Avgift' }, false],
    [{ component_type: 'fixed_monthly_fee', name: 'Administrationsavgift', unit: 'sek_invoice' }, false],
    [{ name: 'Avgift för betalning på e-faktura' }, true],
    [{ name: 'Avgift för betalning', invoice_line_name: 'på faktura' }, true],
    [{ label: 'Avgift för att betala på faktura' }, true],
    [{ customer_name: 'Avgift för att faktureras per post' }, true],
    [{ invoice_line_name: 'Pappersavgift' }, true],
    [{ name: 'Din faktura', label: 'Administrationsavgift' }, true],
    [{ name: 'Vår e-faktura', label: '', metadata: { invoice_line_name: 'Avgift' } }, true],
    [{ customer_name: 'Avgift för ', invoice_line_name: ' Fakturering' }, true],
    [{ name: 'Avgift', metadata: { customer_name: 'för e-faktura' } }, true],
    [{ name: 'Flyttavgift för ny adress faktureras i efterhand' }, false],
    [{ name: 'Service på din faktura', label: 'Avgift för flytt' }, false],
    [{ name: 'Avgift för flytt på nästa faktura', label: 'Avgift' }, false],
    [{ name: 'Avgift för att flytta', label: 'Faktureras vid avslut' }, false],
    [{ name: 'Avgift för', invoice_line_name: 'Fakturerad el' }, false],
    [{ name: 'Rabatt', label: 'Pappersavgift', calculation_type: 'discount_fixed' }, false],
    [{ name: 'Månadsavgift utan pappersavgift' }, false],
  ]
  const db = new PGlite()
  try {
    await db.exec(feeDefinition())
    for (const [component, expected] of cases) {
      const result = await db.query<{ fee: boolean }>('select public.gridex_is_invoice_fee_component_v1($1::jsonb) fee', [JSON.stringify(component)])
      const refused = invoiceFeeRefused({ invoiceFeeSek: 0, components: [{ ...component, amount: 19 }] })
      expect.soft({ component: isInvoiceFeeComponent(component), db: result.rows[0].fee, refused }, JSON.stringify(component))
        .toEqual({ component: expected, db: expected, refused: expected })
    }
  } finally { await db.close() }
})

it('känner igen samma avgift i ett eller två fält vid månadsdebitering och i låst pris', async () => {
  const names = [
    'Pappersfaktura', 'Pappersfakturaavgift', 'Avgift för pappersfaktura', 'Faktureringsavgift',
    'Fakturaadministrationsavgift', 'Aviavgift', 'Aviseringsavgift', 'Invoice fee', 'Paper invoice',
    'Avgift för faktura', 'Avgift för varje faktura', 'Avgift för slutfakturan', 'Avgift för fakturering',
    'Avgift för att fakturera dig', 'Avgift för fakturahantering', 'Avgift för din faktura faktureras månadsvis',
    'Avgift för e-faktura faktureras på slutfakturan', 'Avgift för kopia på faktura', 'Avgift för utskick av faktura',
    'Avgift för utskick på papper av faktura', 'Avgift för faktura på papper', 'Avgift för pappersfaktura på slutfakturan',
    'Faktura Avgift', 'E-faktura Administrationsavgift', 'Fakturaavgift per månad', 'Pappersavgift',
  ]
  const db = new PGlite()
  try {
    await db.exec(feeDefinition())
    for (const name of names) {
      const words = name.split(' ')
      for (let split = 1; split <= words.length; split++) {
        const description = words.slice(0, split).join(' ')
        const metadata = { customer_name: words.slice(split).join(' ') }
        const stored = { component_type: 'fixed_monthly_fee', name: description, metadata }
        const offer = { component_code: 'monthly_fee', name: description, label: metadata.customer_name, amount: 19 }
        const locked = { line_type: stored.component_type, description, amount_ex_vat: 19, metadata }
        const sql = await db.query<{ fee: boolean }>(
          'select public.gridex_is_invoice_fee_component_v1(value) fee from jsonb_array_elements($1::jsonb)',
          [JSON.stringify([offer, stored])],
        )
        expect.soft({
          offer: invoiceFeeRefused({ invoiceFeeSek: 0, components: [offer] }),
          locked: lockedLinesHaveInvoiceFee([locked]),
          db: sql.rows.map(row => row.fee),
        }, JSON.stringify(offer)).toEqual({ offer: true, locked: true, db: [true, true] })
      }
    }
  } finally { await db.close() }
})

it('behåller betydelsen vid varje ordgräns och när prismotorn upprepar fakturatexten', async () => {
  const charged = [
    ...['Avgift', 'Månadsavgift', 'Tillägg'].flatMap(fee =>
      ['betalning', 'att betala'].flatMap(payment =>
        ['på', 'med'].flatMap(method =>
          ['faktura', 'e-faktura', 'pappersfaktura'].map(bill => [fee, 'för', payment, method, bill].join(' ')),
        ),
      ),
    ),
    'Månadsavgift för varje fakturering',
    'Kostnad för pappersfaktura', 'Porto för pappersfaktura', 'Utskick av pappersfaktura',
    'Administrationsavgift för pappersfaktura', 'Extra fakturaavgift', 'Tillägg för pappersfaktura',
    'Fakturaavgift ingår inte', 'Pappersavgift ingår ej', 'Avgift för faktura ingår ej',
    'Fakturaavgift inkl. moms', 'Pappersfaktura inklusive moms', 'Månadsavgift för fakturering',
    'Månadsavgift för fakturahantering', 'Månadsavgift för fakturautskick', 'Månadsavgift för utskick av faktura',
    'Månadsavgift för kopia på faktura', 'Månadsavgift för att fakturera dig', 'Tillägg för faktura på papper',
    'Tillägg för e-faktura',
  ]
  const other = [
    ...['Månadsavgift', 'Månadsavgift för el'].flatMap(price =>
      ['inkl.', 'inklusive', 'inkluderar', 'utan'].flatMap(modifier =>
        ['fakturaavgift', 'pappersfaktura', 'pappersavgift', 'avgift för e-faktura'].map(bill => [price, modifier, bill].join(' ')),
      ),
    ),
    'Månadsavgift – pappersfaktura är inte inkluderad', 'Månadsavgift för kund med e-faktura',
    'Månadsavgift för avtal utan faktura på papper', 'Månadsavgift för fakturerad period',
    'Månadsavgift inkluderar avgift för betalning med faktura', 'Månadsavgift för el inklusive utskick av faktura',
    'Avgift för flytt på nästa faktura', 'Avgift för avläsning vid slutfaktura',
    'Avgift för flytt på fakturan', 'Pappersfaktura ingår', 'Fakturaavgift utan extra kostnad', 'Pappersavgift 0 kr',
    'Avgift för faktura på papper ingår', 'Fakturaavgift gratis',
  ]
  const rows: Array<{ component: Record<string, unknown>; expected: boolean }> = []
  for (const component_type of ['addon', 'fixed_monthly_fee']) {
    for (const phrase of [...charged, ...other]) {
      const expected = charged.includes(phrase)
      const words = phrase.split(' ')
      for (let split = 1; split <= words.length; split++) {
        const customer_name = words.slice(0, split).join(' ')
        const invoice_line_name = words.slice(split).join(' ')
        const name = invoice_line_name || customer_name
        rows.push(
          { component: { component_type, name: customer_name, label: invoice_line_name }, expected },
          { component: { component_type, customer_name, invoice_line_name }, expected },
          { component: { component_type, name, metadata: { customer_name, invoice_line_name } }, expected },
        )
      }
    }
  }
  await checkFeeRows(rows)
})

async function checkFeeRows(rows: Array<{ component: Record<string, unknown>; expected: boolean }>) {
  const db = new PGlite()
  try {
    await db.exec(feeDefinition())
    const { rows: dbRows } = await db.query<{ fee: boolean }>(
      'select public.gridex_is_invoice_fee_component_v1(value) fee from jsonb_array_elements($1::jsonb) with ordinality order by ordinality',
      [JSON.stringify(rows.map(row => row.component))],
    )
    expect(dbRows).toHaveLength(rows.length)
    const errors = rows.filter(({ component, expected }, i) => {
      const refused = invoiceFeeRefused({ invoiceFeeSek: 0, components: [{ ...component, amount: 19 }] })
      const locked = lockedLinesHaveInvoiceFee([{
        amount_ex_vat: 19, line_type: component.component_type, description: component.name,
        metadata: component.metadata ?? { customer_name: component.customer_name, invoice_line_name: component.invoice_line_name ?? component.label },
      }])
      return refused !== expected || locked !== expected || isInvoiceFeeComponent(component) !== expected || dbRows[i].fee !== expected
    })
    expect(errors.slice(0, 10)).toEqual([])
  } finally { await db.close() }
}

it('avgränsar det som ingår vid första fakturan och prövar nästa avgift för sig', async () => {
  const included = [
    'Månadsavgift inklusive utskick av elektronisk faktura',
    'Månadsavgift inklusive utskick av efaktura',
    'Månadsavgift inklusive avgift för elektronisk faktura',
    'Månadsavgift inklusive avgift för kopia på faktura',
    'Månadsavgift utan avgift för betalning med faktura',
    'Månadsavgift inkl. pappersfaktura',
    'Månadsavgift inklusive elektronisk faktura',
  ]
  const next: Array<[string, boolean]> = [
    ['Tillägg för pappersfaktura', true], ['Pappersfakturaavgift', true], ['Avgift per faktura', true],
    ['Tillägg för efaktura', true], ['Administrationsavgift för faktura', true], ['Fakturaavgift ingår inte', true], ['Pappersavgift inkl. moms', true],
    ['Fakturaavgift ingår', false], ['Avgift per faktura ingår', false], ['Pappersfaktura 0 kr', false],
    ['Avgift för flytt på nästa faktura', false],
  ]
  const rows: Array<{ component: Record<string, unknown>; expected: boolean }> = []
  for (const component_type of ['addon', 'fixed_monthly_fee']) {
    for (const customer_name of included) {
      const split = customer_name.lastIndexOf(' ')
      const name = customer_name.slice(0, split)
      const label = customer_name.slice(split + 1)
      rows.push(
        { component: { component_type, name, label }, expected: false },
        { component: { component_type, name, customer_name: label, invoice_line_name: label }, expected: false },
      )
      for (const [invoice_line_name, expected] of next) {
        rows.push(
          { component: { component_type, customer_name, invoice_line_name }, expected },
          { component: { component_type, name: invoice_line_name, metadata: { customer_name, invoice_line_name } }, expected },
          { component: { component_type, name, customer_name: label, invoice_line_name }, expected },
          { component: { component_type, customer_name: invoice_line_name, invoice_line_name: customer_name }, expected },
        )
      }
    }
  }
  await checkFeeRows(rows)
})

it('låter inte ett undantag för en annan avgift dölja en fakturaavgift', async () => {
  const unrelated = [
    'Månadsavgift utan avgift för flytt', 'Månadsavgift inklusive avgift för avläsning',
    'Månadsavgift utan tillägg för el', 'Månadsavgift inkl. kostnad för mätning',
    'Månadsavgift utan avgift för utskick', 'Månadsavgift inklusive kostnad för papper',
  ]
  const next: Array<[string, boolean]> = [
    ['Fakturaavgift', true], ['Tillägg för pappersfaktura', true], ['Avgift per faktura', true],
    ['Avgift för kopia på faktura', true], ['Utskick av elektronisk faktura', true], ['Faktura Avgift', true],
    ['Pappersfaktura ingår inte', true], ['Fakturaavgift ingår', false], ['Avgift per faktura 0 kr', false],
    ['Avgift för flytt på nästa faktura', false],
  ]
  const rows: Array<{ component: Record<string, unknown>; expected: boolean }> = []
  for (const component_type of ['addon', 'fixed_monthly_fee']) {
    for (const customer_name of unrelated) {
      rows.push({ component: { component_type, customer_name }, expected: false })
      for (const [invoice_line_name, expected] of next) {
        rows.push(
          { component: { component_type, customer_name, invoice_line_name }, expected },
          { component: { component_type, name: [customer_name, invoice_line_name].join(' + ') }, expected },
          { component: { component_type, name: [customer_name, invoice_line_name].join('; ') }, expected },
          { component: { component_type, name: invoice_line_name, metadata: { customer_name, invoice_line_name } }, expected },
          { component: { component_type, name: customer_name, customer_name: 'Pappersavgift ingår', invoice_line_name }, expected },
        )
        const words = invoice_line_name.split(' ')
        for (let split = 1; split < words.length; split++) {
          const left = words.slice(0, split).join(' ')
          const right = words.slice(split).join(' ')
          rows.push({ component: { component_type, name: customer_name, customer_name: left, invoice_line_name: right }, expected })
        }
      }
    }
  }
  await checkFeeRows(rows)
})

it('bedömer uttryckliga namn för sig även när en annan avgift eller en kommentar nämner påminnelser', async () => {
  const other = [
    'Månadsavgift inklusive påminnelser', 'Påminnelseavgift', 'Avgift för kravbrev',
    'Inkassoavgift', 'Dröjsmålsränta', 'Late payment fee',
  ]
  const invoices: Array<[string, boolean]> = [
    ['Fakturaavgift', true], ['Pappersavgift', true], ['Avgift per faktura', true],
    ['Tillägg för pappersfaktura', true], ['Fakturaavgift ingår inte', true],
    ['Fakturaavgift ingår', false], ['Pappersfaktura 0 kr', false], ['Månadsavgift utan fakturaavgift', false],
  ]
  const rows: Array<{ component: Record<string, unknown>; expected: boolean }> = []
  for (const component_type of ['addon', 'fixed_monthly_fee']) {
    for (const comment of other) {
      rows.push({ component: { component_type, name: comment }, expected: false })
      for (const [invoice, expected] of invoices) {
        for (const [customer_name, invoice_line_name] of [[comment, invoice], [invoice, comment]]) {
          rows.push(
            { component: { component_type, customer_name, invoice_line_name }, expected },
            { component: { component_type, name: invoice_line_name, metadata: { customer_name, invoice_line_name } }, expected },
          )
          for (const delimiter of [' + ', '; ', '\n', ' \r\n ']) {
            rows.push({ component: { component_type, name: [customer_name, invoice_line_name].join(delimiter) }, expected })
          }
        }
      }
    }
    for (const name of [
      'Fakturaavgift (ej påminnelseavgift)', 'Pappersfaktura (inte inkassoavgift)', 'Tillägg för faktura utan kravavgift',
      'Fakturaavgift (ej påminnelseavgift) ingår inte', 'Fakturaavgift inklusive påminnelser',
      '(Ej påminnelseavgift) Fakturaavgift', 'Fakturaavgift (ej påminnelseavgift) inklusive moms',
    ]) rows.push({ component: { component_type, name }, expected: true })
    for (const name of [
      'Påminnelseavgift faktura', 'Påminnelseavgift (ej fakturaavgift)', 'Fakturapåminnelseavgift',
      'Avgift för påminnelse om faktura', 'Avgift för kravbrev om faktura', 'Avgift för inkasso av faktura',
      'Avgift för fakturapåminnelse', 'Fakturaavgift (ej påminnelseavgift) ingår', 'Pappersavgift (ej kravavgift) 0 kr',
      'Påminnelseavgift (ej\nfakturaavgift)', 'Påminnelseavgift, inte\nFakturaavgift', 'Avgift för faktura vid påminnelse',
    ]) rows.push({ component: { component_type, name }, expected: false })
    rows.push(
      { component: { component_type, name: 'Påminnelseavgift', customer_name: 'Avgift för', invoice_line_name: 'faktura' }, expected: true },
      { component: { component_type, name: 'Er faktura', customer_name: 'Avgift', invoice_line_name: 'Kravavgift' }, expected: true },
      { component: { component_type, customer_name: 'Avgift för påminnelse om', invoice_line_name: 'faktura' }, expected: false },
      { component: { component_type, name: 'Påminnelse', metadata: { conditions: { invoice_delivery_methods: ['paper'] } } }, expected: false },
    )
  }
  await checkFeeRows(rows)
})

it('håller ihop påminnelsen med fakturan den gäller och prövar nästa debitering för sig', async () => {
  const reminders = ['Avgift för påminnelse om', 'Avgift för kravbrev om', 'Avgift för inkasso av']
  const subjects = ['pappersfaktura', 'din pappersfaktura', 'den obetalda pappersfakturan', 'förfallna pappersfakturor', 'faktura', 'e-faktura']
  const charges = ['Pappersfaktura', 'Fakturaavgift', 'Avgift per faktura', 'Tillägg för pappersfaktura']
  const rows: Array<{ component: Record<string, unknown>; expected: boolean }> = []
  for (const component_type of ['addon', 'fixed_monthly_fee']) {
    for (const reminder of reminders) {
      for (const subject of subjects) {
        const words = [reminder, subject].join(' ').split(' ')
        for (let split = 1; split <= words.length; split++) {
          const customer_name = words.slice(0, split).join(' ')
          const invoice_line_name = words.slice(split).join(' ')
          rows.push(
            { component: { component_type, customer_name, invoice_line_name }, expected: false },
            { component: { component_type, name: invoice_line_name, metadata: { customer_name, invoice_line_name } }, expected: false },
            { component: { component_type, name: [customer_name, invoice_line_name].join('\n') }, expected: false },
          )
        }
      }
      for (const invoice_line_name of charges) {
        rows.push(
          { component: { component_type, customer_name: 'Påminnelseavgift', invoice_line_name }, expected: true },
          { component: { component_type, name: reminder, customer_name: 'pappersfakturan', invoice_line_name }, expected: true },
          { component: { component_type, name: [reminder, 'pappersfaktura +', invoice_line_name].join(' ') }, expected: true },
          { component: { component_type, name: invoice_line_name, customer_name: reminder, invoice_line_name: 'pappersfakturan' }, expected: true },
        )
      }
    }
  }
  await checkFeeRows(rows)
})

it('koden och databasen ger samma svar för 20 000 slumpade rader, även när villkoren är null i JSON', async () => {
  const db = new PGlite(); await db.exec(feeDefinition())
  let s = 7; const r = (n: number) => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) % n }
  const pick = <T,>(a: T[]) => a[r(a.length)]
  const codes = [undefined, null, '', 'monthly_fee', ' Invoice_Fee ', 'invoice_administration_fee', 'fixed_monthly_fee', 'admin_fee', 'addon', 'custom_addon', 'discount', 'monthly_discount', 'reminder_fee', 'paper_invoice', 'late_fee', 'start_fee', 'extra_1']
  const names = [undefined, null, '', 'Månadsavgift', 'MÅNADSAVGIFT inkl. fakturaavgift', 'Manadsavgift faktura', 'Månadsavgift för e-faktura', 'Månadsavgift för faktura', 'MÅNADSAVGIFT för varje pappersfaktura', 'Månadsavgift för e-faktura ingår', 'Månadsavgift, faktureras månadsvis', 'Avgift för e-faktura', 'Startavgift för ny kund faktureras en gång', 'Avgift för tilläggstjänst faktureras månadsvis', 'Brytavgift för avtal på SLUTFAKTURAN', 'Avgift för faktura på slutfakturan', 'Faktura', 'Avgift', 'Rad på fakturan', 'Pappersfaktura ingår', 'Utskick', 'Pappersfaktura', 'FAKTURERINGSAVGIFT', 'Avgift för Öl och faktura', 'AVGIFT FÖR din FAKTURA', 'Aviavgift', 'Påminnelseavgift', 'PÅMINNELSE faktura avgift', 'Kravavgift', 'Inkassoavgift', 'Dröjsmålsränta', 'Rabatt på pappersfaktura', 'Produktionsersättning', 'fakturaavgift\n', 'Faktura-avgift', 'Administrationsavgift']
  const conds = [undefined, null, {}, { invoice_delivery_methods: ['paper'] }, { invoice_delivery_methods: ['paper', 'email'] }, { invoice_delivery_methods: [] }, { invoice_delivery_methods: 'paper' }, [], 'x']
  const rows = Array.from({ length: 20000 }, () => { const o: Record<string, unknown> = {}; const set = (t: Record<string, unknown>, k: string, v: unknown) => { if (v !== undefined) t[k] = v }
    for (const k of ['component_code', 'componentType', 'component_type']) if (r(2)) set(o, k, pick(codes)); for (const k of ['name', 'customer_name', 'label', 'invoice_line_name']) if (!r(3)) set(o, k, pick(names))
    if (!r(4)) set(o, 'calculation_type', pick([null, 'discount_fixed', 'fixed_once'])); if (!r(4)) set(o, 'calculationType', pick(['discount_x', 'per_month'])); if (!r(3)) set(o, 'conditions', pick(conds))
    if (r(2)) { const m: Record<string, unknown> = {}; if (r(2)) set(m, 'component_key', pick(codes)); if (!r(3)) set(m, 'conditions', pick(conds)); if (!r(3)) set(m, 'customer_name', pick(names)); o.metadata = m }
    return o })
  const { rows: out } = await db.query<{ v: boolean }>('select public.gridex_is_invoice_fee_component_v1(value) v from jsonb_array_elements($1::jsonb) with ordinality order by ordinality', [JSON.stringify(rows)])
  const different = rows.filter((row, i) => out[i].v !== isInvoiceFeeComponent(row))
  expect(out).toHaveLength(rows.length)
  expect(out.filter(row => row.v).length).toBeGreaterThan(1000)
  expect(different.slice(0, 5)).toEqual([])
  await db.close()
}, 60_000)
