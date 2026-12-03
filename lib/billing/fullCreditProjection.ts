import { createHash } from 'node:crypto'
import { canonicalUtiltsDecimal, sumUtiltsDecimals } from '@/lib/ediel/utilts/exactDecimal'
import { strictIsoDate } from '@/lib/time/stockholm'
import { decodeFrozenGroupInvoiceDocument } from './frozenGroupInvoiceDocument'

type Amounts = { amountExVat: string; vatAmount: string; amountIncVat: string }

type IssuedGroupOrigin = {
  invoiceId: string
  invoiceNumber: string
  documentSha256: string
}

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const sha256 = /^[0-9a-f]{64}$/

function sum(values: string[]) {
  return sumUtiltsDecimals(values.map(value => canonicalUtiltsDecimal(value)))
}

function assertEqual(expected: string, addends: string[]) {
  if (canonicalUtiltsDecimal(expected) !== sum(addends)) {
    throw new Error('full_credit_original_amounts_inconsistent')
  }
}

function assertAmounts(amounts: Amounts, children: Amounts[]) {
  assertEqual(amounts.amountIncVat, [amounts.amountExVat, amounts.vatAmount])
  for (const key of ['amountExVat', 'vatAmount', 'amountIncVat'] as const) {
    assertEqual(amounts[key], children.map(child => child[key]))
  }
}

function mirrored(value: string) {
  if (value.startsWith('-')) return value.slice(1)
  return canonicalUtiltsDecimal(value) === '0' ? value : `-${value}`
}

function mirroredAmounts({ amountExVat, vatAmount, amountIncVat }: Amounts): Amounts {
  return {
    amountExVat: mirrored(amountExVat),
    vatAmount: mirrored(vatAmount),
    amountIncVat: mirrored(amountIncVat),
  }
}

/**
 * Projects a whole issued group document into an unsigned calculation.
 * The origin must come from the authorized immutable-document owner; a digest
 * from an untrusted caller neither establishes issuance nor permits payment.
 */
export function projectFullCreditFromFrozenGroupInvoice(origin: IssuedGroupOrigin, frozenBytes: Uint8Array) {
  if (!uuid.test(origin.invoiceId) || !sha256.test(origin.documentSha256) ||
      createHash('sha256').update(frozenBytes).digest('hex') !== origin.documentSha256) {
    throw new Error('full_credit_original_hash_invalid')
  }

  let original
  try {
    original = decodeFrozenGroupInvoiceDocument(JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(frozenBytes),
    ))
  } catch {
    throw new Error('full_credit_original_document_invalid')
  }
  if (!original || original.currency !== 'SEK' || original.invoiceNumber !== origin.invoiceNumber) {
    throw new Error('full_credit_original_document_invalid')
  }
  strictIsoDate(original.issuedDate)
  strictIsoDate(original.dueDate)
  assertEqual(original.quantityKwh, original.sites.map(site => site.quantityKwh))
  assertAmounts(original, original.sites)

  const sites = original.sites.map(({ pricing, ...site }) => {
    strictIsoDate(site.periodStart)
    strictIsoDate(site.periodEnd)
    const originalRows = pricing.map(row => ({
      amountExVat: row.exVat, vatAmount: row.vat, amountIncVat: row.total,
    }))
    assertAmounts(site, originalRows)
    return {
      facilityReference: site.facilityReference,
      sourceReference: site.sourceReference,
      periodStart: site.periodStart,
      periodEnd: site.periodEnd,
      priceArea: site.priceArea,
      originalQuantityKwh: site.quantityKwh,
      ...mirroredAmounts(site),
      pricing: pricing.map((row, index) => {
        const amounts = originalRows[index]
        assertEqual(amounts.amountIncVat, [amounts.amountExVat, amounts.vatAmount])
        return {
          description: row.description,
          originalQuantity: row.quantity,
          originalUnit: row.unit,
          originalUnitPriceExVat: row.unitPriceExVat,
          vatRate: row.vatRate ?? null,
          ...mirroredAmounts(amounts),
        }
      }),
    }
  })

  return {
    original: {
      invoiceId: origin.invoiceId,
      invoiceNumber: original.invoiceNumber,
      invoiceReference: original.invoiceReference,
      issuedDate: original.issuedDate,
      documentSha256: origin.documentSha256,
    },
    currency: original.currency,
    originalQuantityKwh: original.quantityKwh,
    ...mirroredAmounts(original),
    sites,
  }
}
