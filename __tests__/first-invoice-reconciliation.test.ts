// #1655 · 130. Endast den lokala PGlite-databasen, aldrig en partnerbegäran.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { NextRequest } from 'next/server'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { db, rows } from './helpers/billingUnderlayFixture'
import { readings, setupYear, stack } from './helpers/invoiceYear'
import { prepare, issueNumber } from './helpers/prepareInvoiceYear'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))

// Simulera publicering och kundens inloggning. Beloppen kommer från numrerad faktura.
// Behörighet och kunduppslag har egna prov i customer-portal-invoice-detail-api.
const portal = vi.hoisted(() => ({
  companyId: '', customerId: '', invoice: {} as Record<string, unknown>, lines: [] as Record<string, unknown>[],
}))
vi.mock('@/lib/customer-portal/db', () => ({
  getCustomerPortalContext: async () => ({ companyId: portal.companyId, customerIds: [portal.customerId] }),
  getPortalInvoiceDetail: async () => ({
    invoice: portal.invoice, lines: portal.lines, documents: [], invoiceFileAvailability: null, providerStatus: null,
  }),
}))
vi.mock('@/lib/customer-portal/portalInvoicePdf', () => ({ resolvePortalInvoicePdfSource: async () => null }))
vi.mock('@/lib/customer-portal/apiData', async original => ({
  ...await original<typeof import('@/lib/customer-portal/apiData')>(),
  getPortalInvoiceByReference: async () => portal.invoice,
}))
vi.mock('@/lib/customer-portal/externalApi', async original => ({
  ...await original<typeof import('@/lib/customer-portal/externalApi')>(),
  requireCustomerPortalApiContext: async () => ({
    ok: true, client: { company_id: portal.companyId }, identity: { customer_id: portal.customerId }, startedAt: Date.now(),
  }),
  logCustomerPortalSuccess: async () => undefined,
}))

beforeAll(setupYear, 180_000)
afterAll(async () => { await stack.stop() })

