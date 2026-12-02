// Tenant isolation: customer_invoice_documents.file_path/metadata.bucket are
// tenant-writable. The partner PDF endpoint downloads with the service role, so
// only objects under the API client company's own prefix may be served.
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GET } from '@/app/api/partner/v1/[[...path]]/route'
import { minimalPdf } from './helpers/minimalPdf'

type Row = Record<string, unknown>
type StorageReply = 'timeout' | 'pdf' | 'oversized' | Uint8Array<ArrayBuffer> | { status: number; code: string }
const io = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  storage: {} as Record<string, StorageReply>,
  reads: [] as URL[],
  retention: [] as Row[],
  access: vi.fn(),
  requestLog: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/integrations/apiAuth', async original => ({
  ...await original<typeof import('@/lib/integrations/apiAuth')>(),
  requireIntegrationApiAccess: io.access,
  logIntegrationApiRequest: io.requestLog,
}))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return {
    supabaseService: createClient('https://synthetic.example.test', 'synthetic-unit-key', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: invoiceTransport },
    }),
  }
})

const companyId = '10000000-0000-4000-8000-000000000001'
const invoiceId = '10000000-0000-4000-8000-000000000002'
const documentId = '10000000-0000-4000-8000-000000000003'
const customerId = '10000000-0000-4000-8000-000000000004'
const invoiceReference = 'inv_synthetic'
const pdfBytes = Uint8Array.from(minimalPdf('Synthetic invoice'))
const buckets = ['customer-documents', 'customer-contract-documents', 'contract-pdfs', 'billing-exports']

async function invoiceTransport(input: RequestInfo | URL, init?: RequestInit) {
  const url = new URL(input instanceof Request ? input.url : String(input))
  const method = init?.method ?? 'GET'
  if (url.pathname.startsWith('/storage/v1/object/') && method === 'GET') {
    io.reads.push(url)
    const bucket = url.pathname.split('/')[4]
    const reply = io.storage[bucket] ?? { status: 404, code: '404' }
    if (reply === 'timeout') throw new TypeError('Synthetic Storage transport timeout')
    if (reply === 'pdf') return new Response(pdfBytes, { headers: { 'content-type': 'application/pdf' } })
    if (reply === 'oversized') return new Response(new Uint8Array(15 * 1024 * 1024 + 1))
    if (reply instanceof Uint8Array) return new Response(reply, { headers: { 'content-type': 'application/pdf' } })
    return Response.json({ statusCode: reply.code, message: 'Synthetic private Storage diagnostic' }, { status: reply.status })
  }
  if (url.pathname === '/rest/v1/rpc/ediel_require_invoice_file_copy_available_v1' && method === 'POST') {
    io.retention.push(JSON.parse(String(init?.body)))
    return Response.json(null)
  }

  const table = url.pathname.split('/').at(-1)!
  if (method !== 'GET' || !Object.hasOwn(io.tables, table)) throw new Error(`Unexpected synthetic request: ${url.pathname}`)
  const rows = io.tables[table].filter(row => {
    for (const [column, expression] of url.searchParams) {
      if (['select', 'order', 'limit'].includes(column)) continue
      if (column === 'or') {
        const owner = /^\(customer_id\.eq\.([0-9a-f-]{36}),customer_id\.is\.null\)$/u.exec(expression)?.[1]
        if (table !== 'customer_invoice_documents' || !owner) throw new Error('Unexpected customer document filter')
        if (row.customer_id === owner || row.customer_id == null) continue
        return false
      }
      if (column === 'customer_id' && expression === 'is.null' && row.customer_id == null) continue
      if (expression.startsWith('eq.') && String(row[column]) === expression.slice(3)) continue
      if (expression.startsWith('in.(') && expression.slice(4, -1).split(',').includes(String(row[column]))) continue
      return false
    }
    return true
  })
  return Response.json(rows.slice(0, Number(url.searchParams.get('limit') ?? rows.length)))
}

function get(path = ['invoice', invoiceReference, 'pdf']) {
  return GET(new NextRequest(`https://synthetic.example.test/api/partner/v1/${path.join('/')}`), { params: Promise.resolve({ path }) })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  io.access.mockResolvedValue({ ok: true, client: { id: 'synthetic-client', company_id: companyId } })
  io.requestLog.mockResolvedValue(undefined)
  io.tables = {
    customer_invoices: [{ id: invoiceId, company_id: companyId, customer_id: customerId, invoice_reference: invoiceReference, status: 'issued' }],
    customer_invoice_documents: [{ id: documentId, company_id: companyId, customer_id: customerId, invoice_id: invoiceId,
      document_type: 'invoice_pdf', file_path: `companies/${companyId}/invoices/${invoiceId}.pdf`, metadata: {}, created_at: '2026-11-05T12:00:00.000Z' }],
  }
  io.storage = {}
  io.reads = []
  io.retention = []
})
afterEach(() => vi.restoreAllMocks())

const otherCompanyId = '10000000-0000-4000-8000-0000000000bb'
const otherInvoicePath = `companies/${otherCompanyId}/invoices/10000000-0000-4000-8000-0000000000b2.pdf`

function pointDocumentAt(filePath: string, bucket?: string) {
  io.tables.customer_invoice_documents[0].file_path = filePath
  io.tables.customer_invoice_documents[0].metadata = bucket ? { bucket } : {}
}

describe('Partner invoice PDF tenant storage scope', () => {
  it.each([
    ['a bare path into every bucket', otherInvoicePath, undefined],
    ['a bucket-prefixed path', `billing-exports/${otherInvoicePath}`, undefined],
    ['a configured bucket', otherInvoicePath, 'customer-documents'],
    ['a traversal out of the own prefix', `companies/${companyId}/../${otherCompanyId}/invoices/x.pdf`, undefined],
    ['an unscoped bucket-root object', 'shared-invoice.pdf', undefined],
    ['the other company partner upload', `partner-api/${otherCompanyId}/x.pdf`, undefined],
  ])('never downloads another tenant object via %s', async (_label, filePath, bucket) => {
    pointDocumentAt(filePath, bucket)
    for (const name of buckets) io.storage[name] = 'pdf'

    const response = await get()

    expect(response.status).toBe(404)
    const body = await response.json()
    expect(body).toMatchObject({ error: { code: 'invoice_pdf_not_available' } })
    expect(body).not.toHaveProperty('file_base64')
    expect(io.reads).toEqual([])
  })

  it.each([
    ['a bare company path', `companies/${companyId}/invoices/${invoiceId}.pdf`, undefined, 'customer-documents'],
    ['a bucket-prefixed company path', `billing-exports/companies/${companyId}/invoices/${invoiceId}.pdf`, undefined, 'billing-exports'],
    ['a configured bucket', `companies/${companyId}/customers/${customerId}/invoice.pdf`, 'contract-pdfs', 'contract-pdfs'],
  ])('serves the own company object via %s', async (_label, filePath, bucket, served) => {
    pointDocumentAt(filePath, bucket)
    io.storage[served] = 'pdf'

    const response = await get()

    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ entity_id: invoiceReference, file_base64: Buffer.from(pdfBytes).toString('base64') })
    for (const read of io.reads) expect(decodeURIComponent(read.pathname)).toContain(`/companies/${companyId}/`)
  })
})
