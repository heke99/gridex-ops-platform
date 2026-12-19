// masterplan: owner decision B1e 2026-12-19 (Capway invoice PDF, prepared without a live call)
import { describe, expect, it, vi } from 'vitest'
import { extractCapwayInvoicePdf, fetchCapwayInvoicePdf } from '@/lib/integrations/billing/capway/invoicePdf'

const pdf = Buffer.from('%PDF-1.7\nsynthetic invoice\n%%EOF', 'latin1')
const pdfDocument = { documentType: 'InvoicePdf', originalFileName: 'Faktura 1001.pdf', loggedAt: '2026-12-19T12:00:00Z',
  fileDataBase64: pdf.toString('base64') }

describe('B1e faktura-PDF från Capway', () => {
  it('läser fakturans PDF-dokument via fakturans GET och lämnar bytes och hash', async () => {
    const client = { getInvoice: vi.fn(async () => ({ document: [{ documentType: 'Note', fileDataBase64: 'aGVq' }, pdfDocument] })) }
    const result = await fetchCapwayInvoicePdf(client, ' guid-1 ')
    expect(client.getInvoice).toHaveBeenCalledWith('guid-1')
    expect(result).toMatchObject({ fileName: 'Faktura_1001.pdf', loggedAt: '2026-12-19T12:00:00Z' })
    expect(result?.bytes.equals(pdf)).toBe(true)
    expect(result?.sha256).toMatch(/^[a-f0-9]{64}$/)
  })

  it('returnerar null när fakturan saknar PDF', () => {
    expect(extractCapwayInvoicePdf({})).toBeNull()
    expect(extractCapwayInvoicePdf({ document: [{ documentType: 'Note', fileDataBase64: 'aGVq' }] })).toBeNull()
  })

  it.each([
    ['inte en PDF', { ...pdfDocument, fileDataBase64: Buffer.from('<html>').toString('base64') }],
    ['ogiltig base64', { ...pdfDocument, fileDataBase64: '%%%' }],
  ])('stoppar när dokumentet är %s', (_case, document) => {
    expect(() => extractCapwayInvoicePdf({ document: [document] })).toThrow()
  })

  it('gissar aldrig mellan två PDF-dokument', () => {
    expect(() => extractCapwayInvoicePdf({ document: [pdfDocument, pdfDocument] })).toThrow(/flera PDF-dokument/)
  })

  it('kräver ett faktura-ID', async () => {
    await expect(fetchCapwayInvoicePdf({ getInvoice: vi.fn() }, ' ')).rejects.toThrow(/ID saknas/)
  })
})
