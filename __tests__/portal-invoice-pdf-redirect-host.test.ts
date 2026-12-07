import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))

import { portalInvoicePdfSource } from '@/lib/customer-portal/portalInvoicePdf'
import type { CustomerInvoiceDocumentRow, CustomerInvoiceRow } from '@/lib/customer-portal/types'

const company = '00000000-0000-4000-8000-000000000001'
const invoiceId = '00000000-0000-4000-8000-000000000004'
const storagePath = `companies/${company}/invoices/${invoiceId}.pdf`

function invoice(overrides: Record<string, unknown> = {}) {
  return { id: invoiceId, pdf_url: null, pdf_path: null, metadata: {}, ...overrides } as unknown as CustomerInvoiceRow
}
function doc(overrides: Record<string, unknown> = {}) {
  return { id: '00000000-0000-4000-8000-000000000005', public_url: null, file_path: null, ...overrides } as unknown as CustomerInvoiceDocumentRow
}

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.test')
  vi.stubEnv('PORTAL_INVOICE_PDF_ALLOWED_HOSTS', 'files.partner.test, *.cdn.partner.test')
})
afterEach(() => vi.unstubAllEnvs())

describe('portalInvoicePdfSource redirect host control', () => {
  it('denies an external host (invoice and document URL)', () => {
    expect(portalInvoicePdfSource(company, invoice({ pdf_url: 'https://evil.test/a.pdf' }), [])).toBeNull()
    expect(portalInvoicePdfSource(company, invoice(), [doc({ public_url: 'https://evil.test/a.pdf' })])).toBeNull()
  })
  it('denies http even on a trusted host', () => {
    expect(portalInvoicePdfSource(company, invoice({ pdf_url: 'http://files.partner.test/a.pdf' }), [])).toBeNull()
  })
  it('denies lookalike hosts and credentials', () => {
    for (const url of ['https://files.partner.test.evil.test/a.pdf', 'https://files.partner.test@evil.test/a.pdf',
      'https://user:pw@files.partner.test/a.pdf', 'https://cdn.partner.test/a.pdf']) {
      expect(portalInvoicePdfSource(company, invoice({ pdf_url: url }), [])).toBeNull()
    }
  })
  it('allows configured partner hosts, wildcard subdomains and the Supabase host', () => {
    for (const url of ['https://files.partner.test/a.pdf', 'https://x.cdn.partner.test/a.pdf', 'https://project.supabase.test/storage/v1/object/public/a.pdf']) {
      expect(portalInvoicePdfSource(company, invoice({ pdf_url: url }), [])).toEqual({ kind: 'partner', url })
    }
  })
  it('falls back to the private storage copy when the URL host is denied', () => {
    expect(portalInvoicePdfSource(company, invoice({ pdf_url: 'https://evil.test/a.pdf', pdf_path: `billing-exports/${storagePath}` }), []))
      .toMatchObject({ kind: 'storage', bucket: 'billing-exports', path: storagePath })
  })
  it('denies every partner URL when nothing is configured except the Supabase host', () => {
    vi.stubEnv('PORTAL_INVOICE_PDF_ALLOWED_HOSTS', '')
    expect(portalInvoicePdfSource(company, invoice({ pdf_url: 'https://files.partner.test/a.pdf' }), [])).toBeNull()
  })
})
