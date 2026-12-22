import { createHash } from 'node:crypto'
import { beforeEach, expect, it, vi } from 'vitest'
import { GET } from '@/app/admin/billing/group-invoice-files/[id]/route'
// GDPR art. 18: no restriction in this billing test (proven in gdpr-invoice-export-*).
// Skyddad kund prövas i ediel-r443-protected-billing-partner.test.ts.
vi.mock('@/lib/customers/protectedIdentity', async original => ({ ...await original<typeof import('@/lib/customers/protectedIdentity')>(),
  protectedExportAccess: async () => 'none', customerFileAccess: async () => 'none', requireCustomerFileAccess: async () => undefined, logProtectedExportHandover: async () => undefined }))
vi.mock('@/lib/gdpr/invoiceExportRestriction', async () => (await import('./helpers/invoiceExportRestrictionStub')).noInvoiceExportRestrictions())

const companyId = '847e0105-0000-4000-8000-000000000001'
const actorId = '847e0105-0000-4000-8000-000000000002'
const fileId = '847e0105-0000-4000-8000-000000000003'

const backend = vi.hoisted(() => ({
  fetch: vi.fn<typeof fetch>(),
  guard: vi.fn(),
  scope: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/guards', () => ({ requireAdminPageKeyAccess: backend.guard }))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminSelectedCompanyReadScope: backend.scope }))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return {
    supabaseService: createClient('http://127.0.0.1:1', 'synthetic-test-key', {
      auth: { autoRefreshToken: false, persistSession: false },
      global: { fetch: backend.fetch },
    }),
  }
})

const download = (id = fileId) => GET(new Request(`http://localhost/admin/billing/group-invoice-files/${id}`), {
  params: Promise.resolve({ id }),
})

const sqlError = (code: string, message: string, status = 400) => Response.json({
  code, message, details: 'synthetic private details', hint: null,
}, { status })

beforeEach(() => {
  backend.fetch.mockReset()
  backend.guard.mockReset().mockResolvedValue({ userId: actorId, permissions: ['billing_underlay.export'] })
  backend.scope.mockReset().mockResolvedValue({ companyId })
})

it.each(['invoice_group_file_receipt_invalid', 'invoice_group_file_source_invalid'])(
  'distinguishes native %s from temporary unavailability', async message => {
    backend.fetch.mockResolvedValueOnce(sqlError('23514', message))

    const response = await download()

    expect(response.status).toBe(409)
    expect(await response.text()).toBe('Fakturafilens kontrollsumma kunde inte verifieras.')
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('content-disposition')).toBeNull()
    expect(backend.fetch).toHaveBeenCalledTimes(1)
    const [url, request] = backend.fetch.mock.calls[0]
    expect(String(url)).toBe('http://127.0.0.1:1/rest/v1/rpc/gridex_read_consolidated_invoice_neutral_file_v1')
    expect(JSON.parse(String(request?.body))).toEqual({
      p_company_id: companyId,
      p_file_id: fileId,
      p_actor_user_id: actorId,
    })
  },
)

it.each([
  ['23514', 'finance_copy_retention_tombstoned', 400, 410],
  ['42501', 'invoice_group_file_forbidden', 403, 403],
  ['57014', 'invoice_group_file_receipt_invalid', 500, 503],
  ['23514', 'unrelated_constraint_does_not_identify_a_bad_archive', 400, 503],
  ['PGRST000', 'synthetic database connection failure', 503, 503],
] as const)('withholds attachment for %s %s', async (code, message, status, expected) => {
  backend.fetch.mockResolvedValueOnce(sqlError(code, message, status))

  const response = await download()

  expect(response.status).toBe(expected)
  expect(response.headers.get('cache-control')).toBe('no-store')
  expect(response.headers.get('content-disposition')).toBeNull()
  const text = await response.text()
  expect(text).not.toContain('synthetic private details')
  expect(text).not.toContain(message)
})

it('returns no attachment for an authorised but absent archive', async () => {
  backend.fetch.mockResolvedValueOnce(Response.json(null))
  const response = await download()
  expect(response.status).toBe(404)
  expect(response.headers.get('content-disposition')).toBeNull()
})

it('keeps the selected-company and permission gates ahead of the archive read', async () => {
  backend.guard.mockResolvedValueOnce({ userId: actorId, permissions: [] })
  expect((await download()).status).toBe(403)
  expect(backend.scope).not.toHaveBeenCalled()
  backend.scope.mockResolvedValueOnce({ companyId: null })
  expect((await download()).status).toBe(403)
  expect((await download('not-a-file-id')).status).toBe(404)
  expect(backend.fetch).not.toHaveBeenCalled()
})

it.each([
  ['gridex_customer_group_invoice_v1', 'samlingsfaktura'],
  ['gridex_customer_price_series_invoice_test_v1', 'fakturaunderlag-prisperioder-test'],
])('returns the original bytes of a qualifying %s archive', async (format, prefix) => {
  const bytes = Buffer.from(JSON.stringify({ format, environment: 'test', invoiceNumber: 'TESTSITE-500001' }))
  backend.fetch.mockResolvedValueOnce(Response.json({
    fileId,
    // The read returns the consolidated invoice id; the GDPR art. 18 check holds by it.
    invoiceId: '847e0105-0000-4000-8000-000000000009',
    sha256: createHash('sha256').update(bytes).digest('hex'),
    bodyBase64: bytes.toString('base64'),
  }))

  const response = await download()

  expect(response.status).toBe(200)
  expect(response.headers.get('cache-control')).toBe('no-store')
  expect(response.headers.get('content-disposition')).toBe(`attachment; filename="${prefix}-${fileId}.json"`)
  expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes)
})
