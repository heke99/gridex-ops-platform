import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  contractRetention: vi.fn(), documentRetention: vi.fn(),
  upload: vi.fn(), download: vi.fn(), from: vi.fn(), insert: vi.fn(), update: vi.fn(),
  tableFilters: [] as Array<[string, string, unknown]>,
  appliedWrites: [] as Array<Record<string, unknown>>,
  existing: null as Record<string, unknown> | null,
  loseStatusWrite: false,
  winningRow: null as Record<string, unknown> | null,
  insertError: null as { code: string; message: string } | null,
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/ediel/retention/customerRecordClasses', () => ({
  requireContractRecordsAvailable: io.contractRetention,
  requireCustomerRecordAvailable: io.documentRetention,
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from: io.from,
  storage: { from: () => ({ upload: io.upload, download: io.download }) },
} }))

import { archiveSignedCustomerContractPdf, CUSTOMER_CONTRACT_DOCUMENT_BUCKET } from '@/lib/customer-contracts/documents'

const companyId = '11111111-1111-4111-8111-111111111111'
const contractId = '22222222-2222-4222-8222-222222222222'
const documentId = '33333333-3333-4333-8333-333333333333'
const bytes = Buffer.from('%PDF-1.4\nSynthetic agreement\n%%EOF')
const checksum = createHash('sha256').update(bytes).digest('hex')
const archivePath = `${companyId}/${contractId}/signed-contract-${checksum}.pdf`
const generation = { schema: 'gridex_signed_contract_document_v1', contract_id: contractId, synthetic: true }
const generatedAt = '2026-10-10T12:00:00.000Z'
const existingArchive = {
  id: documentId, company_id: companyId, customer_contract_id: contractId, document_type: 'signed_contract_pdf',
  storage_bucket: CUSTOMER_CONTRACT_DOCUMENT_BUCKET, storage_path: archivePath, document_sha256: checksum,
  mime_type: 'application/pdf', generation_snapshot: { ...generation, stored: true },
  generated_at: generatedAt, archived_at: generatedAt, verified_at: '2026-10-11T12:00:00.000Z',
}
const storageConflict = { statusCode: '409', message: 'Object already exists' }
const storageError = new Error('Stored object unavailable')
const databaseConflict = (constraint: string) => ({ code: '23505', message: `duplicate key value violates unique constraint "${constraint}"` })

function archive(documentSha256?: string) {
  return archiveSignedCustomerContractPdf({ companyId, customerContractId: contractId, pdfBuffer: bytes,
    documentSha256, generatedAt, generationSnapshot: generation })
}

function tablePort(table: string) {
  if (table !== 'customer_contract_documents') throw new Error('unexpected_table')
  let write: Record<string, unknown> | null = null
  let inserted = false
  const filters: Array<[string, unknown]> = []
  const chain = {
    select: () => chain,
    eq: (field: string, value: unknown) => { io.tableFilters.push(['eq', field, value]); filters.push([field, value]); return chain },
    is: (field: string, value: unknown) => { io.tableFilters.push(['is', field, value]); filters.push([field, value]); return chain },
    insert: (row: Record<string, unknown>) => { write = row; inserted = true; io.insert(row); return chain },
    update: (row: Record<string, unknown>) => { write = row; io.update(row); return chain },
    maybeSingle: async () => {
      if (write && io.loseStatusWrite) { io.existing = io.winningRow ?? io.existing; return { data: null, error: null } }
      if (write) {
        if (!io.existing || !filters.every(([field, value]) => io.existing?.[field] === value)) return { data: null, error: null }
        io.existing = { ...io.existing, ...write }; io.appliedWrites.push(write)
      }
      return { data: io.existing, error: null }
    },
    single: async () => {
      if (inserted && io.insertError) { io.existing = io.winningRow; return { data: null, error: io.insertError } }
      if (!inserted && write) { io.existing = { ...io.existing, ...write }; io.appliedWrites.push(write) }
      return { data: { id: documentId, ...io.existing, ...write }, error: null }
    },
  }
  return chain
}

function storageBytes(pdf = bytes) {
  return { data: new Blob([Buffer.from(pdf)]), error: null }
}

beforeEach(() => {
  io.existing = null; io.tableFilters = []; io.appliedWrites = []; io.loseStatusWrite = false; io.winningRow = null; io.insertError = null
  io.contractRetention.mockReset().mockResolvedValue(undefined)
  io.documentRetention.mockReset().mockImplementation(async () => {
    if (!io.existing?.archived_at || !io.existing?.verified_at || io.existing.storage_path !== archivePath
      || io.existing.storage_bucket !== CUSTOMER_CONTRACT_DOCUMENT_BUCKET || io.existing.mime_type !== 'application/pdf') {
      throw new Error('retention_actual_signed_pdf_archive_required')
    }
  })
  io.upload.mockReset().mockResolvedValue({ data: { path: archivePath }, error: null })
  io.download.mockReset().mockResolvedValue(storageBytes())
  io.from.mockReset().mockImplementation(tablePort)
  io.insert.mockReset(); io.update.mockReset()
})

