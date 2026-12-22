import type { InvoiceFileRow } from '@/lib/billing/invoiceFileExport'
import { invoiceDecimal, invoiceMinorUnits } from '@/lib/pricing/exactInvoiceDecimal'

/**
 * Nordfin invoice import (XML). Follows Nordfin's "Testfile_Specification_v1" layout
 * (<Invoices><Inv><Customer/><Invoice/><InvoiceSpecification/></Inv></Invoices>) and adds the
 * electricity facts Nordfin asked us to extend it with: an <Electricity> block per invoice and
 * quantity/unit/unit price per specification row. Rendering is pure: the same stored file rows
 * always give byte-identical XML.
 */
export const NORDFIN_VAT_PERCENT = 25

/** QB21: line type of a deducted credit note row in InvoiceSpecification. */
export const NORDFIN_CREDIT_LINE_TYPE = 'CREDIT_NOTE'

/** "Avdrag kreditnota KR-000001 för faktura F-1001", the same wording as the Capway credit row. */
export function nordfinCreditRowDescription(note: { creditNumber: string; originalInvoiceNumber: string }) {
  return `Avdrag kreditnota ${note.creditNumber} för faktura ${note.originalInvoiceNumber}`
}

/** True for code points in the XML 1.0 Char production; lone surrogates, U+FFFE/U+FFFF and C0 controls are not. */
function isXml10Char(cp: number) {
  return cp === 0x9 || cp === 0xa || cp === 0xd || (cp >= 0x20 && cp <= 0xd7ff) || (cp >= 0xe000 && cp <= 0xfffd) || (cp >= 0x10000 && cp <= 0x10ffff)
}

function xml10Text(value: string) {
  let out = ''
  // for..of walks code points; an unpaired surrogate comes through as its own (forbidden) unit.
  for (const ch of value) if (isXml10Char(ch.codePointAt(0) as number)) out += ch
  return out
}

