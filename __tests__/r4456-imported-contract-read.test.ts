// 24.2b. Originalet öppnas via kundkortet även medan en arkivkopia saknas.
import { createHash } from 'node:crypto'
import { NextRequest } from 'next/server'
import { beforeEach, expect, it, vi } from 'vitest'
import { minimalPdf } from './helpers/minimalPdf'

const io = vi.hoisted(() => ({
  available: vi.fn(), download: vi.fn(), sign: vi.fn(), document: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/apiGuards', async original => ({
  ...await original<typeof import('@/lib/admin/apiGuards')>(),
  requireAdminApiAccess: async () => ({ guard: { userId: 'handlaggare', companyId: company } }),
}))
vi.mock('@/lib/tenant/entityGuards', () => ({
  assertCompanyAccessForGuard: async (id: string) => { expect(id).toBe(company) },
}))
vi.mock('@/lib/customers/protectedIdentity', () => ({ protectedCustomerAccess: async () => 'none' }))
vi.mock('@/lib/ediel/retention/customerRecordClasses', () => ({ requireContractRecordsAvailable: io.available }))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: io.document }) }) }),
    storage: { from: (bucket: string) => {
      expect(bucket).toBe('customer-documents')
      return { download: io.download, createSignedUrl: io.sign }
    } },
  },
}))

const company = '00000000-0000-4000-8000-000000000021', customer = '00000000-0000-4000-8000-000000000022'
const original = minimalPdf('Provkund')
const row = {
  id: '00000000-0000-4000-8000-000000000023', customer_contract_id: '00000000-0000-4000-8000-000000000024',
  company_id: company, customer_id: customer, storage_bucket: 'customer-documents',
  file_path: 'companies/' + company + '/customers/' + customer + '/complete_agreement/avtal.pdf',
  document_type: 'complete_agreement', file_name: 'Mitt avtal å.pdf', mime_type: 'application/pdf',
  file_size_bytes: original.length, file_checksum: createHash('sha256').update(original).digest('hex'),
}
async function request(mode = 'open') {
  const { GET } = await import('@/app/api/admin/customer-documents/[documentId]/route')
  return GET(new NextRequest('https://prov.example.invalid/api/admin/customer-documents/' + row.id + '?mode=' + mode),
    { params: Promise.resolve({ documentId: row.id }) })
}
beforeEach(() => {
  vi.resetAllMocks()
  io.available.mockResolvedValue(undefined)
  io.download.mockResolvedValue({ data: new Blob([new Uint8Array(original)]), error: null })
  io.document.mockResolvedValue({ data: row, error: null })
})

it.each([['open', 'inline'], ['download', 'attachment']])('hämtar originalet direkt i läget %s', async (mode, disposition) => {
  const response = await request(mode)
  expect(response.status).toBe(200)
  expect(response.headers.get('content-type')).toBe('application/pdf')
  expect(response.headers.get('content-disposition')).toBe(disposition + "; filename*=UTF-8''Mitt%20avtal%20%C3%A5.pdf")
  expect(response.headers.get('cache-control')).toContain('no-store')
  expect(Buffer.from(await response.arrayBuffer())).toEqual(original)
  expect(io.download).toHaveBeenCalledWith(row.file_path, {}, { cache: 'no-store' })
  expect(io.available).toHaveBeenCalledTimes(2)
  expect(io.available).toHaveBeenCalledWith({ companyId: company, contractId: row.customer_contract_id })
  expect(io.sign).not.toHaveBeenCalled()
})

it('lämnar inte ut ett original där bytes ändrats trots samma storlek', async () => {
  const changed = Buffer.from(original)
  changed[30] ^= 1
  io.download.mockResolvedValue({ data: new Blob([new Uint8Array(changed)]), error: null })
  expect((await request()).status).toBe(404)
  expect(io.sign).not.toHaveBeenCalled()
})

it('hämtar ett original på 9,9 MiB och stoppar fel storleksuppgift innan lagringen anropas', async () => {
  const bytes = new Uint8Array(Math.round(9.9 * 1024 * 1024)).fill(32)
  const split = original.lastIndexOf('startxref')
  bytes.set(original.subarray(0, split))
  bytes.set(original.subarray(split), bytes.length - (original.length - split))
  const digest = createHash('sha256').update(bytes).digest('hex')
  io.download.mockResolvedValue({ data: new Blob([bytes]), error: null })
  io.document.mockResolvedValue({ data: { ...row, file_size_bytes: bytes.length, file_checksum: digest }, error: null })
  const response = await request('download')
  expect(response.status).toBe(200)
  expect(response.headers.get('content-length')).toBe(String(bytes.length))
  expect(createHash('sha256').update(new Uint8Array(await response.arrayBuffer())).digest('hex')).toBe(digest)
  io.document.mockResolvedValue({ data: { ...row, file_size_bytes: Math.round(10.1 * 1024 * 1024) }, error: null })
  expect((await request()).status).toBe(404)
  expect(io.download).toHaveBeenCalledTimes(1)
  expect(io.sign).not.toHaveBeenCalled()
})

it('stoppar om gallring redan pågår eller påbörjas medan originalet hämtas', async () => {
  io.available.mockRejectedValueOnce(Error('customer_contract_records_retention_tombstoned'))
  expect((await request()).status).toBe(404)
  expect(io.download).not.toHaveBeenCalled()
  io.available.mockResolvedValueOnce(undefined).mockRejectedValueOnce(Error('customer_contract_records_retention_tombstoned'))
  expect((await request()).status).toBe(404)
  expect(io.download).toHaveBeenCalledTimes(1)
  expect(io.sign).not.toHaveBeenCalled()
})
