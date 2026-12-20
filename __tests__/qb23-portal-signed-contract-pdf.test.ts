// QB23 (avtalsmallar-plan avsnitt 7): the customer downloads the signed
// contract in Mina sidor. Only the signed-in customer's own contract in the
// session's company is served, as the archived bytes after the hash check,
// as an attachment with a safe filename and no caching. Another customer's or
// another company's contract is a 404 without any Storage read; a hash
// mismatch is refused. Ended contracts stay downloadable. Two companies.
import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CustomerPortalContext } from '@/lib/customer-portal/types'
import { fake } from './helpers/signedContractFakeSupabase'

const io = vi.hoisted(() => ({ context: null as unknown as CustomerPortalContext }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/customer-portal/db', () => ({ getCustomerPortalContext: async () => io.context }))
vi.mock('@/lib/supabase/service', async () => ({ supabaseService: (await import('./helpers/signedContractFakeSupabase')).fakeSupabaseClient() }))

import { GET } from '@/app/portal/avtal/[contractId]/pdf/route'
import { listPortalSignedContractDocuments } from '@/lib/customer-portal/signedContractDocument'

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyA = uuid(1), companyB = uuid(2)
const customerA = uuid(11), otherCustomerA = uuid(12), customerB = uuid(21)
const contractA = uuid(101), contractOtherCustomer = uuid(102), contractTampered = uuid(103), contractUnsigned = uuid(104), contractB = uuid(201)
const pdf = (label: string) => Buffer.from(`%PDF-1.4\n% ${label}\n%%EOF\n`, 'latin1')
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
const bytes: Record<string, Buffer> = { [contractA]: pdf('A'), [contractOtherCustomer]: pdf('A2'), [contractTampered]: pdf('T'), [contractB]: pdf('B') }

function contextFor(companyId: string, customerId: string): CustomerPortalContext {
  return {
    companyId, customerIds: [customerId], requestResponseCustomerIds: [customerId], userEmail: 'kund@example.test',
    customers: [{ id: customerId, company_id: companyId, full_name: 'Kund' } as never],
    branding: { companyId, brandName: 'Bolag', portalName: 'Mina sidor', supportEmail: null, websiteUrl: null, logoUrl: null, primaryColor: '#047857' },
  }
}

function contract(id: string, companyId: string, customerId: string, number: string, status = 'expired') {
  return {
    id, company_id: companyId, customer_id: customerId, contract_number: number, customer_number: 'K-1', contract_name: 'Fastpris', status,
    signed_at: bytes[id] ? '2026-01-02T09:00:00Z' : null, document_sha256: bytes[id] ? sha(bytes[id]) : null, signature_snapshot: {},
  }
}

function document(contractId: string, companyId: string) {
  const digest = sha(bytes[contractId])
  return {
    id: contractId.replace(/^00000000/, 'd0000000'), company_id: companyId, customer_contract_id: contractId, document_type: 'signed_contract_pdf',
    storage_bucket: 'customer-contract-documents', storage_path: `${companyId}/${contractId}/signed-contract-${digest}.pdf`, mime_type: 'application/pdf',
    document_sha256: digest, generated_at: '2026-01-02T09:00:00Z', generation_snapshot: {}, archived_at: '2026-01-02T09:00:01Z', verified_at: '2026-01-02T09:00:01Z',
  }
}

const download = (contractId: string) => GET(new Request(`https://portal.example.test/portal/avtal/${contractId}/pdf`), { params: Promise.resolve({ contractId }) })

beforeEach(() => {
  io.context = contextFor(companyA, customerA)
  const documents = [document(contractA, companyA), document(contractOtherCustomer, companyA), document(contractTampered, companyA), document(contractB, companyB)]
  fake.reset({
    customer_contracts: [
      contract(contractA, companyA, customerA, 'AVT/A 1'), contract(contractOtherCustomer, companyA, otherCustomerA, 'AVT-A2'),
      contract(contractTampered, companyA, customerA, 'AVT-A3'), contract(contractUnsigned, companyA, customerA, 'AVT-A4', 'draft'), contract(contractB, companyB, customerB, 'AVT-B1'),
    ],
    customer_contract_documents: documents,
  })
  for (const row of documents) {
    fake.objects.set(`${row.storage_bucket}/${row.storage_path}`, row.customer_contract_id === contractTampered ? pdf('ändrad') : bytes[row.customer_contract_id])
  }
})

describe('GET /portal/avtal/[contractId]/pdf', () => {
  it('serves the customer\'s own ended contract as the archived bytes, attachment, no-store', async () => {
    const response = await download(contractA)
    expect(response.status).toBe(200)
    expect(Buffer.from(await response.arrayBuffer()).equals(bytes[contractA])).toBe(true)
    expect(Object.fromEntries(response.headers)).toMatchObject({
      'content-type': 'application/pdf',
      'content-disposition': 'attachment; filename="avtal-AVT-A-1.pdf"',
      'cache-control': 'private, no-store, max-age=0',
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
      'content-length': String(bytes[contractA].length),
    })
  })

  it('another customer\'s contract in the same company is a 404 without a Storage read', async () => {
    const response = await download(contractOtherCustomer)
    expect(response.status).toBe(404)
    expect(response.headers.get('cache-control')).toBe('private, no-store, max-age=0')
    expect(fake.storageReads).toEqual([])
  })

  it('another company\'s contract is a 404 without a Storage read, also for that company\'s own customer id', async () => {
    expect((await download(contractB)).status).toBe(404)
    io.context = { ...contextFor(companyA, customerA), customerIds: [customerA, customerB] }
    expect((await download(contractB)).status).toBe(404)
    expect(fake.storageReads).toEqual([])
  })

  it('company B\'s customer gets their own contract, never company A\'s', async () => {
    io.context = contextFor(companyB, customerB)
    expect((await download(contractB)).status).toBe(200)
    expect((await download(contractA)).status).toBe(404)
  })

  it('refuses a hash mismatch and serves none of the stored bytes', async () => {
    const response = await download(contractTampered)
    expect(response.status).toBe(409)
    expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8')
    expect(await response.text()).toMatch(/Kontakta kundservice/)
  })

  it('an unsigned contract or a malformed id is a 404; a malformed id reads nothing', async () => {
    expect((await download(contractUnsigned)).status).toBe(404)
    fake.reads = []
    expect((await download('../../etc')).status).toBe(404)
    expect(fake.reads).toEqual([])
  })

  it('a portal session without a company is a 404', async () => {
    io.context = { ...contextFor(companyA, customerA), companyId: null }
    expect((await download(contractA)).status).toBe(404)
    expect(fake.storageReads).toEqual([])
  })
})

describe('listPortalSignedContractDocuments', () => {
  it('lists only the session customer\'s contracts with an archive bound to the contract hash', async () => {
    const ids = [contractA, contractOtherCustomer, contractTampered, contractUnsigned, contractB]
    const available = await listPortalSignedContractDocuments(io.context, ids)
    // contractTampered's row is bound; the byte check happens on download.
    expect([...available].sort()).toEqual([contractA, contractTampered].sort())
    for (const read of fake.reads) expect(read.query).toContain(`company_id=eq.${companyA}`)
    expect(fake.storageReads).toEqual([])
  })

  it('is empty without a company or customers', async () => {
    expect(await listPortalSignedContractDocuments({ ...io.context, companyId: null }, [contractA])).toEqual(new Set())
    expect(await listPortalSignedContractDocuments({ ...io.context, customerIds: [] }, [contractA])).toEqual(new Set())
  })
})
