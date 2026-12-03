import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { projectFullCreditFromFrozenGroupInvoice } from '@/lib/billing/fullCreditProjection'
import { readConsolidatedInvoiceDocument } from '@/lib/customer-portal/consolidatedInvoiceDocument'

const port = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: port }))

const reference = {
  invoiceId: '00000000-0000-0000-0000-000000000001',
  invoiceNumber: 'IN-201',
  invoiceReference: 'invoice_reference_201',
}

function frozenGroup() {
  const january = { periodStart: '2026-01-01', periodEnd: '2026-02-01', priceArea: 'SE3' }
  const energy = {
    description: 'El', quantity: '3.2500', unit: 'kWh', unitPriceExVat: '0.006',
    exVat: '0.02', vat: '0.01', total: '0.03',
  }
  return {
    format: 'gridex_customer_group_invoice_v1', ...reference,
    issuedDate: '2026-02-02', dueDate: '2026-03-04', currency: 'SEK',
    quantityKwh: '10.0000', amountExVat: '0.0300', vatAmount: '0.02', amountIncVat: '0.05',
    sites: [
      {
        ...january, facilityReference: 'facility-1', sourceReference: 'invoice_source_' + 'A'.repeat(32),
        quantityKwh: '3.25', amountExVat: '0.01', vatAmount: '0.01', amountIncVat: '0.02',
        pricing: [energy, {
          description: 'Rabatt', quantity: null, unit: null, unitPriceExVat: null,
          exVat: '-0.01', vat: '0.00', total: '-0.01',
        }],
      },
      {
        ...january, facilityReference: 'facility-2', sourceReference: 'invoice_source_' + 'B'.repeat(32),
        quantityKwh: '6.75', amountExVat: '0.02', vatAmount: '0.01', amountIncVat: '0.03',
        pricing: [{ ...energy, quantity: '6.75' }, {
          description: 'Avgift', quantity: '1', unit: 'st', unitPriceExVat: '0.00',
          exVat: '-0.00', vat: '0.00', total: '0.00',
        }],
      },
    ],
  }
}

function freeze(document: ReturnType<typeof frozenGroup>) {
  const { invoiceId, ...body } = document
  const bytes = Buffer.from(JSON.stringify(body))
  const documentSha256 = createHash('sha256').update(bytes).digest('hex')
  return { bytes, origin: { invoiceId, invoiceNumber: reference.invoiceNumber, documentSha256 } }
}

