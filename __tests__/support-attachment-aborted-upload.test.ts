// API-71: an upload that fails after the quarantine row/file were stored is
// cleaned up (file and quarantined row), so it neither stays invisible nor
// consumes quota, and the API releases the Idempotency-Key for a retry.
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>

const io = vi.hoisted(() => ({
  rows: [] as Row[],
  objects: new Set<string>(),
  failUpdate: false,
  failDelete: false,
  failUpload: false,
  insertError: null as null | { code: string; message: string },
  deletes: [] as Array<Record<string, unknown>>,
}))

vi.mock('server-only', () => ({}))

class Query {
  private filters: Array<[string, unknown]> = []
  constructor(private company: string, private op: 'select' | 'insert' | 'update' | 'delete', private values: Row = {}, private head = false) {}
  eq(field: string, value: unknown) { this.filters.push([field, value]); return this }
  gte() { return this }
  select() { return this }
  order() { return this }
  limit() { return this }
  async maybeSingle() { return { data: io.rows.find(candidate => this.matches(candidate)) ?? null, error: null } }
  private matches(row: Row) { return row.company_id === this.company && this.filters.every(([field, value]) => row[field] === value) }
  async single() {
    if (this.op === 'insert') {
      if (io.insertError) return { data: null, error: io.insertError }
      const row = { id: `row-${io.rows.length + 1}`, company_id: this.company, created_at: new Date().toISOString(), ...this.values }
      io.rows.push(row)
      return { data: row, error: null }
    }
    if (this.op === 'update') {
      if (io.failUpdate) return { data: null, error: { code: '08006', message: 'synthetic connection failure' } }
      const row = io.rows.find(candidate => this.matches(candidate))
      if (row) Object.assign(row, this.values)
      return { data: row ?? null, error: null }
    }
    return { data: io.rows.find(candidate => this.matches(candidate)) ?? null, error: null }
  }
  then(resolveResult: (result: { data: Row[] | null; count: number; error: unknown }) => unknown) {
    if (this.op === 'delete') {
      io.deletes.push(Object.fromEntries(this.filters))
      if (io.failDelete) return resolveResult({ data: null, count: 0, error: { code: '08006', message: 'still down' } })
      const before = io.rows.length
      io.rows = io.rows.filter(row => !this.matches(row))
      return resolveResult({ data: null, count: before - io.rows.length, error: null })
    }
    const matched = io.rows.filter(row => this.matches(row))
    return resolveResult({ data: this.head ? null : matched, count: matched.length, error: null })
  }
}

vi.mock('@/lib/supabase/tenantQuery', () => ({
  tenantSelect: (company: string, _table: string, _columns: string, options?: { head?: boolean }) => new Query(company, 'select', {}, Boolean(options?.head)),
  tenantInsert: (company: string, _table: string, values: Row) => new Query(company, 'insert', values),
  tenantUpdate: (company: string, _table: string, values: Row) => new Query(company, 'update', values),
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    // API-70 stand-in for the atomic reservation command (native proof in the migration test).
    rpc: async (name: string, args: Row) => {
      expect(name).toBe('gridex_reserve_customer_support_attachment_v1')
      if (io.insertError) return { data: null, error: io.insertError }
      const row = { id: `row-${io.rows.length + 1}`, company_id: args.p_company_id, customer_id: args.p_customer_id,
        customer_case_id: args.p_case_id, storage_path: args.p_storage_path, uploaded_by_kind: 'customer',
        visibility: 'customer', scan_status: 'quarantined', created_at: new Date().toISOString() }
      io.rows.push(row)
      return { data: row, error: null }
    },
    from: (table: string) => {
      expect(table).toBe('customer_case_attachments')
      return { delete: (options?: unknown) => {
        expect(options).toEqual({ count: 'exact' })
        return new DeleteQuery()
      } }
    },
    storage: {
      from: () => ({
        upload: async (path: string) => {
          if (io.failUpload) return { error: { message: 'storage down' } }
          io.objects.add(path)
          return { error: null }
        },
        remove: async (paths: string[]) => { paths.forEach(path => io.objects.delete(path)); return { error: null } },
      }),
    },
  },
}))

class DeleteQuery {
  private inner: Query | null = null
  private filters: Array<[string, unknown]> = []
  eq(field: string, value: unknown) {
    this.filters.push([field, value])
    return this
  }
  then(resolveResult: (result: unknown) => unknown) {
    const company = this.filters.find(([field]) => field === 'company_id')?.[1]
    this.inner = new Query(String(company), 'delete')
    for (const [field, value] of this.filters) this.inner.eq(field, value)
    return this.inner.then(resolveResult)
  }
}

import { addSupportAttachment, SupportAttachmentUploadAbortedError } from '@/lib/customer-service/supportAttachments'

const pdf = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n')
const staffUpload = () => addSupportAttachment({
  companyId: 'company', customerId: 'customer', caseId: 'case', bytes: pdf, fileName: 'a.pdf',
  declaredMime: 'application/pdf', visibility: 'internal', uploadedBy: { kind: 'staff', userId: 'staff-user' },
})
const upload = () => addSupportAttachment({
  companyId: 'company', customerId: 'customer', caseId: 'case', bytes: pdf, fileName: 'a.pdf',
  declaredMime: 'application/pdf', visibility: 'customer', uploadedBy: { kind: 'customer', apiClientId: 'client' },
})

