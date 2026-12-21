import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/billing/invoiceApprovedDispatch', () => ({
  approval: () => ({}),
  assertItemStillReady: vi.fn(),
  loadItemContext: vi.fn(),
  updateLegacyProjection: vi.fn(),
}))
import { buildInvoiceFileRow, monthsRemaining, parseInvoiceFileFormat, renderInvoiceFile, type InvoiceFileRow } from '@/lib/billing/invoiceFileExport'
import { renderNordfinInvoiceXml } from '@/lib/billing/nordfinInvoiceXml'
import { isFileProvider, normalizeNordfinClientId } from '@/lib/billing/providers/registry'

function row(overrides: Partial<InvoiceFileRow> = {}): InvoiceFileRow {
  return {
    invoice_export_item_id: '11111111-1111-1111-1111-111111111111',
    invoice_number: '261000761',
    customer_number: '31882',
    customer_name: 'Test Testkund',
    customer_type: 'private',
    identity_number: '19800101-1234',
    recipient: null,
    email: 'test@live.se',
    reference: null,
    street: 'Testgatan 37',
    postal_code: '163 54',
    city: 'Spånga',
    country: 'SE',
    billing_month: '2026-10',
    period_start: '2026-10-01',
    period_end: '2026-10-31',
    price_area: 'SE3',
    kwh: 412.5,
    amount_ex_vat: 253.04,
    vat_amount: 63.26,
    amount_inc_vat: 316.3,
    currency: 'SEK',
    invoice_date: '2026-11-01',
    due_date: '2026-11-21',
    lines: [
      { description: 'Fakturaavgift', quantity: 1, unit: 'st', unit_price_ex_vat: 47.2, amount_ex_vat: 47.2, amount_inc_vat: 59 },
      { description: 'Elpris <spot> & påslag', quantity: 412.5, unit: 'kWh', unit_price_ex_vat: 0.5, amount_ex_vat: 205.84, amount_inc_vat: 257.3 },
    ],
    electricity: {
      invoice_type: 'debit',
      consumption_basis: 'measured',
      reconciliation: null,
      facility_count: 1,
      facilities: [{
        facility_id: '735999100000000001',
        metering_point_id: '735999100000000001',
        site_street: 'Testgatan 37',
        site_postal_code: '163 54',
        site_city: 'Spånga',
        price_area: 'SE3',
        grid_area: 'STH',
        grid_owner: 'Ellevio AB',
        period_start: '2026-10-01',
        period_end: '2026-10-31',
        consumption_kwh: 412.5,
        estimated_annual_kwh: 5000,
      }],
      contract: {
        name: 'Avtal Medium 24 Månad', number: 'K-100', type: 'variable', start_date: '2025-11-15', binding_months: 24,
        binding_end_date: '2027-11-15', binding_months_remaining: 12, notice_months: 1, auto_renew: true,
        fixed_price_ore_per_kwh: null, spot_markup_ore_per_kwh: 4.9, monthly_fee_sek: 39,
      },
      average_price_ore_per_kwh: 61.34,
    },
    nordfin_client_id: '48',
    ...overrides,
  }
}

