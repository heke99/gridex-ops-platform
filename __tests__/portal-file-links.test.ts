import { beforeEach, afterEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ sign: vi.fn(), check: vi.fn(), select: vi.fn(), proof: vi.fn(), retired: vi.fn() }))
vi.mock('@/lib/customer-portal/invoiceFileAvailability', () => ({ readRetiredInvoiceDocuments: io.retired }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.proof, storage: { from: (bucket: string) => ({
  createSignedUrl: (name: string, seconds: number) => io.sign(bucket, name, seconds),
}) } } }))
vi.mock('@/lib/supabase/tenantQuery', () => ({ tenantSelect: io.select }))
vi.mock('@/lib/ediel/retention/customerRecordClasses', () => ({ requireContractRecordsAvailable: io.check }))
import { freshPortalLink, refreshPortalFiles, externalPortalLink } from '@/lib/customer-portal/portalFileLinks'
import { publicPortalDocument } from '@/lib/customer-portal/publicDto'

const id = (n: number) => '87000000-0000-4000-8000-' + String(n).padStart(12, '0')
const scope = { companyId: id(1), customerId: id(2) }
const root = 'companies/' + id(1) + '/customers/' + id(2) + '/'
const origin = 'https://storage.example.invalid'
const row = { id: id(3), company_id: id(1), customer_id: id(2), customer_contract_id: id(4),
  status: 'active', document_type: 'complete_agreement', storage_bucket: 'customer-documents',
  file_path: root + 'agreement.pdf', public_url: origin + '/storage/v1/object/public/old' }
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', origin)
  vi.resetAllMocks()
  io.retired.mockResolvedValue(new Set())
  io.sign.mockImplementation((bucket, name) => ({
    data: { signedUrl: origin + '/storage/v1/object/sign/' + bucket + '/' + name + '?token=' + io.sign.mock.calls.length },
  }))
})
afterEach(() => vi.unstubAllEnvs())

it('förnyar länken först efter att bolag och kund kontrollerats på den valda raden', async () => {
  const query = { eq: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(),
    range: () => ({ data: [row], error: null }) }
  io.select.mockReturnValue(query)
  const fetch = async () => publicPortalDocument(scope.companyId, (await refreshPortalFiles(scope, [
    { id: row.id, source_table: 'customer_documents', public_url: row.public_url },
  ]))[0])
  const first = await fetch()
  expect(io.select).toHaveBeenCalledWith(scope.companyId, 'customer_documents', expect.any(String))
  expect(query.eq).toHaveBeenCalledWith('customer_id', scope.customerId)
  expect(io.sign).toHaveBeenCalledWith('customer-documents', row.file_path, 60)
  expect(first.secure_url).toContain('/object/sign/')
  expect((await fetch()).secure_url).not.toEqual(first.secure_url)
  expect(first).not.toHaveProperty('file_path')
  expect(publicPortalDocument(scope.companyId, row).secure_url).toBeNull()
})

it('lämnar ingen länk om gallring börjar under hämtningen eller lagringen saknar svar', async () => {
  io.check.mockResolvedValueOnce(undefined).mockRejectedValueOnce(Error('unavailable'))
  expect(await freshPortalLink(scope, row)).toBeNull()
  io.sign.mockResolvedValueOnce({ error: true })
  expect(await freshPortalLink(scope, row)).toBeNull()
  expect(externalPortalLink(row.public_url)).toBeNull()
})

it('kräver samma kund, bolag, aktiv fil och tillåten lagringsplats', async () => {
  for (const change of [{ company_id: id(7) }, { customer_id: id(8) }, { status: 'archived' },
    { storage_bucket: 'other' }, { file_path: id(6) + '/test.pdf' }, { file_path: root + '../other' },
    { file_path: root + 'unverified%2Fname' }, { file_path: null }]) {
    expect(await freshPortalLink(scope, { ...row, ...change })).toBeNull()
  }
  expect(io.sign).not.toHaveBeenCalled()
})

it('binder fakturabilagan till samma faktura i både rad och sökväg', async () => {
  const bill = { ...row, invoice_id: id(5), document_type: 'invoice_pdf', customer_contract_id: null,
    file_path: root + 'invoices/' + id(5) + '/invoice.pdf' }
  expect(await freshPortalLink(scope, bill, id(6))).toBeNull()
  expect(await freshPortalLink(scope, { ...bill, invoice_id: id(6) }, id(6))).toBeNull()
  expect(await freshPortalLink(scope, bill, id(5))).toContain('/object/sign/')
  expect(io.sign).toHaveBeenCalledTimes(1)
})

it('äldre fakturasökvägar behöver ett kvitto för just denna fil', async () => {
  const bill = { ...row, invoice_id: id(5), document_type: 'invoice_pdf', customer_contract_id: null,
    file_path: root + 'older.pdf' }
  const proof = { targetId: bill.id, bucket: bill.storage_bucket, path: bill.file_path,
    retentionClass: 'customer_invoice_document_pdf_bytes' }
  io.proof.mockResolvedValueOnce({ data: { ...proof, targetId: id(7) } }).mockResolvedValueOnce({ data: proof })
  expect(await freshPortalLink(scope, bill, id(5))).toBeNull()
  expect(await freshPortalLink(scope, bill, id(5))).toContain('/object/sign/')
  expect(io.proof).toHaveBeenCalledWith('gridex_read_portal_captured_invoice_pdf_v1', {
    p_company_id: scope.companyId, p_customer_id: scope.customerId, p_invoice_id: id(5),
    p_document_ids: [bill.id], p_include_invoice_pdf: false,
  })
  expect(io.sign).toHaveBeenCalledTimes(1)
})

it('prövar även det äldre avtalsfältet och stoppar motstridiga kopplingar', async () => {
  const legacy = { ...row, customer_contract_id: null, contract_id: id(4) }
  expect(await freshPortalLink(scope, legacy)).toContain('/object/sign/')
  expect(io.check).toHaveBeenCalledWith({ companyId: scope.companyId, contractId: id(4) })
  expect(await freshPortalLink(scope, { ...legacy, customer_contract_id: id(7) })).toBeNull()
  expect(io.sign).toHaveBeenCalledTimes(1)
})

it('lämnar inte ut en extern länk för en stängd, gallrad eller saknad handling', async () => {
  const partner = { ...row, file_path: null, public_url: 'https://partner.invalid/file' }
  expect(await freshPortalLink(scope, { ...partner, status: 'archived' })).toBeNull()
  io.check.mockRejectedValueOnce(Error('retired'))
  expect(await freshPortalLink(scope, partner)).toBeNull()
  io.select.mockReturnValue({ eq: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(), range: () => ({ data: [], error: null }) })
  expect((await refreshPortalFiles(scope, [partner]))[0].portal_download_url).toBeNull()
})

it('släpper inte en fakturakopia som gallrats under signering', async () => {
  io.retired.mockResolvedValueOnce(new Set([row.id]))
  const onRetired = vi.fn()
  expect(await freshPortalLink(scope, { ...row, invoice_id: id(5), document_type: 'invoice_pdf',
    customer_contract_id: null, file_path: root + 'invoices/' + id(5) + '/invoice.pdf' }, id(5), onRetired)).toBeNull()
  expect(io.sign).toHaveBeenCalledTimes(1)
  // Anroparen får veta det och lämnar inte heller ut en extern kopia.
  expect(onRetired).toHaveBeenCalledTimes(1)
})