beforeEach(() => {
  io.rows = []
  io.objects = new Set()
  io.failUpdate = false
  io.failDelete = false
  io.failUpload = false
  io.insertError = null
  io.deletes = []
})

describe('aborted support attachment uploads (API-71)', () => {
  it('removes the file and the quarantined row when the scan result cannot be stored', async () => {
    io.failUpdate = true
    const error = await upload().catch(caught => caught)
    expect(error).toBeInstanceOf(SupportAttachmentUploadAbortedError)
    expect(error).toMatchObject({ code: 'attachment_unavailable', status: 503 })
    expect(io.rows).toEqual([])
    expect(io.objects.size).toBe(0)
    expect(io.deletes).toEqual([expect.objectContaining({ company_id: 'company', customer_id: 'customer', customer_case_id: 'case', scan_status: 'quarantined' })])
  })

  it('keeps the original failure when the cleanup itself cannot be confirmed', async () => {
    io.failUpdate = true
    io.failDelete = true
    const error = await upload().catch(caught => caught)
    expect(error).not.toBeInstanceOf(SupportAttachmentUploadAbortedError)
    expect(error).toMatchObject({ code: '08006' })
  })

  it('frees the reserved row when the customer file cannot be stored', async () => {
    io.failUpload = true
    const error = await upload().catch(caught => caught)
    expect(error).toBeInstanceOf(SupportAttachmentUploadAbortedError)
    expect(io.rows).toEqual([])
  })

  it('keeps the reservation failure (nothing reserved) as its own error', async () => {
    io.insertError = { code: '08006', message: 'synthetic connection failure' }
    const error = await upload().catch(caught => caught)
    expect(error).not.toBeInstanceOf(SupportAttachmentUploadAbortedError)
    expect(io.objects.size).toBe(0)
  })

  it('reports a staff storage failure before any row exists as an aborted upload', async () => {
    io.failUpload = true
    const error = await staffUpload().catch(caught => caught)
    expect(error).toBeInstanceOf(SupportAttachmentUploadAbortedError)
    expect(io.rows).toEqual([])
  })

  it('reports a failed staff row insert as an aborted upload and removes the stored file', async () => {
    io.insertError = { code: '08006', message: 'synthetic connection failure' }
    const error = await staffUpload().catch(caught => caught)
    expect(error).toBeInstanceOf(SupportAttachmentUploadAbortedError)
    expect(io.rows).toEqual([])
    expect(io.objects.size).toBe(0)
  })

  it('keeps the merged-customer insert conflict as its own error', async () => {
    io.insertError = { code: '23514', message: 'customer_merged_write_conflict' }
    const error = await staffUpload().catch(caught => caught)
    expect(error).not.toBeInstanceOf(SupportAttachmentUploadAbortedError)
    expect(error).toMatchObject({ code: '23514' })
  })

  it('still releases a normal upload', async () => {
    await expect(upload()).resolves.toMatchObject({ scan_status: 'released' })
  })
})

describe('support attachment API on an aborted upload (API-71)', () => {
  it('releases the Idempotency-Key instead of failing it', async () => {
    vi.resetModules()
    const thrown: unknown[] = []
    vi.doMock('@/lib/api/strictRequest', async (original) => {
      const actual = await original<typeof import('@/lib/api/strictRequest')>()
      return {
        ...actual,
        executeIdempotentPortalWrite: async ({ execute }: { execute: (claim: { recordId: string }) => Promise<unknown> }) => {
          // Mirrors the real helper: a not-started write releases the claim and surfaces its cause.
          try { return await execute({ recordId: 'ledger' }) } catch (error) {
            thrown.push(error)
            if (error instanceof actual.IdempotentWriteNotStartedError) throw actual.customerPortalWriteError(error.cause)
            throw error
          }
        },
      }
    })
    vi.doMock('@/lib/customer-portal/externalApi', async (original) => ({
      ...await original<typeof import('@/lib/customer-portal/externalApi')>(),
      requireCustomerPortalApiContext: async () => ({ ok: true, client: { id: 'client', company_id: 'company' }, identity: { customer_id: 'customer' }, startedAt: Date.now() }),
    }))
    vi.doMock('@/lib/integrations/apiAuth', async (original) => ({
      ...await original<typeof import('@/lib/integrations/apiAuth')>(),
      logIntegrationApiRequest: vi.fn(),
    }))
    vi.doMock('@/lib/customer-service/supportConversation', async (original) => ({
      ...await original<typeof import('@/lib/customer-service/supportConversation')>(),
      findCustomerSupportCase: async () => ({ id: 'case', status: 'open' }),
    }))
    io.failUpdate = true
    const { POST } = await import('@/app/api/v1/customer/support/cases/[reference]/attachments/route')
    const { IdempotentWriteNotStartedError } = await import('@/lib/api/strictRequest')
    const response = await POST(new NextRequest('https://app.synthetic.example/api/v1/customer/support/cases/support_case_x/attachments', {
      method: 'POST', headers: { 'content-type': 'application/pdf', 'idempotency-key': 'synthetic-upload-key' }, body: new Uint8Array(pdf),
    }), { params: Promise.resolve({ reference: 'support_case_x' }) })
    expect(response.status).toBe(503)
    expect(thrown[0]).toBeInstanceOf(IdempotentWriteNotStartedError)
  })
})