describe('Nordfin invoice XML', () => {
  it('follows the Nordfin spec layout and adds electricity facts', () => {
    const out = renderNordfinInvoiceXml([row()])
    expect(out.startsWith('<?xml version="1.0" encoding="utf-8"?>\r\n<Invoices ')).toBe(true)
    for (const tag of ['<Customername>Test Testkund</Customername>', '<CustomerNumber>31882</CustomerNumber>', '<Customeradress>Testgatan 37</Customeradress>',
      '<ZipCode>163 54</ZipCode>', '<City>Spånga</City>', '<OrganizationNumber>198001011234</OrganizationNumber>', '<CustomerType>PRV</CustomerType>',
      '<CoName />', '<ClientId>48</ClientId>', '<InvoiceAmount>316.30</InvoiceAmount>', '<RemainingAmount>316.30</RemainingAmount>',
      '<AmountExclVat>253.04</AmountExclVat>', '<InvoiceVATAmount>63.26</InvoiceVATAmount>', '<BillDate>2026-11-01</BillDate>', '<DueDate>2026-11-21</DueDate>',
      '<Delivery>EMAIL</Delivery>', '<InvoiceNumber>261000761</InvoiceNumber>', '<PaymentReference />',
      '<FacilityId>735999100000000001</FacilityId>', '<GridArea>STH</GridArea>', '<GridOwner>Ellevio AB</GridOwner>', '<PriceArea>SE3</PriceArea>',
      '<InvoiceType>DEBIT</InvoiceType>', '<ConsumptionBasis>MEASURED</ConsumptionBasis>', '<FacilityCount>1</FacilityCount>', '<AveragePriceOrePerKwh>61.34</AveragePriceOrePerKwh>',
      '<ContractNumber>K-100</ContractNumber>', '<BindingEndDate>2027-11-15</BindingEndDate>', '<BindingMonthsRemaining>12</BindingMonthsRemaining>',
      '<NoticeMonths>1</NoticeMonths>', '<AutoRenew>true</AutoRenew>', '<SpotMarkupOrePerKwh>4.9</SpotMarkupOrePerKwh>', '<MonthlyFeeSek>39.00</MonthlyFeeSek>',
      '<ConsumptionKwh>412.500</ConsumptionKwh>', '<EstimatedAnnualConsumptionKwh>5000.000</EstimatedAnnualConsumptionKwh>',
      '<Period>2026-10-01-2026-10-31</Period>', '<Amount>47.20</Amount>', '<Vat>25.000000</Vat>', '<Total>59.00</Total>', '<Quantity>412.5</Quantity>', '<Unit>kWh</Unit>']) {
      expect(out).toContain(tag)
    }
    expect(out.match(/<Inv>/g)).toHaveLength(1)
    expect(out.match(/<InvoiceRowsSpecification>/g)).toHaveLength(2)
  })

  it('escapes customer-entered text and uses PRINT without e-mail', () => {
    const out = renderNordfinInvoiceXml([row({ email: null, customer_name: 'A & B <AB>', customer_type: 'business', identity_number: '556677-8899' })])
    expect(out).toContain('<Customername>A &amp; B &lt;AB&gt;</Customername>')
    expect(out).toContain('<Description>Elpris &lt;spot&gt; &amp; påslag</Description>')
    expect(out).toContain('<Delivery>PRINT</Delivery>')
    expect(out).toContain('<CustomerType>FTG</CustomerType>')
    expect(out).toContain('<OrganizationNumber>5566778899</OrganizationNumber>')
  })

  it('keeps an explicit paper choice even when the row also carries an email', () => {
    const out = renderNordfinInvoiceXml([row({ delivery_method: 'paper', email: 'retained@example.invalid' })])
    expect(out).toContain('<Delivery>PRINT</Delivery>')
    expect(out).toContain('<CustomerEmail />')
    expect(out).not.toContain('retained@example.invalid')
  })

  it('renders a Nordfin file as XML by default and is deterministic', () => {
    expect(parseInvoiceFileFormat(null, 'nordfin')).toBe('nordfin_xml')
    expect(parseInvoiceFileFormat(null, 'file_export')).toBe('csv')
    expect(parseInvoiceFileFormat('xlsx', 'nordfin')).toBe('xlsx')
    const file = { id: 'abcdef12-0000-0000-0000-000000000000', billing_month: '2026-10', rows: [row()], rows_sha256: 'x', created_at: '2026-11-01T00:00:00Z' }
    const a = renderInvoiceFile(file, 'nordfin_xml')
    expect(a.fileName).toBe('nordfin-fakturor-2026-10-abcdef12.xml')
    expect(a.contentType).toContain('application/xml')
    expect(renderInvoiceFile(file, 'nordfin_xml').body).toBe(a.body)
  })

  it('builds electricity, binding and reconciliation facts from stored sources', () => {
    const built = buildInvoiceFileRow({
      item: { id: '11111111-1111-1111-1111-111111111111', total_kwh: 100, amount_ex_vat: 80, vat_amount: 20, amount_inc_vat: 100, period_start: '2026-10-01', period_end: '2026-10-31' },
      invoice: { invoice_number: 'F1', price_area_code: 'SE4' },
      customer: { name: 'Kund', customer_type: 'private' },
      underlay: { source_system: 'consumption_estimate_reconciliation', settlement_type: 'invoice', payload: { reconciliation_role: 'charge_final', reconciled_month: '2026-09', preliminary_kwh: 120, final_kwh: 100, difference_kwh: -20 } },
      lines: [{ description: 'Energi', quantity: 100, unit: 'kWh', unit_price_ex_vat: 0.8, amount_ex_vat: 80, line_type: 'energy', vat_rate: 0.25, vat_amount: 20, amount_inc_vat: 100 }],
      legacyItem: null,
      billingMonth: '2026-10',
      now: new Date('2026-11-01T10:00:00Z'),
      site: { facility_id: 'FAC1', street: 'Väg 1', postal_code: '111 11', city: 'Malmö', annual_consumption_kwh: 3000 },
      meteringPoint: { metering_point_id: 'MP1', grid_area_code: 'MAL', grid_owner_name: 'E.ON', estimated_annual_consumption_kwh: 4200 },
      contract: { contract_name: 'Fast 24', contract_number: 'K1', actual_start_date: '2025-06-15', binding_months: 24, notice_months: 1, auto_renew_enabled: false, fixed_price_ore_per_kwh: 89.5, monthly_fee_sek: 29 },
      nordfinClientId: '48',
    })
    const e = built.electricity!
    expect(e.invoice_type).toBe('debit')
    expect(e.consumption_basis).toBe('reconciliation')
    expect(e.reconciliation).toEqual({ role: 'charge_final', reconciled_month: '2026-09', preliminary_kwh: 120, final_kwh: 100, difference_kwh: -20 })
    expect(e.facility_count).toBe(1)
    expect(e.facilities[0]).toMatchObject({ facility_id: 'FAC1', metering_point_id: 'MP1', grid_area: 'MAL', grid_owner: 'E.ON', price_area: 'SE4', consumption_kwh: 100, estimated_annual_kwh: 4200 })
    // Binding 24 months from 2025-06-15 ends 2027-06-15; 7 whole months remain from 2026-11-01.
    expect(e.contract).toMatchObject({ name: 'Fast 24', binding_end_date: '2027-06-15', binding_months_remaining: 7, auto_renew: false, fixed_price_ore_per_kwh: 89.5 })
    expect(e.average_price_ore_per_kwh).toBe(80)
    expect(built.lines[0]).toMatchObject({ line_type: 'energy', vat_rate: 0.25, vat_amount: 20, amount_inc_vat: 100 })
    expect(built.nordfin_client_id).toBe('48')
    const out = renderNordfinInvoiceXml([built])
    expect(out).toContain('<Role>CHARGE_FINAL</Role>')
    expect(out).toContain('<DifferenceKwh>-20.000</DifferenceKwh>')
    expect(out).toContain('<ConsumptionBasis>RECONCILIATION</ConsumptionBasis>')
    expect(out).toContain('<LineType>energy</LineType>')
    expect(out).toContain('<Total>100.00</Total>')
  })

  it('keeps a notice period in days in the stored row but writes no element Nordfin has not confirmed', () => {
    const build = (notice: Record<string, unknown>) => buildInvoiceFileRow({
      item: { id: '11111111-1111-1111-1111-111111111111', total_kwh: 100, amount_ex_vat: 80, vat_amount: 20, amount_inc_vat: 100 },
      invoice: { invoice_number: 'F1', price_area_code: 'SE4' }, customer: { name: 'Kund', customer_type: 'private' }, underlay: {},
      lines: [{ description: 'Energi', quantity: 100, unit: 'kWh', unit_price_ex_vat: 0.8, amount_ex_vat: 80, line_type: 'energy', vat_rate: 0.25, vat_amount: 20, amount_inc_vat: 100 }],
      legacyItem: null, billingMonth: '2026-10', now: new Date('2026-11-01T10:00:00Z'),
      contract: { contract_name: 'Rörligt', contract_number: 'K1', actual_start_date: '2025-06-15', auto_renew_enabled: false, ...notice },
      nordfinClientId: '48',
    })
    const days = build({ notice_months: null, notice_days: 30 })
    expect(days.electricity!.contract).toMatchObject({ notice_months: null, notice_days: 30 })
    // Byte for byte the file of a contract without a stated notice period, as before days existed.
    const none = build({ notice_months: null })
    expect(renderNordfinInvoiceXml([days])).toBe(renderNordfinInvoiceXml([none]))
    expect(renderNordfinInvoiceXml([days])).toMatch(/<NoticeMonths \/>\s*<AutoRenew>/)
    const months = build({ notice_months: 1, notice_days: null })
    expect(months.electricity!.contract).not.toHaveProperty('notice_days')
    expect(renderNordfinInvoiceXml([months])).toMatch(/<NoticeMonths>1<\/NoticeMonths>\s*<AutoRenew>/)
  })

  it('marks credit of a preliminary charge as a credit invoice and ends binding at zero', () => {
    const built = buildInvoiceFileRow({
      item: { id: '22222222-2222-2222-2222-222222222222', total_kwh: -120, amount_ex_vat: -96, vat_amount: -24, amount_inc_vat: -120 },
      invoice: { price_area_code: 'SE3' },
      customer: { name: 'Kund' },
      underlay: { source_system: 'consumption_estimate_reconciliation', settlement_type: 'credit_invoice', energy_direction: 'consumption_correction', payload: { reconciliation_role: 'credit_preliminary', reconciled_month: '2026-09' } },
      lines: [],
      legacyItem: null,
      billingMonth: '2026-10',
      now: new Date('2026-11-01T10:00:00Z'),
      contract: { contract_name: 'Gammalt', starts_at: '2023-01-01T00:00:00Z', binding_months: 12 },
    })
    expect(built.electricity!.invoice_type).toBe('credit')
    expect(built.electricity!.contract!.binding_months_remaining).toBe(0)
    expect(renderNordfinInvoiceXml([built])).toContain('<InvoiceType>CREDIT</InvoiceType>')
    expect(monthsRemaining('2026-11-01', '2026-12-31')).toBe(1)
    expect(monthsRemaining('2026-11-15', '2026-12-14')).toBe(0)
  })

  it('treats Nordfin as a file provider and validates the client id', () => {
    expect(isFileProvider('nordfin')).toBe(true)
    expect(isFileProvider('capway_aptic')).toBe(false)
    expect(normalizeNordfinClientId(' 48 ')).toBe('48')
    expect(normalizeNordfinClientId('48;DROP')).toBeNull()
    expect(normalizeNordfinClientId('')).toBeNull()
  })
})