function xml(value: unknown) {
  if (value === null || value === undefined) return ''
  return xml10Text(String(value))
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function el(name: string, value: unknown, indent: string) {
  const text = xml(value)
  return text === '' ? `${indent}<${name} />` : `${indent}<${name}>${text}</${name}>`
}

function minorAmount(minor: bigint) {
  const absolute = (minor < BigInt(0) ? -minor : minor).toString().padStart(3, '0')
  return `${minor < BigInt(0) ? '-' : ''}${absolute.slice(0, -2)}.${absolute.slice(-2)}`
}

/** Stored decimal (number, or the database's decimal string) → two decimals, exact and half away from zero (OPS-1811C-08). */
function exactAmount(value: number | string) {
  return minorAmount(invoiceMinorUnits(invoiceDecimal(value)))
}

/**
 * QB21: a number written as a plain decimal, never in exponent form (1e-7 → 0.0000001), like FK-10 N6 for the
 * neutral file. A legacy replay keeps the historical String() form so already exported files stay byte-identical.
 */
function plainDecimal(value: number, legacyReplay: boolean) {
  const raw = String(value)
  return !legacyReplay && /e/i.test(raw) && Number.isFinite(value)
    ? new Intl.NumberFormat('en-US', { useGrouping: false, maximumFractionDigits: 20 }).format(value)
    : raw
}

/** Historical binary-float formatter, kept only to replay already exported files byte for byte. */
function legacyAmount(value: number) {
  return (Math.round(value * 100) / 100).toFixed(2)
}

export type NordfinRenderOptions = {
  /** Re-render of an already exported legacy file without a stored artifact. */
  legacyReplay?: boolean
}

function kwh(value: number | null | undefined) {
  return value === null || value === undefined ? null : (Math.round(value * 1000) / 1000).toFixed(3)
}

function digits(value: string | null) {
  return value ? value.replace(/\D/g, '') : null
}

function num(value: number | null | undefined, legacyReplay = false) {
  return value === null || value === undefined ? null : plainDecimal(value, legacyReplay)
}

const CONSUMPTION_BASIS = { measured: 'MEASURED', estimated: 'ESTIMATED', measured_with_estimate: 'MEASURED_WITH_ESTIMATE', reconciliation: 'RECONCILIATION' } as const

function period(start: string | null, end: string | null) {
  return start && end ? `${start}-${end}` : null
}

export function renderNordfinInvoiceXml(rows: InvoiceFileRow[], options: NordfinRenderOptions = {}) {
  const amount = options.legacyReplay ? legacyAmount : exactAmount
  const legacy = options.legacyReplay === true
  const out: string[] = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<Invoices xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema">',
  ]
  for (const row of rows) {
    const e = row.electricity
    const deliveryMethod = row.delivery_method ?? (row.email ? 'email' : 'paper')
    out.push('  <Inv>')
    out.push('    <Customer>')
    out.push(el('Customername', row.customer_name, '      '))
    out.push(el('CustomerNumber', row.customer_number, '      '))
    out.push(el('Customeradress', row.street, '      '))
    out.push(el('ZipCode', row.postal_code, '      '))
    out.push(el('City', row.city, '      '))
    out.push(el('OrganizationNumber', digits(row.identity_number), '      '))
    out.push(el('CustomerEmail', deliveryMethod === 'email' ? row.email : null, '      '))
    out.push(el('CustomerType', row.customer_type === 'business' ? 'FTG' : 'PRV', '      '))
    out.push(el('CoName', row.recipient && row.recipient !== row.customer_name ? row.recipient : null, '      '))
    out.push(el('ClientId', row.nordfin_client_id, '      '))
    out.push('    </Customer>')
    out.push('    <Invoice>')
    out.push(el('InvoiceAmount', amount(row.amount_inc_vat), '      '))
    // QB21: InvoiceAmount and the totals stay the invoice's own; RemainingAmount is what the customer is asked to
    // pay after the credit notes deducted on this invoice (the rows are listed in InvoiceSpecification).
    out.push(el('RemainingAmount', amount(row.amount_to_pay_inc_vat ?? row.amount_inc_vat), '      '))
    out.push(el('AmountExclVat', amount(row.amount_ex_vat), '      '))
    out.push(el('InvoiceVATAmount', amount(row.vat_amount), '      '))
    out.push(el('BillDate', row.invoice_date, '      '))
    out.push(el('DueDate', row.due_date, '      '))
    out.push(el('Delivery', deliveryMethod === 'email' ? 'EMAIL' : 'PRINT', '      '))
    out.push(el('InvoiceNumber', row.invoice_number, '      '))
    // Filled from the company's saved choice; empty when the company lets Nordfin make the OCR.
    out.push(el('PaymentReference', row.payment_reference ?? null, '      '))
    out.push('    </Invoice>')
    out.push('    <Electricity>')
    out.push(el('InvoiceType', e?.invoice_type === 'credit' ? 'CREDIT' : 'DEBIT', '      '))
    out.push(el('ConsumptionBasis', e ? CONSUMPTION_BASIS[e.consumption_basis] : null, '      '))
    out.push(el('PriceArea', row.price_area, '      '))
    out.push(el('Period', period(row.period_start, row.period_end), '      '))
    out.push(el('ConsumptionKwh', kwh(row.kwh), '      '))
    out.push(el('AveragePriceOrePerKwh', e?.average_price_ore_per_kwh === null || e?.average_price_ore_per_kwh === undefined ? null : e.average_price_ore_per_kwh.toFixed(2), '      '))
    if (e?.reconciliation) {
      const r = e.reconciliation
      out.push('      <Reconciliation>')
      out.push(el('Role', r.role === 'credit_preliminary' ? 'CREDIT_PRELIMINARY' : 'CHARGE_FINAL', '        '))
      out.push(el('ReconciledMonth', r.reconciled_month, '        '))
      out.push(el('PreliminaryKwh', kwh(r.preliminary_kwh), '        '))
      out.push(el('FinalKwh', kwh(r.final_kwh), '        '))
      out.push(el('DifferenceKwh', kwh(r.difference_kwh), '        '))
      out.push('      </Reconciliation>')
    }
    const facilities = e?.facilities ?? []
    out.push(el('FacilityCount', String(facilities.length), '      '))
    out.push('      <Facilities>')
    for (const f of facilities) {
      out.push('        <Facility>')
      out.push(el('FacilityId', f.facility_id, '          '))
      out.push(el('MeteringPointId', f.metering_point_id, '          '))
      out.push(el('FacilityAddress', f.site_street, '          '))
      out.push(el('FacilityZipCode', f.site_postal_code, '          '))
      out.push(el('FacilityCity', f.site_city, '          '))
      out.push(el('PriceArea', f.price_area, '          '))
      out.push(el('GridArea', f.grid_area, '          '))
      out.push(el('GridOwner', f.grid_owner, '          '))
      out.push(el('Period', period(f.period_start, f.period_end), '          '))
      out.push(el('ConsumptionKwh', kwh(f.consumption_kwh), '          '))
      out.push(el('EstimatedAnnualConsumptionKwh', kwh(f.estimated_annual_kwh), '          '))
      out.push('        </Facility>')
    }
    out.push('      </Facilities>')
    const c = e?.contract
    if (c) {
      out.push('      <Contract>')
      out.push(el('ContractName', c.name, '        '))
      out.push(el('ContractNumber', c.number, '        '))
      out.push(el('ContractType', c.type, '        '))
      out.push(el('StartDate', c.start_date, '        '))
      out.push(el('BindingMonths', num(c.binding_months, legacy), '        '))
      out.push(el('BindingEndDate', c.binding_end_date, '        '))
      out.push(el('BindingMonthsRemaining', num(c.binding_months_remaining, legacy), '        '))
      out.push(el('NoticeMonths', num(c.notice_months, legacy), '        '))
      // A notice period in days (c.notice_days) is frozen on the row but not written: an element for it is
      // added here only after Nordfin has confirmed that its import accepts one.
      out.push(el('AutoRenew', c.auto_renew === null ? null : c.auto_renew ? 'true' : 'false', '        '))
      out.push(el('FixedPriceOrePerKwh', num(c.fixed_price_ore_per_kwh, legacy), '        '))
      out.push(el('SpotMarkupOrePerKwh', num(c.spot_markup_ore_per_kwh, legacy), '        '))
      out.push(el('MonthlyFeeSek', c.monthly_fee_sek === null ? null : amount(c.monthly_fee_sek), '        '))
      out.push('      </Contract>')
    }
    out.push('    </Electricity>')
    out.push('    <InvoiceSpecification>')
    for (const line of row.lines) {
      const vatRate = line.vat_rate ?? NORDFIN_VAT_PERCENT / 100
      const vatPercent = vatRate <= 1 ? vatRate * 100 : vatRate
      // The export reproduces the issued invoice's stored gross amount. Only a
      // replay of an already exported legacy file keeps its historical fallback.
      if ((line.amount_inc_vat === null || line.amount_inc_vat === undefined) && !options.legacyReplay) {
        throw new Error('nordfin_line_amount_inc_vat_missing')
      }
      const total = line.amount_inc_vat ?? line.amount_ex_vat * (1 + vatPercent / 100)
      out.push('      <InvoiceRowsSpecification>')
      out.push(el('Period', period(row.period_start, row.period_end), '        '))
      out.push(el('Description', line.description, '        '))
      out.push(el('LineType', line.line_type ?? null, '        '))
      out.push(el('Quantity', num(line.quantity, legacy), '        '))
      out.push(el('Unit', line.unit, '        '))
      out.push(el('UnitPrice', num(line.unit_price_ex_vat, legacy), '        '))
      out.push(el('Amount', amount(line.amount_ex_vat), '        '))
      out.push(el('Vat', vatPercent.toFixed(6), '        '))
      out.push(el('Total', amount(total), '        '))
      out.push('      </InvoiceRowsSpecification>')
    }
    // QB21: one row per deducted credit note and VAT rate, negative, as the database derived and allocated it.
    for (const note of row.credit_deductions ?? []) {
      for (const credit of note.rows) {
        const vatPercent = Number(credit.vatRate) * 100
        out.push('      <InvoiceRowsSpecification>')
        out.push(el('Period', period(row.period_start, row.period_end), '        '))
        out.push(el('Description', nordfinCreditRowDescription(note), '        '))
        out.push(el('LineType', NORDFIN_CREDIT_LINE_TYPE, '        '))
        out.push(el('Quantity', null, '        '))
        out.push(el('Unit', null, '        '))
        out.push(el('UnitPrice', null, '        '))
        out.push(el('Amount', exactAmount(credit.amountExVat), '        '))
        out.push(el('Vat', vatPercent.toFixed(6), '        '))
        out.push(el('Total', minorAmount(invoiceMinorUnits(invoiceDecimal(credit.amountExVat))
          + invoiceMinorUnits(invoiceDecimal(credit.vatAmount))), '        '))
        out.push('      </InvoiceRowsSpecification>')
      }
    }
    out.push('    </InvoiceSpecification>')
    out.push('  </Inv>')
  }
  out.push('</Invoices>')
  return `${out.join('\r\n')}\r\n`
}
