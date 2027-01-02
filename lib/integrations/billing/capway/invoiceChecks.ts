import type { ProductionOffset } from '@/lib/production/invoiceOffset'
import { productionInvoiceLines, productionPartnerLines } from '@/lib/production/invoiceSection'
import type { CapwayConnectionConfig } from './types'

export class CapwayInvoiceReview extends Error {
  constructor(readonly code: 'capway_vat_review' | 'capway_codes_review') {
    super(code === 'capway_vat_review'
      ? 'Kontrollera momssats och momsbelopp på fakturan innan den skickas.'
      : 'Kontrollera bolagets koder för fakturering hos Capway innan fakturan skickas.')
  }
}

function requiredCode(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw new CapwayInvoiceReview('capway_codes_review')
  return value.trim()
}

// A company may explicitly opt out of an optional field. Missing or blank settings are not an opt-out.
const optionalCode = (value: unknown) => value === null ? null : requiredCode(value)

export function invoiceCodes(config: CapwayConnectionConfig) {
  return {
    service: requiredCode(config.defaultService),
    channel: requiredCode(config.defaultPreferredChannel),
    product: requiredCode(config.defaultPaymentProductCode),
    payment: optionalCode(config.defaultPaymentCode),
    print: optionalCode(config.defaultPrintCode),
    form: optionalCode(config.defaultFormCode),
  }
}

function vatPercent(value: unknown): number {
  // Accept both stored fractions and percentages. Match the exact decimal string
  // before conversion so an underflow or rounded near-match never qualifies.
  const rate = typeof value === 'string' || typeof value === 'number' ? String(value).trim().replace(',', '.') : ''
  if (!/^(?:0(?:\.(?:06|12|25)?0*)?|(?:6|12|25)(?:\.0+)?)$/.test(rate) || rate.endsWith('.')) {
    throw new CapwayInvoiceReview('capway_vat_review')
  }
  return Number(rate) < 1 ? Number(rate) * 100 : Number(rate)
}

export function vatCode(value: unknown, netOre: number, vatOre: number): string {
  const percent = vatPercent(value)
  // Finalized taxable lines may share a one-öre allocation, including credits.
  const delta = BigInt(netOre) * BigInt(percent) - BigInt(vatOre) * BigInt(100)
  if (percent === 0 ? vatOre !== 0 : delta < -BigInt(100) || delta > BigInt(100)) {
    throw new CapwayInvoiceReview('capway_vat_review')
  }
  return 'SE' + percent
}

// Check the original percentages before the shared production formatter coerces strings to numbers.
export function productionRows(offset?: ProductionOffset) {
  if (!offset) return []
  for (const part of offset.section.parts) {
    for (const row of [...part.groups, ...part.fees]) {
      const percent = vatPercent(row.vatPercent)
      if (percent !== Number(row.vatPercent) || row.vatSek == null) throw new CapwayInvoiceReview('capway_vat_review')
    }
  }
  return productionPartnerLines(productionInvoiceLines(offset))
}
