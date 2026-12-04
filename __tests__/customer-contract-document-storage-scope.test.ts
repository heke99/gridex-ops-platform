// Tenant isolation: a signed-contract document row may only steer the
// service-role Storage download to its own company's objects. Rows reach
// customer_contract_documents from the tenant-writable
// customer_authorization_documents (storage_bucket/file_path) through
// gridex_finalize_admin_imported_signed_agreement_v1, so the locator is
// checked before any download, not only by the after-the-fact sha256.
import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  customers: [] as Row[],
  downloads: [] as Array<{ bucket: string; path: string }>,
  bytes: Buffer.from('%PDF-synthetic'),
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/ediel/retention/customerRecordClasses', () => ({
  requireCustomerRecordAvailable: vi.fn(async () => undefined),
  requireContractRecordsAvailable: vi.fn(async () => undefined),
}))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return {
    supabaseService: createClient('https://synthetic.example.test', 'synthetic-unit-key', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: transport },
    }),
  }
})

async function transport(input: RequestInfo | URL, init?: RequestInit) {
  const url = new URL(input instanceof Request ? input.url : String(input))
  const method = init?.method ?? 'GET'
  const object = /^\/storage\/v1\/object\/(?:authenticated\/)?([^/]+)\/(.+)$/.exec(url.pathname)
  if (object && method === 'GET') {
    io.downloads.push({ bucket: object[1], path: decodeURIComponent(object[2]) })
    return new Response(io.bytes, { headers: { 'content-type': 'application/pdf' } })
  }
  const table = url.pathname.split('/').at(-1)
  if (table === 'customer_contract_documents' && method === 'PATCH') return new Response(null, { status: 204 })
  if (table !== 'customers' || method !== 'GET') throw new Error(`Unexpected synthetic request: ${method} ${url.pathname}`)
  const rows = io.customers.filter(row => [...url.searchParams].every(([column, expression]) =>
    ['select', 'limit'].includes(column) || (expression.startsWith('eq.') && String(row[column]) === expression.slice(3))))
  return Response.json(rows.slice(0, Number(url.searchParams.get('limit') ?? rows.length)))
}

import { downloadAndVerifyCustomerContractDocument, type CustomerContractDocumentRow } from '@/lib/customer-contracts/documents'

const companyA = '40000000-0000-4000-8000-00000000000a'
const companyB = '40000000-0000-4000-8000-00000000000b'
const customerA = '40000000-0000-4000-8000-0000000000a1'
const customerB = '40000000-0000-4000-8000-0000000000b1'
const contractA = '40000000-0000-4000-8000-0000000000c1'

function document(patch: Partial<CustomerContractDocumentRow> = {}): CustomerContractDocumentRow {
  return {
    id: '40000000-0000-4000-8000-0000000000d1', company_id: companyA, customer_contract_id: contractA,
    document_type: 'signed_contract_pdf', storage_bucket: 'customer-contract-documents',
    storage_path: `${companyA}/${contractA}/signed-contract-${'a'.repeat(64)}.pdf`, mime_type: 'application/pdf',
    document_sha256: createHash('sha256').update(io.bytes).digest('hex'), generated_at: '2026-12-01T10:00:00Z',
    generation_snapshot: {}, archived_at: null, verified_at: '2026-12-01T10:00:00Z', created_at: '2026-12-01T10:00:00Z',
    ...patch,
  }
}

beforeEach(() => {
  io.downloads = []
  io.customers = [{ id: customerA, company_id: companyA }, { id: customerB, company_id: companyB }]
})

describe('signed-contract document download scope', () => {
  it.each([
    ['archived signed contract', document()],
    ['archive row without bucket (default bucket)', document({ storage_bucket: null })],
    ['imported agreement under the company prefix', document({ storage_bucket: 'customer-documents',
      storage_path: `companies/${companyA}/customers/${customerA}/complete_agreement/avtal.pdf` })],
    ['imported agreement under the legacy root of an own customer', document({ storage_bucket: 'customer-documents',
      storage_path: `${customerA}/customer/complete_agreement/1764633600000_avtal.pdf` })],
  ])('downloads the own company object (%s)', async (_kind, row) => {
    const pdf = await downloadAndVerifyCustomerContractDocument(row)
    expect(Buffer.compare(pdf, io.bytes)).toBe(0)
    expect(io.downloads).toHaveLength(1)
  })

  it.each([
    ['another company archive object', document({ storage_path: `${companyB}/${contractA}/signed-contract-${'b'.repeat(64)}.pdf` })],
    ['another company prefix in customer-documents', document({ storage_bucket: 'customer-documents',
      storage_path: `companies/${companyB}/customers/${customerB}/complete_agreement/avtal.pdf` })],
    ['legacy root of another company customer', document({ storage_bucket: 'customer-documents',
      storage_path: `${customerB}/customer/complete_agreement/avtal.pdf` })],
    ['legacy root of an unknown customer', document({ storage_bucket: 'customer-documents',
      storage_path: `40000000-0000-4000-8000-0000000000ff/customer/complete_agreement/avtal.pdf` })],
    ['foreign bucket', document({ storage_bucket: 'ediel-raw-mail', storage_path: `${companyA}/mail.eml` })],
    ['dot-dot traversal', document({ storage_path: `${companyA}/../${companyB}/x.pdf` })],
    ['encoded traversal', document({ storage_path: `${companyA}/%2e%2e/${companyB}/x.pdf` })],
    ['leading slash', document({ storage_path: `/${companyA}/${contractA}/x.pdf` })],
  ])('refuses %s before any download', async (_kind, row) => {
    await expect(downloadAndVerifyCustomerContractDocument(row)).rejects.toThrow('customer_contract_document_storage_scope_invalid')
    expect(io.downloads).toEqual([])
  })

  it('keeps the missing-path error', async () => {
    await expect(downloadAndVerifyCustomerContractDocument(document({ storage_path: null })))
      .rejects.toThrow('customer_contract_document_storage_path_missing')
    expect(io.downloads).toEqual([])
  })

  it('keeps the integrity check for an own object', async () => {
    await expect(downloadAndVerifyCustomerContractDocument(document({ document_sha256: 'f'.repeat(64) })))
      .rejects.toThrow('customer_contract_document_hash_mismatch')
  })
})