describe('read-only full credit projection from a frozen group invoice', () => {
  it('mirrors historical row/site/header amounts exactly and retains immutable references', () => {
    const { bytes, origin } = freeze(frozenGroup())
    const originalBytes = Buffer.from(bytes)
    const credit = projectFullCreditFromFrozenGroupInvoice(origin, bytes)

    expect(credit).toMatchObject({
      original: { ...origin, invoiceReference: reference.invoiceReference, issuedDate: '2026-02-02' },
      currency: 'SEK', originalQuantityKwh: '10.0000',
      amountExVat: '-0.0300', vatAmount: '-0.02', amountIncVat: '-0.05',
      sites: [
        {
          sourceReference: 'invoice_source_' + 'A'.repeat(32),
          originalQuantityKwh: '3.25', amountIncVat: '-0.02',
          pricing: [
            { originalQuantity: '3.2500', originalUnitPriceExVat: '0.006', amountExVat: '-0.02', vatAmount: '-0.01', amountIncVat: '-0.03' },
            { description: 'Rabatt', amountExVat: '0.01', vatAmount: '0.00', amountIncVat: '0.01' },
          ],
        },
        {
          sourceReference: 'invoice_source_' + 'B'.repeat(32),
          originalQuantityKwh: '6.75', amountIncVat: '-0.03',
          pricing: [
            { originalQuantity: '6.75', amountIncVat: '-0.03' },
            { description: 'Avgift', amountExVat: '0.00', vatAmount: '0.00', amountIncVat: '0.00' },
          ],
        },
      ],
    })
    expect(bytes).toEqual(originalBytes)
    expect(projectFullCreditFromFrozenGroupInvoice(origin, bytes)).toEqual(credit)
  })

  it('retains the same frozen bytes and document fields in the authorized portal reader', async () => {
    const document = frozenGroup()
    const { bytes, origin } = freeze(document)
    port.rpc.mockResolvedValueOnce({ data: {
      kind: 'ready', bodyBase64: bytes.toString('base64'), sha256: origin.documentSha256,
    }, error: null })
    const context = { companyId: reference.invoiceId, customerIds: ['00000000-0000-0000-0000-000000000002'] }
    const result = await readConsolidatedInvoiceDocument(context, origin.invoiceId)

    expect(result.kind).toBe('ready')
    if (result.kind !== 'ready') throw new Error('portal_fixture_document_not_ready')
    expect(Buffer.from(result.bytes)).toEqual(bytes)
    expect(result.document).toEqual(JSON.parse(bytes.toString('utf8')))
  })

  it('carries a recorded VAT rate without recalculating the locked tax', () => {
    const document = frozenGroup()
    Object.assign(document.sites[0].pricing[0], { vatRate: '0.25' })
    Object.assign(document.sites[1].pricing[0], { vatRate: '0.1200' })
    const { bytes, origin } = freeze(document)
    const credit = projectFullCreditFromFrozenGroupInvoice(origin, bytes)
    expect(credit.sites[0].pricing[0]).toMatchObject({ vatRate: '0.25', vatAmount: '-0.01' })
    expect(credit.sites[0].pricing[1]).toMatchObject({ vatRate: null })
    expect(credit.sites[1].pricing[0]).toMatchObject({ vatRate: '0.1200', vatAmount: '-0.01' })
  })

  it.each(['25', '-0.1', '1.01', null])('rejects an invalid stored fractional rate %j', rate => {
    const document = frozenGroup()
    Object.assign(document.sites[0].pricing[0], { vatRate: rate })
    const { bytes, origin } = freeze(document)
    expect(() => projectFullCreditFromFrozenGroupInvoice(origin, bytes)).toThrow('full_credit_original_document_invalid')
  })

  it('rejects invalid UTF-8 even when the digest matches those bytes', () => {
    const bytes = Buffer.from([0xc3, 0x28])
    const documentSha256 = createHash('sha256').update(bytes).digest('hex')
    expect(() => projectFullCreditFromFrozenGroupInvoice({ ...reference, documentSha256 }, bytes))
      .toThrow('full_credit_original_document_invalid')
  })

  it('keeps precise historical decimals larger than Number can represent', () => {
    const document = frozenGroup()
    Object.assign(document.sites[1].pricing[0], {
      exVat: '9007199254740992.00200', vat: '0.01', total: '9007199254740992.012',
    })
    Object.assign(document.sites[1], {
      amountExVat: '9007199254740992.002', amountIncVat: '9007199254740992.012',
    })
    Object.assign(document, { amountExVat: '9007199254740992.012', amountIncVat: '9007199254740992.032' })
    const { bytes, origin } = freeze(document)
    expect(projectFullCreditFromFrozenGroupInvoice(origin, bytes)).toMatchObject({
      amountExVat: '-9007199254740992.012', amountIncVat: '-9007199254740992.032',
    })
  })

  it('rejects changed bytes and a receipt for a different invoice identity', () => {
    const { bytes, origin } = freeze(frozenGroup())
    expect(() => projectFullCreditFromFrozenGroupInvoice(origin, Buffer.concat([bytes, Buffer.from(' ')])))
      .toThrow('full_credit_original_hash_invalid')
    expect(() => projectFullCreditFromFrozenGroupInvoice({ ...origin, invoiceNumber: 'DIFFERENT' }, bytes))
      .toThrow('full_credit_original_document_invalid')
    const changedReference = freeze({ ...frozenGroup(), invoiceReference: 'different' })
    expect(() => projectFullCreditFromFrozenGroupInvoice(origin, changedReference.bytes))
      .toThrow('full_credit_original_hash_invalid')
  })

  it.each([
    ['site', (doc: ReturnType<typeof frozenGroup>) => { doc.sites[0].amountIncVat = '0.03' }],
    ['invoice', (doc: ReturnType<typeof frozenGroup>) => {
      Object.assign(doc, { amountExVat: '0.04', amountIncVat: '0.06' })
    }],
    ['row', (doc: ReturnType<typeof frozenGroup>) => {
      doc.sites[0].pricing[0].total = '0.04'
      doc.sites[0].pricing[1].total = '-0.02'
    }],
    ['quantity', (doc: ReturnType<typeof frozenGroup>) => { doc.quantityKwh = '9.9999' }],
  ])('rejects internally inconsistent %s amounts even with the corresponding hash', (_, change) => {
    const document = frozenGroup()
    change(document)
    const { bytes, origin } = freeze(document)
    expect(() => projectFullCreditFromFrozenGroupInvoice(origin, bytes))
      .toThrow('full_credit_original_amounts_inconsistent')
  })

  it.each([
    ['only one member', (doc: ReturnType<typeof frozenGroup>) => { doc.sites.pop() }],
    ['a duplicate member', (doc: ReturnType<typeof frozenGroup>) => {
      doc.sites[1].sourceReference = doc.sites[0].sourceReference
    }],
    ['another format', (doc: ReturnType<typeof frozenGroup>) => {
      doc.format = 'gridex_customer_price_series_invoice_test_v1'
    }],
    ['another currency', (doc: ReturnType<typeof frozenGroup>) => { doc.currency = 'EUR' }],
    ['a JSON number as money', (doc: ReturnType<typeof frozenGroup>) => {
      Object.assign(doc, { amountExVat: 0.03 })
    }],
  ])('rejects %s', (_, change) => {
    const document = frozenGroup()
    change(document)
    const { bytes, origin } = freeze(document)
    expect(() => projectFullCreditFromFrozenGroupInvoice(origin, bytes))
      .toThrow('full_credit_original_document_invalid')
  })
})