const number = 'OWN-000100009'
const due = '2027-02-28'
const amounts = { amount_ex_vat: 604.46, vat_amount: 151.12, amount_inc_vat: 755.58 }
const compact = (s: string) => s.replace(/&nbsp;|&#160;|\s/g, '').replaceAll('−', '-')

// Nordfin framställer PDF och Gridex kan bara läsa tillbaka en kopia. Kontrollera
// varje belopp direkt efter sin rubrik. En annan rad med rätt summa räcker inte.
function verifyCopy(text: string, ocr: string, estimated = false) {
  if (!/^\d+$/.test(ocr)) throw new Error('Bekräftad OCR för provfakturan saknas')
  const s = text.replace(/\s+/g, ' ').trim()
  for (const pattern of [
    /Faktura(?:nummer|nr\.?)?:? *OWN-000100009\b/i, /Elområde:? *SE3\b/i,
    /Förfallo(?:dag|datum):? *2027-02-28\b/i, /\b(?:Förbrukning|Energimängd):? *746,250* *kWh\b/i,
    /(?:Exkl\.? *moms|Summa före moms):? *604,46(?!\d)/i,
    /Moms(?: *25 *%)?:? *151,12(?!\d)/i, /Att betala:? *755,58(?!\d)/i,
    /Prov Fast 12\b/i, /Uppsägningstid:? *1 månad\b/i, /Bindningstid(?:en slutar)?:? *2027-01-01\b/i,
  ]) expect(s).toMatch(pattern)
  expect([...s.matchAll(/OCR(?:-?(?:nummer|referens))?:? *(\d+)/gi)].map(m => m[1])).toEqual([ocr])
  expect(s).not.toMatch(/fakturaavgift/i)
  if (estimated) expect(s).toMatch(/\bUppskattad förbrukning\b/i)
  else expect(s).not.toMatch(/uppskattad/i)
}

const example = 'Faktura OWN-000100009 Elområde SE3 Förfallodag 2027-02-28 Förbrukning 746,25 kWh ' +
  'Exkl. moms 604,46 kr Moms 25 % 151,12 kr Att betala 755,58 kr OCR 001234 ' +
  'Prov Fast 12 Uppsägningstid 1 månad Bindningstiden slutar 2027-01-01'

it('avvisar fel öre, moms, OCR, förfallodag, elområde, villkor och avgift i textutdraget', () => {
  verifyCopy(example, '001234')
  verifyCopy(example + ' Uppskattad förbrukning', '001234', true)
  expect(() => verifyCopy(example, '001234', true)).toThrow()
  for (const field of ['604,46', '151,12', '755,58', '001234', due, 'SE3', '1 månad', number]) {
    expect(() => verifyCopy(example.replace(field, '0'), '001234')).toThrow()
  }
  for (const invalid of ['1746,25', '1 746,25', '1\u00a0746,25', '-746,25', '- 746,25', '−746,25', '0,746,25']) {
    expect(() => verifyCopy(example.replace('746,25', invalid), '001234')).toThrow()
  }
  expect(() => verifyCopy(example + ' Fakturaavgift 49 kr', '001234')).toThrow()
})

it('följer 744 timmar genom låst pris, attest, XML, kundsida och kund-API', async () => {
  const [{ c, u }] = await rows<{ c: string; u: string }>('select c,u from cohort where i=1')
  // Komplettera enbart syntetiska avtalsfält före underlaget och attesten.
  await db.query("update customer_contracts set contract_name='Prov Fast 12', binding_months=12, notice_months=1 where company_id=$1 and customer_id=$2", [c, u])
  await readings('dec')
  await readings('late')
  await prepare(c, '2026-12')
  const entry = await issueNumber(c, '2026-12', number)
  const { loadItemContext } = await import('@/lib/billing/invoiceApprovedDispatch')
  const { readApprovedInvoiceSnapshot, snapshotPaymentDays } = await import('@/lib/billing/invoiceApprovalSnapshot')
  const { buildInvoiceFileRow } = await import('@/lib/billing/invoiceFileExport')
  const { renderNordfinInvoiceXml } = await import('@/lib/billing/nordfinInvoiceXml')
  const { item, invoice, underlay, lines } = await loadItemContext(c, entry.invoiceExportItemId)
  const snapshot = readApprovedInvoiceSnapshot(item, invoice)
  if (!snapshot) throw new Error('Attestens underlag saknas')
  expect(snapshotPaymentDays(snapshot)).toBe(30)
  const input = {
    item, invoice, underlay, lines, legacyItem: snapshot.distribution, customer: snapshot.customer,
    site: snapshot.site, meteringPoint: snapshot.metering_point, contract: snapshot.contract,
    provider: 'nordfin' as const, nordfinClientId: '48', paymentDays: snapshotPaymentDays(snapshot),
    billingMonth: '2026-12', now: new Date('2027-01-05T10:00:00Z'),
  }
  const row = buildInvoiceFileRow(input)
  expect(row).toMatchObject({ ...amounts, kwh: 746.25, invoice_number: number, price_area: 'SE3', due_date: due })
  expect(row.lines.length).toBeGreaterThan(0)
  expect(row.lines.some(l => l.line_type === 'invoice_fee' || /fakturaavgift/i.test(l.description))).toBe(false)
  const xml = renderNordfinInvoiceXml([row])
  for (const field of [
    '<InvoiceNumber>OWN-000100009</InvoiceNumber>', '<AmountExclVat>604.46</AmountExclVat>',
    '<InvoiceVATAmount>151.12</InvoiceVATAmount>', '<InvoiceAmount>755.58</InvoiceAmount>',
    '<DueDate>2027-02-28</DueDate>', '<PriceArea>SE3</PriceArea>', '<ConsumptionBasis>MEASURED</ConsumptionBasis>',
    '<ContractName>Prov Fast 12</ContractName>', '<BindingEndDate>2027-01-01</BindingEndDate>',
    '<NoticeMonths>1</NoticeMonths>',
  ]) expect(xml).toContain(field)
  expect(xml).not.toMatch(/fakturaavgift|uppskattad/i)
  // Fakturanumret och en kundreferens är inte bevis på en utfärdad OCR.
  expect(xml).toContain('<PaymentReference />')
  expect(() => buildInvoiceFileRow({ ...input, recordedDueDate: '2027-01-15' })).toThrow(/Förfallodagen/)

  portal.companyId = c
  portal.customerId = u
  portal.invoice = { ...invoice, status: 'issued', issued_at: row.invoice_date, due_date: row.due_date }
  portal.lines = (await rows<{ line: Record<string, unknown> }>(
    'select to_jsonb(l) as line from customer_invoice_lines l where company_id=$1 and invoice_id=$2 order by sort_order',
    [c, entry.customerInvoiceId],
  )).map(r => r.line)
  const page = (await import('@/app/(portal-detail)/portal/fakturor/[id]/page')).default
  const html = renderToStaticMarkup(await page({ params: Promise.resolve({ id: entry.customerInvoiceId }) }))
  const visible = compact(html.replace(/<[^>]+>/g, ' '))
  for (const value of [number, due, 'Exkl.moms604,46kr', 'Moms151,12kr', 'Totalt755,58kr', 'Attbetala755,58kr']) {
    expect(visible).toContain(value)
  }
  // Match exactly one amount per rendered unit-price row, in invoice order.
  // Totals and repeated values elsewhere cannot replace a missing row.
  const shownAmounts = Array.from(html.matchAll(/>Pris per enhet [^<]*<\/div>\s*<div\b[^>]*>([^<]*)<\/div>/g), m => compact(m[1]))
  const expectedAmounts = portal.lines.map(line => {
    expect(typeof line.amount_ex_vat).toBe('number')
    const value = Number(line.amount_ex_vat).toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    return compact(value + ' kr')
  })
  expect(shownAmounts).toEqual(expectedAmounts)
  expect(visible).not.toMatch(/fakturaavgift|uppskattad/i)
  const { GET } = await import('@/app/api/v1/customer/invoices/[id]/route')
  const id = String(invoice.invoice_reference ?? number)
  const res = await GET(new NextRequest('https://synthetic.example.test/api/v1/customer/invoices/' + id), { params: Promise.resolve({ id }) })
  expect(res.status).toBe(200)
  const { data } = await res.json()
  expect(data.invoice).toMatchObject({ ...amounts, invoice_number: number, due_date: due, total_kwh: 746.25, currency: 'SEK' })
  expect(data.lines).toHaveLength(portal.lines.length)
  expect(portal.lines.length).toBeGreaterThan(0)
  for (const [field, expected] of Object.entries(amounts)) {
    const cents = data.lines.map((l: Record<string, unknown>) => {
      expect(l[field]).not.toBeNull()
      return Math.round(Number(l[field]) * 100)
    })
    expect(cents.reduce((total: number, x: number) => total + x, 0)).toBe(Math.round(expected * 100))
  }
  expect(JSON.stringify(data.lines)).not.toMatch(/fakturaavgift|uppskattad/i)
  expect(stack.unsupported).toEqual([])

  // Separat variant av partnerunderlaget. Den verkliga prisberäkningen ovan är uppmätt.
  const { ESTIMATED_CONSUMPTION_NOTICE } = await import('@/lib/pricing/engine')
  const estimated = buildInvoiceFileRow({
    ...input, underlay: { ...underlay, source_system: 'consumption_estimate' },
    lines: [...lines, { line_type: 'estimate_notice', description: ESTIMATED_CONSUMPTION_NOTICE,
      amount_ex_vat: 0, vat_amount: 0, amount_inc_vat: 0, vat_rate: 0 }],
  })
  const estimateXml = renderNordfinInvoiceXml([estimated])
  expect(estimateXml).toContain('<ConsumptionBasis>ESTIMATED</ConsumptionBasis>')
  expect(estimateXml).toContain('<Description>Uppskattad förbrukning')
  expect(estimateXml).toContain('<InvoiceAmount>755.58</InvoiceAmount>')
}, 240_000)

it.runIf(process.env.GRIDEX_FIRST_INVOICE_PDF === '1')('kontrollerar den lokala partnerkopian och bekräftad OCR', () => {
  const pdf = process.env.GRIDEX_FIRST_INVOICE_COPY
  if (!pdf) throw new Error('Sökväg till syntetisk partnerkopia saknas')
  const bytes = readFileSync(pdf)
  expect(bytes.subarray(0, 5).toString()).toBe('%PDF-')
  const text = execFileSync('pdftotext', ['-layout', '-', '-'], { input: bytes, encoding: 'utf8', timeout: 10_000 })
  verifyCopy(text, process.env.GRIDEX_FIRST_INVOICE_OCR ?? '', process.env.GRIDEX_FIRST_INVOICE_ESTIMATED === '1')
})

it.each([[-10, 755.58], [0, 755.58], [50, 755.10]])('såld el utan medgivande till negativt spotpris, %i öre', async (price, expected) => {
  const { workedExample } = await import('@/lib/production/workedExample')
  const result = workedExample({
    kwh: '1', priceOrePerKwh: String(price), adjustmentOrePerKwh: '-2', monthlyFeeSekExVat: '0',
    feeVatPercent: '25', taxable: false, electricitySek: '755.58', invoiceHeading: null,
    mode: 'deduct', surplus: 'next_invoice', negativePrice: 'pay_negative_spot_only', spotPaymentAccepted: false,
  })
  expect(result?.summary.amountToPay).toBe(expected)
})