function numberedFileRow(provider: 'file_export' | 'nordfin', invoiceNumber: string | null) {
  return buildInvoiceFileRow({
    item: { id: '11111111-1111-4111-8111-111111111111', total_kwh: 100 },
    invoice: { invoice_number: invoiceNumber, invoice_reference: 'BILLING-2026-10-11111111' },
    customer: { name: 'Syntetisk kund' },
    underlay: {},
    lines: [],
    legacyItem: null,
    provider,
    billingMonth: '2026-10',
    now: new Date('2026-11-01T12:00:00Z'),
  })
}

it.each([null, ' \t ', ' 2026-00042 ', '2026-\r00042'])('refuses a fresh Nordfin row without an exact stored number (%s)', invoiceNumber => {
  expect(() => numberedFileRow('nordfin', invoiceNumber)).toThrow('Nordfinfilen kräver ett sparat fakturanummer')
})

it('keeps a saved Nordfin number in new XML and leaves the neutral reference separate', () => {
  const nordfin = numberedFileRow('nordfin', '2026-00042')
  expect(nordfin.invoice_number).toBe('2026-00042')
  expect(renderNordfinInvoiceXml([nordfin])).toContain('<InvoiceNumber>2026-00042</InvoiceNumber>')
  expect(numberedFileRow('file_export', null)).toMatchObject({
    invoice_number: null, invoice_reference: 'BILLING-2026-10-11111111',
  })
})

it('renders an already saved legacy GX row as stored', () => {
  expect(renderNordfinInvoiceXml([row({ invoice_number: 'GX-202610-11111111' })]))
    .toContain('<InvoiceNumber>GX-202610-11111111</InvoiceNumber>')
})