describe('signed PDF archive verifies existing objects before acknowledging them', () => {
  it('uses the digest of the bytes for a fresh no-overwrite write', async () => {
    await expect(archive(checksum)).resolves.toMatchObject({ storage_path: archivePath, document_sha256: checksum, verified_at: generatedAt })
    expect(io.upload).toHaveBeenCalledWith(archivePath, bytes, expect.objectContaining({ upsert: false }))
    expect(io.download).not.toHaveBeenCalled()
    expect(io.insert).toHaveBeenCalledOnce()
  })

  it('rejects a caller-supplied digest unrelated to the PDF before any archive I/O', async () => {
    await expect(archive('0'.repeat(64))).rejects.toThrow('customer_contract_document_hash_mismatch')
    expect(io.from).not.toHaveBeenCalled()
    expect(io.upload).not.toHaveBeenCalled()
    expect(io.download).not.toHaveBeenCalled()
    expect(io.insert).not.toHaveBeenCalled()
  })

  it('verifies same bytes after 409 before writing the receipt', async () => {
    io.upload.mockResolvedValueOnce({ data: null, error: storageConflict })
    const receipt = await archive(checksum)
    expect(io.download).toHaveBeenCalledExactlyOnceWith(archivePath)
    expect(io.insert).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ document_sha256: checksum, storage_path: archivePath }))
    expect(io.download.mock.invocationCallOrder[0]).toBeLessThan(io.insert.mock.invocationCallOrder[0])
    expect(io.contractRetention).toHaveBeenCalledTimes(2)
    expect(Date.parse(receipt.verified_at!)).toBeGreaterThan(Date.parse(receipt.generated_at))
  })

  it.each(['different bytes', 'missing', 'unreadable'] as const)('leaves 409 without a receipt when the object has %s', async fault => {
    io.upload.mockResolvedValueOnce({ data: null, error: storageConflict })
    if (fault === 'different bytes') io.download.mockResolvedValueOnce(storageBytes(Buffer.from('different bytes')))
    if (fault === 'missing') io.download.mockResolvedValueOnce({ data: null, error: storageError })
    if (fault === 'unreadable') io.download.mockResolvedValueOnce({ data: { arrayBuffer: async () => { throw storageError } }, error: null })
    await expect(archive()).rejects.toThrow(fault === 'different bytes' ? 'customer_contract_document_hash_mismatch' : storageError.message)
    expect(io.download).toHaveBeenCalledExactlyOnceWith(archivePath)
    expect(io.insert).not.toHaveBeenCalled()
    expect(io.update).not.toHaveBeenCalled()
    expect(io.upload).toHaveBeenCalledWith(archivePath, bytes, expect.objectContaining({ upsert: false }))
  })

  it('preserves verified metadata after rereading the canonical bytes', async () => {
    io.existing = existingArchive
    await expect(archive()).resolves.toEqual(existingArchive)
    expect(io.download).toHaveBeenCalledExactlyOnceWith(archivePath)
    expect(io.documentRetention).toHaveBeenCalledTimes(2)
    expect(io.upload).not.toHaveBeenCalled()
    expect(io.update).not.toHaveBeenCalled()
  })

  it.each(['different bytes', 'missing', 'unreadable'] as const)('does not trust existing verified metadata over %s in storage', async fault => {
    io.existing = existingArchive
    if (fault === 'different bytes') io.download.mockResolvedValueOnce(storageBytes(Buffer.from('different bytes')))
    if (fault === 'missing') io.download.mockResolvedValueOnce({ data: null, error: storageError })
    if (fault === 'unreadable') io.download.mockResolvedValueOnce({ data: { arrayBuffer: async () => { throw storageError } }, error: null })
    await expect(archive()).rejects.toThrow(fault === 'different bytes' ? 'customer_contract_document_hash_mismatch' : storageError.message)
    expect(io.upload).not.toHaveBeenCalled()
    expect(io.update).not.toHaveBeenCalled()
  })

  it('sets only the absent verification timestamp on an exactly bound document after reading its bytes', async () => {
    io.existing = { ...existingArchive, verified_at: null }
    const receipt = await archive()
    expect(receipt.verified_at).toBeTruthy()
    expect(receipt.generated_at).toBe(existingArchive.generated_at)
    expect(receipt.archived_at).toBe(existingArchive.archived_at)
    expect(receipt.generation_snapshot).toEqual(existingArchive.generation_snapshot)
    expect(io.update).toHaveBeenCalledExactlyOnceWith({ verified_at: receipt.verified_at })
    expect(io.tableFilters).toContainEqual(['is', 'verified_at', null])
    expect(io.tableFilters).toContainEqual(['eq', 'storage_path', archivePath])
  })

  it('uses the contract retention gate until an existing canonical row missing archived_at is completed', async () => {
    io.existing = { ...existingArchive, archived_at: null }
    const receipt = await archive()
    expect(Date.parse(receipt.archived_at!)).toBeGreaterThan(Date.parse(receipt.generated_at))
    expect(receipt.verified_at).toBe(existingArchive.verified_at)
    expect(io.update).toHaveBeenCalledExactlyOnceWith({ archived_at: receipt.archived_at })
    expect(io.tableFilters).toContainEqual(['is', 'archived_at', null])
    expect(io.contractRetention).toHaveBeenCalledTimes(2)
    expect(io.documentRetention).toHaveBeenCalledOnce()
    expect(io.download.mock.invocationCallOrder[0]).toBeLessThan(io.update.mock.invocationCallOrder[0])
  })

  it('holds an incomplete canonical row if the contract becomes tombstoned during verification', async () => {
    io.existing = { ...existingArchive, archived_at: null }
    io.contractRetention.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('contract tombstoned during repair'))
    await expect(archive()).rejects.toThrow('contract tombstoned during repair')
    expect(io.download).toHaveBeenCalledOnce()
    expect(io.update).not.toHaveBeenCalled()
    expect(io.documentRetention).not.toHaveBeenCalled()
  })

  it.each(['other bucket', 'other path'] as const)('rejects immutable existing content bound to an %s before upload', async fault => {
    io.existing = fault === 'other bucket' ? { ...existingArchive, storage_bucket: 'customer-documents' }
      : { ...existingArchive, storage_path: `${companyId}/${contractId}/legacy-signed.pdf` }
    await expect(archive()).rejects.toThrow('customer_contract_document_binding_conflict')
    expect(io.upload).not.toHaveBeenCalled()
    expect(io.download).not.toHaveBeenCalled()
    expect(io.update).not.toHaveBeenCalled()
  })

  it('does not attach a PDF or set archival marks on a placeholder whose historic MIME is incompatible', async () => {
    io.existing = { ...existingArchive, mime_type: 'application/octet-stream', storage_path: null, archived_at: null, verified_at: null }
    await expect(archive()).rejects.toThrow('customer_contract_document_binding_conflict')
    expect(io.upload).not.toHaveBeenCalled()
    expect(io.update).not.toHaveBeenCalled()
  })

  it('preserves historical generation and existing marks when attaching canonical bytes to a null storage path', async () => {
    const original = { ...existingArchive, storage_path: null, storage_bucket: null, generated_at: '2026-10-01T10:30:00Z' }
    io.existing = original
    await expect(archive()).resolves.toEqual({ ...original, storage_path: archivePath, storage_bucket: CUSTOMER_CONTRACT_DOCUMENT_BUCKET })
    expect(io.download).toHaveBeenCalledOnce()
    expect(io.update).toHaveBeenCalledExactlyOnceWith({ storage_path: archivePath, storage_bucket: CUSTOMER_CONTRACT_DOCUMENT_BUCKET })
    expect(io.tableFilters).toContainEqual(['is', 'storage_path', null])
    expect(io.contractRetention).toHaveBeenCalledTimes(2)
    expect(io.documentRetention).toHaveBeenCalledOnce()
  })

  it('lets one null-path recovery win when two attempts read the placeholder before upload', async () => {
    io.existing = { ...existingArchive, storage_path: null, storage_bucket: null, archived_at: null, verified_at: null }
    let release!: () => void
    const bothUploads = new Promise<void>(resolve => { release = resolve })
    io.upload.mockImplementation(async () => {
      const count = io.upload.mock.calls.length
      if (count === 2) release()
      await bothUploads
      return count === 1 ? { data: { path: archivePath }, error: null } : { data: null, error: storageConflict }
    })
    const [first, second] = await Promise.all([archive(), archive()])
    expect(first).toEqual(second)
    expect(first).toMatchObject({ generation_snapshot: existingArchive.generation_snapshot, storage_path: archivePath })
    expect(first.archived_at).toBeTruthy(); expect(first.verified_at).toBeTruthy()
    expect(io.upload).toHaveBeenCalledTimes(2)
    expect(io.appliedWrites).toHaveLength(1)
    expect(io.download).toHaveBeenCalledTimes(3)
    expect(io.insert).not.toHaveBeenCalled()
  })

  it('does not acknowledge a null-path CAS winner with a different archived object', async () => {
    io.existing = { ...existingArchive, storage_path: null, storage_bucket: null }
    io.loseStatusWrite = true
    io.winningRow = { ...existingArchive, storage_path: `${companyId}/${contractId}/other.pdf` }
    await expect(archive()).rejects.toThrow('customer_contract_document_verification_changed')
    expect(io.download).toHaveBeenCalledExactlyOnceWith(archivePath)
    expect(io.appliedWrites).toHaveLength(0)
  })

  it('refuses to acknowledge a lost conditional verification write', async () => {
    io.existing = { ...existingArchive, verified_at: null }
    io.loseStatusWrite = true
    await expect(archive()).rejects.toThrow('customer_contract_document_verification_changed')
    expect(io.update).toHaveBeenCalledOnce()
    expect(io.upload).not.toHaveBeenCalled()
  })

  it('accepts a concurrent verification winner only on the already verified canonical row', async () => {
    io.existing = { ...existingArchive, verified_at: null }
    io.loseStatusWrite = true
    io.winningRow = existingArchive
    await expect(archive()).resolves.toEqual(existingArchive)
    expect(io.download).toHaveBeenCalledExactlyOnceWith(archivePath)
    expect(io.update).toHaveBeenCalledOnce()
  })

  it.each(['customer_contract_documents_customer_contract_id_document_t_key', 'customer_contract_documents_storage_uidx'])(
    'returns the observed winning archive after %s only after verifying its bytes', async constraint => {
      io.insertError = databaseConflict(constraint)
      io.winningRow = existingArchive
      await expect(archive()).resolves.toEqual(existingArchive)
      expect(io.download).toHaveBeenCalledExactlyOnceWith(archivePath)
      expect(io.update).not.toHaveBeenCalled()
      expect(io.documentRetention).toHaveBeenCalledTimes(2)
      expect(io.tableFilters).toContainEqual(['eq', 'company_id', companyId])
      expect(io.tableFilters).toContainEqual(['eq', 'customer_contract_id', contractId])
      expect(io.tableFilters).toContainEqual(['eq', 'document_type', 'signed_contract_pdf'])
      expect(io.tableFilters).toContainEqual(['eq', 'document_sha256', checksum])
    },
  )

  it.each(['wrong path', 'wrong bytes', 'unknown constraint'] as const)('rejects a concurrent receipt with %s', async fault => {
    io.insertError = databaseConflict(fault === 'unknown constraint' ? 'customer_contract_documents_pkey' : 'customer_contract_documents_storage_uidx')
    io.winningRow = fault === 'wrong path' ? { ...existingArchive, storage_path: `${companyId}/different/path.pdf` } : existingArchive
    if (fault === 'wrong bytes') {
      io.download.mockResolvedValueOnce(storageBytes(Buffer.from('different bytes')))
      await expect(archive()).rejects.toThrow('customer_contract_document_hash_mismatch')
    } else {
      await expect(archive()).rejects.toBe(io.insertError)
      expect(io.download).not.toHaveBeenCalled()
    }
    expect(io.update).not.toHaveBeenCalled()
  })

  it('checks document retention before downloading canonical bytes', async () => {
    io.existing = existingArchive
    io.documentRetention.mockRejectedValueOnce(new Error('document retention denied'))
    await expect(archive()).rejects.toThrow('document retention denied')
    expect(io.download).not.toHaveBeenCalled()
    expect(io.update).not.toHaveBeenCalled()
  })

  it('checks document retention again before returning a complete existing receipt', async () => {
    io.existing = existingArchive
    io.documentRetention.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('document tombstoned during verification'))
    await expect(archive()).rejects.toThrow('document tombstoned during verification')
    expect(io.download).toHaveBeenCalledOnce()
    expect(io.update).not.toHaveBeenCalled()
  })

  it('rechecks contract retention before recording an unbound object after a conflict', async () => {
    io.upload.mockResolvedValueOnce({ data: null, error: storageConflict })
    io.contractRetention.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('contract tombstoned during verification'))
    await expect(archive()).rejects.toThrow('contract tombstoned during verification')
    expect(io.download).toHaveBeenCalledOnce()
    expect(io.insert).not.toHaveBeenCalled()
  })

  it('preserves ordinary storage failures and does not attempt to validate an absent archival write', async () => {
    io.upload.mockResolvedValueOnce({ data: null, error: storageError })
    await expect(archive()).rejects.toBe(storageError)
    expect(io.download).not.toHaveBeenCalled()
    expect(io.insert).not.toHaveBeenCalled()
  })
})
